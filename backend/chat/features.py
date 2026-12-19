"""V2 features (reactions, pins, bookmarks, polls, folders, reminders, search). Metadata only:
nothing here reads message ciphertext. Functions are sync/DB-only and return ws events
`(user_id, payload, skip_origin)` like chat.services."""
import string
from datetime import timedelta

from django.db import transaction
from django.db.models import F, Q
from django.utils import timezone

from accounts.serializers import ApiError
from accounts.utils import iso

from .models import (
    Bookmark, Conversation, ConversationMember, Folder, FolderItem, Message, Pin, Poll, PollVote, Reaction, Reminder,
)
from .services import (
    get_member, not_expired_q, parse_dt, pin_payload, serialize_message, serialize_messages, serialize_poll, thread_payload,
)

MAX_PINS = 5
MAX_FOLDERS = 20
MAX_PENDING_REMINDERS = 100
_ASCII_ALNUM = set(string.ascii_letters + string.digits)


def _int(v):
    return v if isinstance(v, int) and not isinstance(v, bool) else None


def member_message(user, message_id):
    """Message the user may access (member of its conversation), else 404. Returns (msg, member)."""
    msg = Message.objects.select_related("attachment", "conversation").filter(pk=message_id).first()
    member = (
        ConversationMember.objects.filter(conversation_id=msg.conversation_id, user_id=user.id).first() if msg else None
    )
    if msg is None or member is None:
        raise ApiError("Message not found.", 404)
    return msg, member


def member_ids(conv_id):
    return list(ConversationMember.objects.filter(conversation_id=conv_id).values_list("user_id", flat=True))


def page_params(params, default=50, maximum=100):
    try:
        limit = max(1, min(int(params.get("limit", default)), maximum))
        before = params.get("before")
        before = int(before) if before not in (None, "") else None
    except (TypeError, ValueError):
        raise ApiError("limit and before must be integers.", 400)
    return limit, before


# ---------------------------------------------------------------- reactions
def reactions_of(message_id):
    out = {}
    for emoji, uid in Reaction.objects.filter(message_id=message_id).order_by("created_at", "id").values_list(
        "emoji", "user_id"
    ):
        out.setdefault(emoji, []).append(uid)
    return [{"emoji": e, "user_ids": u} for e, u in out.items()]


def set_reaction(user, message_id, data):
    msg, _ = member_message(user, message_id)
    if "emoji" not in data:
        raise ApiError("emoji is required.", 400)
    emoji = data["emoji"]
    if emoji is not None:
        if not isinstance(emoji, str) or not 1 <= len(emoji) <= 16 or all(c in _ASCII_ALNUM for c in emoji):
            raise ApiError("Invalid emoji.", 400)
    if msg.deleted:
        raise ApiError("Cannot react to a deleted message.", 400)
    if emoji is None:
        Reaction.objects.filter(message=msg, user=user).delete()
    else:
        existing = Reaction.objects.filter(message=msg, user=user).first()
        if existing is None:
            Reaction.objects.create(message=msg, user=user, emoji=emoji)
        elif existing.emoji != emoji:
            existing.emoji, existing.created_at = emoji, timezone.now()
            existing.save(update_fields=["emoji", "created_at"])
    reactions = reactions_of(msg.id)
    payload = {
        "type": "reaction.updated", "conversation_id": msg.conversation_id, "message_id": msg.id, "reactions": reactions,
    }
    return {"message_id": msg.id, "reactions": reactions}, [(u, payload, False) for u in member_ids(msg.conversation_id)]


# --------------------------------------------------------------------- pins
def set_pin(user, message_id, data):
    msg, _ = member_message(user, message_id)
    pinned = data.get("pinned")
    if not isinstance(pinned, bool):
        raise ApiError("pinned must be a boolean.", 400)
    existing = Pin.objects.filter(message=msg).first()
    changed = False
    if pinned and existing is None:
        if msg.deleted:
            raise ApiError("Cannot pin a deleted message.", 400)
        with transaction.atomic():
            if Pin.objects.filter(conversation_id=msg.conversation_id).count() >= MAX_PINS:
                raise ApiError("You can pin up to 5 messages.", 400)
            Pin.objects.create(message=msg, conversation_id=msg.conversation_id, pinned_by=user)
        changed = True
    elif not pinned and existing is not None:
        existing.delete()
        changed = True
    payload = pin_payload(msg.conversation_id, msg.id, pinned, user.id)
    events = [(u, payload, False) for u in member_ids(msg.conversation_id)] if changed else []
    return {"message_id": msg.id, "pinned": pinned, "pinned_count": payload["pinned_count"]}, events


def list_pins(user, conv_id):
    member = get_member(user, conv_id)
    pins = list(
        Pin.objects.filter(conversation_id=conv_id, message__deleted=False)
        .select_related("message", "message__attachment")
        .order_by("-created_at", "-id")
    )
    if member.conversation.type == Conversation.GROUP:
        pins = [p for p in pins if p.message.created_at >= member.joined_at]
    msgs = serialize_messages([p.message for p in pins], user.id)
    return [
        {"message": m, "pinned_by": p.pinned_by_id, "pinned_at": iso(p.created_at)} for p, m in zip(pins, msgs)
    ]


# ---------------------------------------------------------------- bookmarks
def set_bookmark(user, message_id, data):
    msg, _ = member_message(user, message_id)
    flag = data.get("bookmarked")
    if not isinstance(flag, bool):
        raise ApiError("bookmarked must be a boolean.", 400)
    note = data.get("note")
    if note is not None and (not isinstance(note, str) or len(note) > 200):
        raise ApiError("note must be at most 200 characters.", 400)
    if flag:
        if msg.deleted:
            raise ApiError("Cannot bookmark a deleted message.", 400)
        bm, created = Bookmark.objects.get_or_create(user=user, message=msg, defaults={"note": note or ""})
        if not created and note is not None:
            bm.note = note
            bm.save(update_fields=["note"])
        result_note = bm.note
    else:
        Bookmark.objects.filter(user=user, message=msg).delete()
        result_note = None
    event = (
        user.id,
        {"type": "bookmark.updated", "message_id": msg.id, "conversation_id": msg.conversation_id, "bookmarked": flag},
        False,
    )
    return {"message_id": msg.id, "bookmarked": flag, "note": result_note}, [event]


def list_bookmarks(user, params):
    limit, before = page_params(params)
    qs = Bookmark.objects.filter(
        user=user, message__deleted=False, message__conversation__members__user=user
    ).select_related("message", "message__attachment")
    if before is not None:
        qs = qs.filter(id__lt=before)
    rows = list(qs.order_by("-id")[: limit + 1])
    has_more = len(rows) > limit
    rows = rows[:limit]
    msgs = serialize_messages([b.message for b in rows], user.id)
    return {
        "results": [
            {"id": b.id, "message": m, "conversation_id": b.message.conversation_id, "note": b.note, "created_at": iso(b.created_at)}
            for b, m in zip(rows, msgs)
        ],
        "has_more": has_more,
    }


# -------------------------------------------------------------------- polls
def poll_for(msg):
    poll = Poll.objects.filter(message=msg).first() if msg.type == "poll" and not msg.deleted else None
    if poll is None:
        raise ApiError("Poll not found.", 404)
    return poll


def poll_json(poll, viewer_id=None):
    by_opt = {}
    for uid, opt in PollVote.objects.filter(poll=poll).order_by("id").values_list("user_id", "option"):
        by_opt.setdefault(opt, []).append(uid)
    mine = sorted(o for o, uids in by_opt.items() if viewer_id is not None and viewer_id in uids)
    return serialize_poll(poll, by_opt, mine)


def _poll_closed(poll):
    return poll.closed_at is not None or (poll.closes_at is not None and poll.closes_at <= timezone.now())


def _poll_event(msg, poll):
    payload = {
        "type": "poll.updated", "conversation_id": msg.conversation_id, "message_id": msg.id, "poll": poll_json(poll),
    }
    return [(u, payload, False) for u in member_ids(msg.conversation_id)]


def vote_poll(user, message_id, data):
    msg, _ = member_message(user, message_id)
    poll = poll_for(msg)
    options = data.get("options")
    if not isinstance(options, list) or any(_int(o) is None for o in options):
        raise ApiError("options must be a list of integers.", 400)
    if len(set(options)) != len(options) or any(o < 0 or o >= poll.option_count for o in options):
        raise ApiError("Invalid options.", 400)
    if len(options) > 1 and not poll.multiple:
        raise ApiError("This poll allows only one choice.", 400)
    if _poll_closed(poll):
        raise ApiError("This poll is closed.", 400)
    with transaction.atomic():
        PollVote.objects.filter(poll=poll, user=user).delete()
        PollVote.objects.bulk_create([PollVote(poll=poll, user=user, option=o) for o in options])
    return poll_json(poll, user.id), _poll_event(msg, poll)


def close_poll(user, message_id):
    msg, _ = member_message(user, message_id)
    poll = poll_for(msg)
    if msg.sender_id != user.id:
        raise ApiError("Only the poll creator can close it.", 403)
    if poll.closed_at is None:
        poll.closed_at = timezone.now()
        poll.save(update_fields=["closed_at"])
    return poll_json(poll, user.id), _poll_event(msg, poll)


# ------------------------------------------------------------ announcements
def filtered_messages(qs, params):
    """types / sender / from / to filters shared by search and the conversation message list."""
    types = params.get("types")
    if types:
        wanted = [t.strip() for t in types.split(",") if t.strip()]
        if not wanted or any(t not in Message.TYPES for t in wanted):
            raise ApiError("Invalid types.", 400)
        qs = qs.filter(type__in=wanted)
    sender = params.get("sender")
    if sender not in (None, ""):
        try:
            qs = qs.filter(sender_id=int(sender))
        except ValueError:
            raise ApiError("sender must be an integer.", 400)
    if params.get("from"):
        qs = qs.filter(created_at__gte=parse_dt(params["from"], "from"))
    if params.get("to"):
        qs = qs.filter(created_at__lte=parse_dt(params["to"], "to"))
    return qs


def list_announcements(user, conv_id, params):
    from .services import visible_messages

    member = get_member(user, conv_id)
    limit, before = page_params(params)
    qs = visible_messages(member.conversation, member).filter(type="announcement", deleted=False)
    return _page(qs, user, limit, before)


def _page(qs, user, limit, before):
    qs = qs.select_related("attachment")
    if before is not None:
        qs = qs.filter(id__lt=before)
    rows = list(qs.order_by("-id")[: limit + 1])
    has_more = len(rows) > limit
    return {"results": serialize_messages(rows[:limit], user.id), "has_more": has_more}


# ------------------------------------------------------------------ threads
def thread(user, root_id, params):
    root, member = member_message(user, root_id)
    if root.thread_id is not None:
        raise ApiError("Thread not found.", 404)
    limit, before = page_params(params)
    qs = Message.objects.filter(thread_id=root.id, deleted=False).filter(not_expired_q()).select_related("attachment")
    if before is not None:
        qs = qs.filter(id__lt=before)
    rows = list(qs.order_by("-id")[: limit + 1])
    has_more = len(rows) > limit
    rows = rows[:limit][::-1]
    out = serialize_messages([root] + rows, user.id)
    return {"root": out[0], "results": out[1:], "has_more": has_more}


# ------------------------------------------------------------------- search
def search_messages(user, params):
    limit, before = page_params(params, default=100, maximum=200)
    qs = Message.objects.filter(deleted=False).filter(not_expired_q())
    conv_id = params.get("conversation_id")
    if conv_id not in (None, ""):
        try:
            conv_id = int(conv_id)
        except ValueError:
            raise ApiError("conversation_id must be an integer.", 400)
        get_member(user, conv_id)  # 404 for non-members
        qs = qs.filter(conversation_id=conv_id)
    # one filter() call => one join on the user's own membership row (group history starts at joined_at)
    qs = qs.filter(
        Q(conversation__members__user=user)
        & (Q(conversation__type=Conversation.DIRECT) | Q(created_at__gte=F("conversation__members__joined_at")))
    )
    qs = filtered_messages(qs, params)
    return _page(qs, user, limit, before)


# ------------------------------------------------------------------ folders
def folder_json(folder, ids=None):
    if ids is None:
        ids = list(folder.items.values_list("conversation_id", flat=True))
    return {"id": folder.id, "name": folder.name, "order": folder.order, "conversation_ids": sorted(ids)}


def folders_json(user):
    folders = list(Folder.objects.filter(user=user))
    by = {}
    for fid, cid in FolderItem.objects.filter(folder__user=user).values_list("folder_id", "conversation_id"):
        by.setdefault(fid, []).append(cid)
    return [folder_json(f, by.get(f.id, [])) for f in folders]


def folders_event(user):
    return [(user.id, {"type": "folders.updated", "folders": folders_json(user)}, False)]


def _clean_folder_name(user, name, exclude_id=None):
    if not isinstance(name, str) or not 1 <= len(name.strip()) <= 30:
        raise ApiError("Folder name must be 1-30 characters.", 400)
    name = name.strip()
    qs = Folder.objects.filter(user=user, name__iexact=name)
    if exclude_id:
        qs = qs.exclude(pk=exclude_id)
    if qs.exists():
        raise ApiError("You already have a folder with this name.", 400)
    return name


def _clean_conv_ids(user, ids):
    if not isinstance(ids, list) or any(_int(i) is None for i in ids):
        raise ApiError("conversation_ids must be a list of conversation ids.", 400)
    ids = list(dict.fromkeys(ids))
    mine = set(ConversationMember.objects.filter(user=user, conversation_id__in=ids).values_list("conversation_id", flat=True))
    if len(mine) != len(ids):
        raise ApiError("You can only add conversations you are a member of.", 400)
    return ids


def create_folder(user, data):
    name = _clean_folder_name(user, data.get("name"))
    if Folder.objects.filter(user=user).count() >= MAX_FOLDERS:
        raise ApiError("You can have up to 20 folders.", 400)
    ids = _clean_conv_ids(user, data.get("conversation_ids", []))
    last = Folder.objects.filter(user=user).order_by("-order").values_list("order", flat=True).first()
    with transaction.atomic():
        folder = Folder.objects.create(user=user, name=name, order=(last + 1) if last is not None else 0)
        FolderItem.objects.bulk_create([FolderItem(folder=folder, conversation_id=c) for c in ids])
    return folder_json(folder, ids), folders_event(user)


def update_folder(user, folder_id, data):
    folder = Folder.objects.filter(pk=folder_id, user=user).first()
    if folder is None:
        raise ApiError("Folder not found.", 404)
    with transaction.atomic():
        if "name" in data:
            folder.name = _clean_folder_name(user, data["name"], exclude_id=folder.id)
        if "order" in data:
            if _int(data["order"]) is None:
                raise ApiError("order must be an integer.", 400)
            folder.order = data["order"]
        ids = None
        if "conversation_ids" in data:
            ids = _clean_conv_ids(user, data["conversation_ids"])
        folder.save()
        if ids is not None:
            FolderItem.objects.filter(folder=folder).delete()
            FolderItem.objects.bulk_create([FolderItem(folder=folder, conversation_id=c) for c in ids])
    return folder_json(folder), folders_event(user)


def delete_folder(user, folder_id):
    folder = Folder.objects.filter(pk=folder_id, user=user).first()
    if folder is None:
        raise ApiError("Folder not found.", 404)
    folder.delete()
    return folders_event(user)


# ---------------------------------------------------------------- reminders
def reminder_json(r):
    return {
        "id": r.id,
        "message_id": r.message_id,
        "conversation_id": r.conversation_id,
        "remind_at": iso(r.remind_at),
        "note": r.note,
        "fired_at": iso(r.fired_at),
        "created_at": iso(r.created_at),
    }


def _reminder_event(user_id, reminder=None, deleted_id=None):
    return (
        user_id,
        {"type": "reminder.updated", "reminder": reminder_json(reminder) if reminder else None, "deleted_id": deleted_id},
        False,
    )


def _clean_remind_at(value):
    at = parse_dt(value, "remind_at")
    now = timezone.now()
    if at < now + timedelta(seconds=5):
        raise ApiError("remind_at must be at least 5 seconds in the future.", 400)
    if at > now + timedelta(days=365):
        raise ApiError("remind_at must be within 1 year.", 400)
    return at


def create_reminder(user, data):
    mid = _int(data.get("message_id"))
    if mid is None:
        raise ApiError("message_id is required.", 400)
    msg, _ = member_message(user, mid)
    note = data.get("note", "")
    if note is None:
        note = ""
    if not isinstance(note, str) or len(note) > 140:
        raise ApiError("note must be at most 140 characters.", 400)
    at = _clean_remind_at(data.get("remind_at"))
    if msg.deleted:
        raise ApiError("Cannot set a reminder on a deleted message.", 400)
    if Reminder.objects.filter(user=user, fired_at__isnull=True).count() >= MAX_PENDING_REMINDERS:
        raise ApiError("You can have up to 100 pending reminders.", 400)
    r = Reminder.objects.create(user=user, message=msg, conversation_id=msg.conversation_id, remind_at=at, note=note)
    return reminder_json(r), [_reminder_event(user.id, r)]


def list_reminders(user, params):
    status = params.get("status", "pending")
    if status not in ("pending", "all"):
        raise ApiError("status must be 'pending' or 'all'.", 400)
    qs = Reminder.objects.filter(user=user)
    if status == "pending":
        qs = qs.filter(fired_at__isnull=True)
    return [reminder_json(r) for r in qs.order_by("remind_at", "id")]


def snooze_reminder(user, reminder_id, data):
    r = Reminder.objects.filter(pk=reminder_id, user=user).first()
    if r is None:
        raise ApiError("Reminder not found.", 404)
    r.remind_at = _clean_remind_at(data.get("remind_at"))
    r.fired_at = None
    r.save(update_fields=["remind_at", "fired_at"])
    return reminder_json(r), [_reminder_event(user.id, r)]


def delete_reminder(user, reminder_id):
    r = Reminder.objects.filter(pk=reminder_id, user=user).first()
    if r is None:
        raise ApiError("Reminder not found.", 404)
    r.delete()
    return [_reminder_event(user.id, None, reminder_id)]


def fire_due_reminders(user_id, notify_events=None):
    """Delivery check for ONE user. Each reminder fires exactly once even with several tabs/processes:
    the atomic UPDATE ... WHERE fired_at IS NULL decides the winner."""
    now = timezone.now()
    events = []
    due = Reminder.objects.filter(user_id=user_id, fired_at__isnull=True, remind_at__lte=now).order_by("remind_at", "id")
    for r in list(due):
        if Reminder.objects.filter(pk=r.pk, fired_at__isnull=True).update(fired_at=now) == 1:
            r.fired_at = now
            events.append((user_id, {"type": "reminder.due", "reminder": reminder_json(r)}, False))
            _notify_reminder(r, notify_events)
    return events


def _notify_reminder(r, collect):
    """Unified notification ("tasks" = reminders + upcoming meetings). The text is the person's own note, never message text."""
    from notifications.models import Notification
    from notifications.services import notify

    notify(r.user_id, Notification.TASK, "Reminder due", r.note or "A message you asked to be reminded about",
           f"/chats/{r.conversation_id}", f"reminder:{r.id}", collect=collect)


# ---------------------------------------------------------- membership loss
def on_member_removed(user_id, conv_id):
    """User left / was removed: drop the conversation from their folders and cancel pending reminders."""
    from accounts.models import User

    events = []
    items = FolderItem.objects.filter(folder__user_id=user_id, conversation_id=conv_id)
    if items.exists():
        items.delete()
        user = User.objects.filter(pk=user_id).first()
        if user:
            events += folders_event(user)
    pending = list(Reminder.objects.filter(user_id=user_id, conversation_id=conv_id, fired_at__isnull=True))
    for r in pending:
        r.delete()
        events.append(_reminder_event(user_id, None, r.id))
    return events
