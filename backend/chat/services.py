"""Chat business logic. Functions are synchronous and DB-only; anything that must be
pushed over WebSockets is returned as a list of events `(user_id, payload, skip_origin)` and
sent with `dispatch()` (sync) or `adispatch()` (async)."""
from datetime import datetime, timedelta, timezone as dt_timezone

from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer
from django.conf import settings
from django.db import IntegrityError, transaction
from django.db.models import Count, Max, Q
from django.utils import timezone

from accounts.models import User
from accounts.serializers import ApiError, contact_ids, is_blocked_between, user_public
from accounts.utils import iso

from . import presence
from .models import (
    Attachment, Bookmark, Conversation, ConversationMember, Message, Pin, Poll, PollVote, Reaction,
)

CLIENT_MSG_TYPES = {"text", "image", "file", "audio", "call", "poll", "announcement"}
MAX_CIPHERTEXT = 200_000
MAX_GROUP_SIZE = 256
STAFF_ROLES = ("admin", "moderator")


# ------------------------------------------------------------------ dispatch
def _group_event(uid, payload, origin):
    return f"user_{uid}", {"type": "ws.event", "payload": payload, "exclude_channel": origin}


def dispatch(events, origin_channel=None):
    layer = get_channel_layer()
    for uid, payload, skip in events:
        group, ev = _group_event(uid, payload, origin_channel if skip else None)
        async_to_sync(layer.group_send)(group, ev)


async def adispatch(events, origin_channel=None):
    layer = get_channel_layer()
    for uid, payload, skip in events:
        group, ev = _group_event(uid, payload, origin_channel if skip else None)
        await layer.group_send(group, ev)


# ------------------------------------------------------------- serializers
def serialize_poll(poll, votes_by_option, my_votes):
    return {
        "option_count": poll.option_count,
        "multiple": poll.multiple,
        "closes_at": iso(poll.closes_at),
        "closed_at": iso(poll.closed_at),
        "votes": {str(i): votes_by_option.get(i, []) for i in range(poll.option_count)},
        "my_votes": my_votes,
    }


def serialize_messages(msgs, viewer_id=None):
    """Serialise many messages with a fixed number of queries (reactions, pins, polls, votes,
    bookmarks, reply counts are prefetched in bulk). `viewer_id=None` = ws broadcast shape
    (bookmarked false, my_votes [])."""
    msgs = list(msgs)
    ids = [m.id for m in msgs]
    reactions, pinned, polls, votes, bookmarked, reply_counts = {}, set(), {}, {}, set(), {}
    if ids:
        live = [m.id for m in msgs if not m.deleted]
        for r in Reaction.objects.filter(message_id__in=live).order_by("created_at", "id").values_list(
            "message_id", "emoji", "user_id"
        ):
            per = reactions.setdefault(r[0], {})
            per.setdefault(r[1], []).append(r[2])
        pinned = set(Pin.objects.filter(message_id__in=live).values_list("message_id", flat=True))
        poll_msg_ids = [m.id for m in msgs if m.type == "poll" and not m.deleted]
        if poll_msg_ids:
            polls = {p.message_id: p for p in Poll.objects.filter(message_id__in=poll_msg_ids)}
            for pid, uid, opt in PollVote.objects.filter(poll__message_id__in=poll_msg_ids).order_by("id").values_list(
                "poll__message_id", "user_id", "option"
            ):
                votes.setdefault(pid, {}).setdefault(opt, []).append(uid)
        if viewer_id is not None:
            bookmarked = set(
                Bookmark.objects.filter(user_id=viewer_id, message_id__in=ids).values_list("message_id", flat=True)
            )
        reply_counts = dict(
            Message.objects.filter(thread_id__in=ids, deleted=False)
            .values_list("thread_id")
            .annotate(c=Count("id"))
            .values_list("thread_id", "c")
        )
    out = []
    for msg in msgs:
        att = None
        if msg.attachment_id and msg.attachment:
            a = msg.attachment
            att = {"id": a.id, "url": a.file.url if a.file else "", "size": a.size, "mime": Attachment.mime}
        poll = None
        p = polls.get(msg.id)
        if p is not None:
            by_opt = votes.get(msg.id, {})
            mine = sorted(o for o, uids in by_opt.items() if viewer_id is not None and viewer_id in uids)
            poll = serialize_poll(p, by_opt, mine)
        out.append(
            {
                "id": msg.id,
                "conversation_id": msg.conversation_id,
                "sender_id": msg.sender_id,
                "type": msg.type,
                "ciphertext": "" if msg.deleted else msg.ciphertext,
                "nonce": msg.nonce,
                "key_version": msg.key_version,
                "attachment": None if msg.deleted else att,
                "reply_to": msg.reply_to_id,
                "client_id": msg.client_id,
                "created_at": iso(msg.created_at),
                "edited_at": iso(msg.edited_at),
                "deleted": msg.deleted,
                "expires_at": iso(msg.expires_at),
                "thread_id": msg.thread_id,
                "reply_count": reply_counts.get(msg.id, 0),
                "reactions": [{"emoji": e, "user_ids": u} for e, u in reactions.get(msg.id, {}).items()],
                "pinned": msg.id in pinned,
                "bookmarked": msg.id in bookmarked,
                "poll": poll,
            }
        )
    return out


def serialize_message(msg, viewer_id=None):
    return serialize_messages([msg], viewer_id)[0]


def visible_messages(conv, member):
    """Messages the member may see (group history starts when they joined)."""
    qs = Message.objects.filter(conversation=conv).filter(not_expired_q())
    if conv.type == Conversation.GROUP:
        qs = qs.filter(created_at__gte=member.joined_at)
    if member.cleared_at:
        qs = qs.filter(created_at__gt=member.cleared_at)
    return qs


def not_expired_q():
    """Disappearing messages: expired rows are hidden immediately, purge_expired_messages deletes them."""
    return Q(expires_at__isnull=True) | Q(expires_at__gt=timezone.now())


def _masked_read(member):
    if member.user.get_privacy().get("read_receipts", True):
        return member.last_read_message_id
    return None


def serialize_conversation(conv, viewer, contacts=None, member_rows=None, pin_counts=None):
    if contacts is None:
        contacts = contact_ids(viewer.id)
    rows = member_rows if member_rows is not None else list(conv.members.select_related("user"))
    me_row = next((m for m in rows if m.user_id == viewer.id), None)
    members = []
    for m in rows:
        own = m.user_id == viewer.id
        members.append(
            {
                "user": user_public(m.user, contacts=contacts),
                "role": m.role,
                "wrapped_keys": m.wrapped_keys if own else {},
                "last_read_message_id": m.last_read_message_id if own else _masked_read(m),
                "last_delivered_message_id": m.last_delivered_message_id,
                "muted_until": iso(m.muted_until) if m.muted_until and m.muted_until > timezone.now() else None,
            }
        )
    last = unread = None
    if me_row is not None:
        vis = visible_messages(conv, me_row)
        last_msg = vis.select_related("attachment").order_by("-id").first()
        last = serialize_message(last_msg, viewer.id) if last_msg else None
        unread_qs = vis.filter(deleted=False).exclude(sender_id=viewer.id)
        if me_row.last_read_message_id:
            unread_qs = unread_qs.filter(id__gt=me_row.last_read_message_id)
        unread = unread_qs.count()
    return {
        "id": conv.id,
        "type": conv.type,
        "name": conv.name if conv.type == Conversation.GROUP else None,
        "avatar_url": conv.avatar.url if conv.type == Conversation.GROUP and conv.avatar else None,
        "banner_url": conv.banner.url if conv.type == Conversation.GROUP and conv.banner else None,
        "key_version": conv.key_version,
        "members": members,
        "last_message": last,
        "unread_count": unread or 0,
        "muted": bool(me_row and me_row.muted),
        "pinned": bool(me_row and me_row.pinned),
        "archived": bool(me_row and me_row.archived),
        "announce_only": conv.announce_only,
        "description": conv.description,
        "rules": conv.rules,
        "welcome_message": conv.welcome_message,
        "join_mode": conv.join_mode,
        "slow_mode_seconds": conv.slow_mode_seconds,
        "disappear_ttl": conv.disappear_ttl,
        "my_role": me_row.role if me_row else None,
        # only admins/moderators see these two
        "invite_code": conv.invite_code if me_row and me_row.role == ConversationMember.ADMIN else None,
        "pending_requests": (
            conv.join_requests.filter(status="pending").count()
            if conv.type == Conversation.GROUP and me_row and me_row.role in STAFF_ROLES
            else 0
        ),
        "pinned_count": pin_counts.get(conv.id, 0) if pin_counts is not None else Pin.objects.filter(conversation=conv).count(),
        "updated_at": iso(conv.updated_at),
    }


def conversation_events(conv, only_user_ids=None, kind="conversation.updated"):
    rows = list(conv.members.select_related("user"))
    out = []
    for m in rows:
        if only_user_ids is not None and m.user_id not in only_user_ids:
            continue
        out.append((m.user_id, {"type": kind, "conversation": serialize_conversation(conv, m.user, member_rows=rows)}, False))
    return out


# --------------------------------------------------------------- lookups
def get_member(user, conv_id):
    m = (
        ConversationMember.objects.select_related("conversation")
        .filter(conversation_id=conv_id, user_id=user.id)
        .first()
    )
    if m is None:
        raise ApiError("Conversation not found.", 404)
    return m


def other_member_user_id(conv, user_id):
    return conv.members.exclude(user_id=user_id).values_list("user_id", flat=True).first()


def check_not_blocked_direct(conv, user):
    if conv.type == Conversation.DIRECT:
        other = other_member_user_id(conv, user.id)
        if other and is_blocked_between(user.id, other):
            raise ApiError("You cannot message this user.", 403)


# ------------------------------------------------------- direct conversations
def get_or_create_direct(user, target):
    low, high = sorted([user.id, target.id])
    key = f"{low}:{high}"
    conv = Conversation.objects.filter(direct_key=key).first()
    if conv:
        return conv, False
    try:
        with transaction.atomic():
            conv = Conversation.objects.create(type=Conversation.DIRECT, direct_key=key, created_by=user)
            ConversationMember.objects.create(conversation=conv, user=user)
            ConversationMember.objects.create(conversation=conv, user=target)
        return conv, True
    except IntegrityError:
        return Conversation.objects.get(direct_key=key), False


# ---------------------------------------------------------------- messages
def _clean_str(v, maxlen):
    return v if isinstance(v, str) and 0 < len(v) <= maxlen else None


def parse_dt(value, field="date"):
    """Parse an ISO-8601 string (naive => UTC) or raise 400."""
    from django.utils.dateparse import parse_date, parse_datetime

    if not isinstance(value, str) or not value.strip():
        raise ApiError(f"Invalid {field}.", 400)
    try:
        dt = parse_datetime(value.strip())
        if dt is None:
            d = parse_date(value.strip())
            if d is None:
                raise ValueError
            dt = datetime.combine(d, datetime.min.time())
    except ValueError:
        raise ApiError(f"Invalid {field}.", 400)
    if timezone.is_naive(dt):
        dt = dt.replace(tzinfo=dt_timezone.utc)
    return dt


def _validate_poll(data, now):
    poll = data.get("poll")
    if not isinstance(poll, dict):
        raise ApiError("poll is required for poll messages.", 400)
    oc = poll.get("option_count")
    if not isinstance(oc, int) or isinstance(oc, bool) or oc < 2 or oc > 12:
        raise ApiError("option_count must be between 2 and 12.", 400)
    multiple = poll.get("multiple", False)
    if not isinstance(multiple, bool):
        raise ApiError("multiple must be a boolean.", 400)
    closes_at = None
    if poll.get("closes_at") is not None:
        closes_at = parse_dt(poll["closes_at"], "closes_at")
        if closes_at <= now or closes_at > now + timedelta(days=30):
            raise ApiError("closes_at must be in the future and within 30 days.", 400)
    return {"option_count": oc, "multiple": multiple, "closes_at": closes_at}


def check_send_permissions(member, conv, msg_type):
    if msg_type == "announcement":
        if conv.type != Conversation.GROUP:
            raise ApiError("Announcements are for groups.", 400)
        if member.role != ConversationMember.ADMIN:
            raise ApiError("Only admins can post announcements.", 403)
    if conv.announce_only and member.role != ConversationMember.ADMIN:
        raise ApiError("Only admins can send messages in this group.", 403)
    if conv.type == Conversation.GROUP and member.muted_until and member.muted_until > timezone.now():
        raise ApiError("You are muted in this group.", 403, muted_until=iso(member.muted_until))


def check_slow_mode(member, conv, now):
    """Non-admins must wait `slow_mode_seconds` between their own messages."""
    if conv.type != Conversation.GROUP or not conv.slow_mode_seconds or member.role == ConversationMember.ADMIN:
        return
    last = (
        Message.objects.filter(conversation=conv, sender_id=member.user_id)
        .order_by("-id").values_list("created_at", flat=True).first()
    )
    if last is not None:
        wait = conv.slow_mode_seconds - (now - last).total_seconds()
        if wait > 0:
            raise ApiError(f"Slow mode: wait {int(wait) + 1}s before sending again.", 429, retry_after=int(wait) + 1)


def create_message(user, conv_id, data, scheduled=False):
    """Create + deliver-track a message. Returns (message, events, created)."""
    member = get_member(user, conv_id)
    conv = member.conversation
    msg_type = data.get("msg_type") or "text"
    if msg_type not in CLIENT_MSG_TYPES:
        raise ApiError("Invalid message type.", 400)
    check_send_permissions(member, conv, msg_type)
    ciphertext = _clean_str(data.get("ciphertext"), MAX_CIPHERTEXT)
    nonce = _clean_str(data.get("nonce"), 128)
    if not ciphertext or not nonce:
        raise ApiError("ciphertext and nonce are required.", 400)
    kv = data.get("key_version", 1)
    if not isinstance(kv, int) or isinstance(kv, bool) or kv < 1 or kv > conv.key_version:
        raise ApiError("Invalid key_version.", 400)
    client_id = data.get("client_id")
    if client_id is not None and (not isinstance(client_id, str) or not client_id or len(client_id) > 64):
        raise ApiError("Invalid client_id.", 400)
    check_not_blocked_direct(conv, user)

    if client_id:
        existing = Message.objects.select_related("attachment").filter(
            conversation=conv, sender=user, client_id=client_id
        ).first()
        if existing:
            existing.ack_payload = serialize_message(existing, user.id)
            return existing, [], False

    attachment = None
    att_id = data.get("attachment_id")
    if att_id is not None:
        if not isinstance(att_id, int) or isinstance(att_id, bool):
            raise ApiError("Invalid attachment_id.", 400)
        attachment = Attachment.objects.filter(pk=att_id, uploader=user).first()
        if attachment is None:
            raise ApiError("Attachment not found.", 400)
    reply_to = None
    reply_id = data.get("reply_to")
    if reply_id is not None:
        if not isinstance(reply_id, int) or isinstance(reply_id, bool):
            raise ApiError("Invalid reply_to.", 400)
        reply_to = Message.objects.filter(pk=reply_id, conversation=conv).first()
        if reply_to is None:
            raise ApiError("reply_to message not found.", 400)
    thread_id = data.get("thread_id")
    if thread_id is not None:
        root = None
        if isinstance(thread_id, int) and not isinstance(thread_id, bool):
            root = Message.objects.filter(pk=thread_id, conversation=conv).first()
        if root is None or root.deleted or root.thread_id is not None:
            raise ApiError("Invalid thread.", 400)
    now = timezone.now()
    if not scheduled:
        check_slow_mode(member, conv, now)
    poll_spec = None
    if msg_type == "poll":
        poll_spec = _validate_poll(data, now)
    elif data.get("poll") is not None:
        raise ApiError("poll is only allowed for poll messages.", 400)

    with transaction.atomic():
        first = not Message.objects.filter(conversation=conv).exists()
        msg = Message.objects.create(
            conversation=conv,
            sender=user,
            type=msg_type,
            ciphertext=ciphertext,
            nonce=nonce,
            key_version=kv,
            attachment=attachment,
            reply_to=reply_to,
            thread_id=thread_id,
            client_id=client_id,
            created_at=now,
            expires_at=now + timedelta(seconds=conv.disappear_ttl) if conv.type == Conversation.GROUP and conv.disappear_ttl else None,
        )
        if poll_spec:
            Poll.objects.create(message=msg, **poll_spec)
        Conversation.objects.filter(pk=conv.pk).update(updated_at=now)
    conv.updated_at = now
    msg = Message.objects.select_related("attachment").get(pk=msg.pk)

    rows = list(conv.members.select_related("user"))
    events = []
    if first and conv.type == Conversation.DIRECT:
        events += [e for e in conversation_events(conv) if e[0] != user.id]
    payload = {"type": "message.new", "message": serialize_message(msg)}
    msg.ack_payload = serialize_message(msg, user.id)
    for m in rows:
        events.append((m.user_id, payload, m.user_id == user.id))
    if thread_id is not None:
        tp = thread_payload(conv.id, thread_id)
        events += [(m.user_id, tp, False) for m in rows]

    # live recipients count as "delivered" immediately
    delivered_users = [m for m in rows if m.user_id != user.id and presence.is_online(m.user_id)]
    for m in delivered_users:
        if m.last_delivered_message_id is None or m.last_delivered_message_id < msg.id:
            ConversationMember.objects.filter(pk=m.pk).update(last_delivered_message_id=msg.id)
            m.last_delivered_message_id = msg.id
            for r in rows:
                events.append((r.user_id, status_payload(conv.id, m, read=_masked_read(m)), False))
    return msg, events, True


def thread_payload(conv_id, root_id):
    return {
        "type": "thread.updated",
        "conversation_id": conv_id,
        "root_id": root_id,
        "reply_count": Message.objects.filter(thread_id=root_id, deleted=False).count(),
    }


def status_payload(conv_id, member, read):
    return {
        "type": "message.status",
        "conversation_id": conv_id,
        "user_id": member.user_id,
        "last_delivered_message_id": member.last_delivered_message_id,
        "last_read_message_id": read,
    }


def mark_read(user, conv_id, message_id):
    member = get_member(user, conv_id)
    if not isinstance(message_id, int) or isinstance(message_id, bool):
        raise ApiError("message_id must be an integer.", 400)
    if not Message.objects.filter(pk=message_id, conversation_id=conv_id).exists():
        raise ApiError("Message not found.", 404)
    changed = False
    if member.last_read_message_id is None or member.last_read_message_id < message_id:
        member.last_read_message_id = message_id
        changed = True
    if member.last_delivered_message_id is None or member.last_delivered_message_id < message_id:
        member.last_delivered_message_id = message_id
        changed = True
    if not changed:
        return []
    member.save(update_fields=["last_read_message_id", "last_delivered_message_id"])
    member.user = user
    events = []
    for m in ConversationMember.objects.filter(conversation_id=conv_id):
        read = member.last_read_message_id if m.user_id == user.id else _masked_read(member)
        events.append((m.user_id, status_payload(conv_id, member, read), False))
    return events


def deliver_pending(user):
    """On socket connect: mark everything addressed to the user as delivered."""
    events = []
    for member in ConversationMember.objects.filter(user=user).select_related("user"):
        latest = (
            Message.objects.filter(conversation_id=member.conversation_id)
            .exclude(sender_id=user.id)
            .aggregate(m=Max("id"))["m"]
        )
        if latest and (member.last_delivered_message_id is None or member.last_delivered_message_id < latest):
            member.last_delivered_message_id = latest
            member.save(update_fields=["last_delivered_message_id"])
            for r in ConversationMember.objects.filter(conversation_id=member.conversation_id):
                events.append((r.user_id, status_payload(member.conversation_id, member, _masked_read(member)), False))
    return events


def _own_message(user, message_id):
    msg = Message.objects.select_related("attachment", "conversation").filter(pk=message_id).first()
    if msg is None or not ConversationMember.objects.filter(conversation_id=msg.conversation_id, user=user).exists():
        raise ApiError("Message not found.", 404)
    if msg.sender_id != user.id:
        raise ApiError("You can only modify your own messages.", 403)
    return msg


def delete_message(user, message_id):
    msg = Message.objects.select_related("attachment", "conversation").filter(pk=message_id).first()
    me = (
        ConversationMember.objects.filter(conversation_id=msg.conversation_id, user=user).first() if msg else None
    )
    if msg is None or me is None:
        raise ApiError("Message not found.", 404)
    if msg.sender_id != user.id:
        # moderation: admins/moderators may delete others' group messages (moderators not an admin's)
        if msg.conversation.type != Conversation.GROUP or me.role not in STAFF_ROLES:
            raise ApiError("You can only modify your own messages.", 403)
        sender_role = ConversationMember.objects.filter(conversation=msg.conversation, user_id=msg.sender_id).values_list("role", flat=True).first()
        if me.role == ConversationMember.MODERATOR and sender_role in STAFF_ROLES:
            raise ApiError("Moderators cannot delete admin or moderator messages.", 403)
        from . import groups

        groups.log(msg.conversation, user, "message_deleted", target_id=msg.sender_id, detail=f"message {msg.id}")
    cleanup = []
    if not msg.deleted:
        msg.deleted = True
        msg.ciphertext = ""
        msg.save(update_fields=["deleted", "ciphertext"])
        Reaction.objects.filter(message=msg).delete()
        PollVote.objects.filter(poll__message=msg).delete()
        pin = Pin.objects.filter(message=msg).first()
        if pin:
            pin.delete()
            cleanup.append(("pin", None))
        if msg.attachment_id:
            att = msg.attachment
            Message.objects.filter(pk=msg.pk).update(attachment=None)
            att.file.delete(save=False)
            att.delete()
    payload = {"type": "message.deleted", "conversation_id": msg.conversation_id, "message_id": msg.id}
    uids = list(ConversationMember.objects.filter(conversation_id=msg.conversation_id).values_list("user_id", flat=True))
    events = [(u, payload, False) for u in uids]
    if cleanup:
        events += [
            (u, pin_payload(msg.conversation_id, msg.id, False, user.id), False) for u in uids
        ]
    if msg.thread_id:
        tp = thread_payload(msg.conversation_id, msg.thread_id)
        events += [(u, tp, False) for u in uids]
    return events


def pin_payload(conv_id, message_id, pinned, by):
    return {
        "type": "pin.updated",
        "conversation_id": conv_id,
        "message_id": message_id,
        "pinned": pinned,
        "pinned_by": by,
        "pinned_count": Pin.objects.filter(conversation_id=conv_id).count(),
    }


LIVE_EDIT_WINDOW_SECONDS = 8 * 3600 + 300


def edit_message(user, message_id, data):
    msg = _own_message(user, message_id)
    if msg.deleted:
        raise ApiError("Message was deleted.", 400)
    # Live-location updates are opaque ciphertext to the server; the client flags them with live=true,
    # which extends the window to the longest live share (8 h) plus slack. Only the sender can edit anyway.
    window = LIVE_EDIT_WINDOW_SECONDS if data.get("live") is True else settings.MESSAGE_EDIT_WINDOW_SECONDS
    if timezone.now() - msg.created_at > timedelta(seconds=window):
        raise ApiError("Edit window has passed.", 403)
    ciphertext = _clean_str(data.get("ciphertext"), MAX_CIPHERTEXT)
    nonce = _clean_str(data.get("nonce"), 128)
    if not ciphertext or not nonce:
        raise ApiError("ciphertext and nonce are required.", 400)
    msg.ciphertext, msg.nonce, msg.edited_at = ciphertext, nonce, timezone.now()
    msg.save(update_fields=["ciphertext", "nonce", "edited_at"])
    payload = {"type": "message.edited", "message": serialize_message(msg)}
    uids = ConversationMember.objects.filter(conversation_id=msg.conversation_id).values_list("user_id", flat=True)
    return msg, [(u, payload, False) for u in uids]


# -------------------------------------------------------------- permissions
def is_meeting_member(user_id, code) -> bool:
    """True if the user hosts or has joined this (not ended) meeting. Used to stop forged group-call invites."""
    from meetings.models import Meeting, MeetingParticipant

    m = Meeting.objects.filter(code=code).exclude(status=Meeting.ENDED).first()
    if m is None:
        return False
    return m.host_id == user_id or MeetingParticipant.objects.filter(
        meeting=m, user_id=user_id, admitted=True, banned=False
    ).exists()


def can_interact(a_id, b_id) -> bool:
    """Calls: share a conversation or be contacts, and neither blocked the other."""
    from accounts.models import Contact

    if a_id == b_id or is_blocked_between(a_id, b_id):
        return False
    if Contact.objects.filter(owner_id=a_id, contact_id=b_id).exists() or Contact.objects.filter(
        owner_id=b_id, contact_id=a_id
    ).exists():
        return True
    mine = ConversationMember.objects.filter(user_id=a_id).values("conversation_id")
    return ConversationMember.objects.filter(user_id=b_id, conversation_id__in=mine).exists()


def user_exists(uid):
    return User.objects.filter(pk=uid, is_active=True).exists()


def clear_chat(user, conv_id):
    """Hide the whole history of this chat for the caller only; other members keep theirs."""
    member = ConversationMember.objects.filter(conversation_id=conv_id, user=user).first()
    if member is None:
        raise ApiError("Conversation not found.", 404)
    member.cleared_at = timezone.now()
    member.last_read_message_id = Message.objects.filter(conversation_id=conv_id).order_by("-id").values_list("id", flat=True).first()
    member.save(update_fields=["cleared_at", "last_read_message_id"])
