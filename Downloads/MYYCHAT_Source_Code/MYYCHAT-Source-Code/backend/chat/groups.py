"""Groups upgrade: settings, invite links + join requests, moderation, scheduled messages, reports.
Nothing here ever reads message plaintext (the server only holds ciphertext)."""
import secrets
from datetime import timedelta

from django.db import transaction
from django.utils import timezone

from accounts.models import User
from accounts.serializers import ApiError, contact_ids, user_public
from accounts.utils import iso

from . import services
from .models import (
    Conversation, ConversationMember, GroupAuditLog, GroupJoinRequest, Message, MessageReport, ScheduledMessage,
)

TTL_CHOICES = (0, 24 * 3600, 7 * 24 * 3600, 90 * 24 * 3600)
MAX_SLOW_MODE = 6 * 3600
MAX_PENDING_SCHEDULED = 50
STAFF = services.STAFF_ROLES


# ------------------------------------------------------------------ helpers
def log(conv, actor, action, target_id=None, detail=""):
    GroupAuditLog.objects.create(
        conversation=conv, actor=actor, action=action, target_id=target_id, detail=(detail or "")[:300]
    )


def group_member(user, conv_id, staff=False, admin=False):
    member = services.get_member(user, conv_id)
    if member.conversation.type != Conversation.GROUP:
        raise ApiError("This is only available in groups.", 400)
    if admin and member.role != ConversationMember.ADMIN:
        raise ApiError("Only admins can do this.", 403)
    if staff and member.role not in STAFF:
        raise ApiError("Only admins and moderators can do this.", 403)
    return member


def staff_ids(conv):
    return set(conv.members.filter(role__in=STAFF).values_list("user_id", flat=True))


def user_json(u):
    return user_public(u, contacts=set())


# ----------------------------------------------------------------- settings
def _text(data, key, maxlen):
    v = data[key]
    if not isinstance(v, str) or len(v.strip()) > maxlen:
        raise ApiError(f"{key} must be text up to {maxlen} characters.", 400)
    return v.strip()


def apply_settings(conv, member, data):
    """Admin-only group settings. Returns the list of changed setting names (logged to the audit log)."""
    keys = ("description", "rules", "welcome_message", "join_mode", "slow_mode_seconds", "disappear_ttl")
    if not any(k in data for k in keys):
        return []
    if conv.type != Conversation.GROUP or member.role != ConversationMember.ADMIN:
        raise ApiError("Only group admins can change this.", 403)
    changed = []
    for key, maxlen in (("description", 500), ("rules", 2000), ("welcome_message", 500)):
        if key in data:
            v = _text(data, key, maxlen)
            if v != getattr(conv, key):
                setattr(conv, key, v)
                changed.append(key)
    if "join_mode" in data:
        if data["join_mode"] not in ("open", "approval"):
            raise ApiError("join_mode must be 'open' or 'approval'.", 400)
        if data["join_mode"] != conv.join_mode:
            conv.join_mode = data["join_mode"]
            changed.append("join_mode")
    if "slow_mode_seconds" in data:
        v = data["slow_mode_seconds"]
        if not isinstance(v, int) or isinstance(v, bool) or v < 0 or v > MAX_SLOW_MODE:
            raise ApiError(f"slow_mode_seconds must be 0-{MAX_SLOW_MODE}.", 400)
        if v != conv.slow_mode_seconds:
            conv.slow_mode_seconds = v
            changed.append("slow_mode_seconds")
    if "disappear_ttl" in data:
        v = data["disappear_ttl"]
        if not isinstance(v, int) or isinstance(v, bool) or v not in TTL_CHOICES:
            raise ApiError("disappear_ttl must be 0 (off), 86400 (24h), 604800 (7d) or 7776000 (90d).", 400)
        if v != conv.disappear_ttl:
            conv.disappear_ttl = v
            changed.append("disappear_ttl")
    if changed:
        conv.save(update_fields=changed)
        log(conv, member.user, "settings_changed", detail=", ".join(f"{k}={getattr(conv, k)}" if k in ("join_mode", "slow_mode_seconds", "disappear_ttl") else k for k in changed))
    return changed


# -------------------------------------------------------------- invite link
def reset_invite(conv, actor):
    for _ in range(5):
        code = secrets.token_urlsafe(12)
        if not Conversation.objects.filter(invite_code=code).exists():
            break
    had = bool(conv.invite_code)
    conv.invite_code = code
    conv.save(update_fields=["invite_code"])
    log(conv, actor, "invite_reset" if had else "invite_created")
    return code


def revoke_invite(conv, actor):
    if conv.invite_code:
        conv.invite_code = None
        conv.save(update_fields=["invite_code"])
        log(conv, actor, "invite_revoked")


def conv_by_code(code):
    conv = Conversation.objects.filter(invite_code=code, type=Conversation.GROUP).first() if code else None
    if conv is None:
        raise ApiError("This invite link is not valid.", 404)
    return conv


def preview(user, code):
    conv = conv_by_code(code)
    req = GroupJoinRequest.objects.filter(conversation=conv, user=user).first()
    is_member = conv.members.filter(user=user).exists()
    return {
        "name": conv.name,
        "description": conv.description,
        "member_count": conv.members.count(),
        "join_mode": conv.join_mode,
        "is_member": is_member,
        "conversation_id": conv.id if is_member else None,
        "request_status": req.status if req and not is_member else None,
    }


def request_join(user, code):
    conv = conv_by_code(code)
    if conv.members.filter(user=user).exists():
        return {"status": "member", "conversation_id": conv.id}, 200, []
    if conv.members.count() >= services.MAX_GROUP_SIZE:
        raise ApiError("Group is full.", 400)
    now = timezone.now()
    req = GroupJoinRequest.objects.filter(conversation=conv, user=user).first()
    if req is None:
        req = GroupJoinRequest.objects.create(conversation=conv, user=user)
    elif req.status == GroupJoinRequest.DENIED:
        if req.decided_at and now - req.decided_at < timedelta(hours=1):
            raise ApiError("Your request was declined. Try again later.", 403)
        req.status, req.created_at, req.decided_at, req.decided_by = GroupJoinRequest.PENDING, now, None, None
        req.save()
    elif req.status == GroupJoinRequest.APPROVED:  # approved earlier, then left: ask again
        req.status, req.created_at, req.decided_at, req.decided_by = GroupJoinRequest.PENDING, now, None, None
        req.save()
    events = services.conversation_events(conv, only_user_ids=staff_ids(conv))
    return {"status": "pending", "request_id": req.id, "conversation_id": None}, 202, events


def request_json(r):
    return {"id": r.id, "user": user_json(r.user), "status": r.status, "created_at": iso(r.created_at)}


def list_requests(conv):
    return [request_json(r) for r in conv.join_requests.filter(status="pending").select_related("user")]


def decide_request(actor_member, conv, req_id, approve, wrapped_entry=None, valid=None):
    req = conv.join_requests.filter(pk=req_id, status="pending").select_related("user").first()
    if req is None:
        raise ApiError("Request not found.", 404)
    now = timezone.now()
    if not approve:
        req.status, req.decided_by, req.decided_at = GroupJoinRequest.DENIED, actor_member.user, now
        req.save()
        log(conv, actor_member.user, "request_denied", target_id=req.user_id)
        return None
    if conv.members.filter(user=req.user).exists():
        req.status, req.decided_by, req.decided_at = GroupJoinRequest.APPROVED, actor_member.user, now
        req.save()
        return req.user
    if conv.members.count() >= services.MAX_GROUP_SIZE:
        raise ApiError("Group is full.", 400)
    if not valid(wrapped_entry):
        raise ApiError(f"wrapped_keys['{conv.key_version}'] is required.", 400)
    with transaction.atomic():
        ConversationMember.objects.create(
            conversation=conv, user=req.user, wrapped_keys={str(conv.key_version): wrapped_entry}
        )
        req.status, req.decided_by, req.decided_at = GroupJoinRequest.APPROVED, actor_member.user, now
        req.save()
        log(conv, actor_member.user, "request_approved", target_id=req.user_id)
    return req.user


# --------------------------------------------------------------- moderation
def set_member(actor, conv, target_id, data):
    """PATCH a member: role (admin only) and/or muted_until (admin/moderator)."""
    me = ConversationMember.objects.get(conversation=conv, user=actor)
    target = conv.members.filter(user_id=target_id).select_related("user").first()
    if target is None:
        raise ApiError("Member not found.", 404)
    touched = False
    if "role" in data:
        if me.role != ConversationMember.ADMIN:
            raise ApiError("Only admins can change roles.", 403)
        role = data["role"]
        if role not in ("admin", "moderator", "member"):
            raise ApiError("role must be admin, moderator or member.", 400)
        if target.user_id == actor.id and role != "admin" and not conv.members.filter(role="admin").exclude(user_id=actor.id).exists():
            raise ApiError("A group needs at least one admin.", 400)
        if role != target.role:
            old, target.role = target.role, role
            target.save(update_fields=["role"])
            log(conv, actor, "role_changed", target_id=target.user_id, detail=f"{old} -> {role}")
        touched = True
    if "muted_until" in data:
        if me.role not in STAFF:
            raise ApiError("Only admins and moderators can mute members.", 403)
        if target.user_id == actor.id:
            raise ApiError("You cannot mute yourself.", 400)
        if target.role == ConversationMember.ADMIN or (me.role == ConversationMember.MODERATOR and target.role in STAFF):
            raise ApiError("You cannot mute this member.", 403)
        v = data["muted_until"]
        if v is None:
            if target.muted_until:
                target.muted_until = None
                target.save(update_fields=["muted_until"])
                log(conv, actor, "member_unmuted", target_id=target.user_id)
        else:
            until = services.parse_dt(v, "muted_until")
            now = timezone.now()
            if until <= now or until > now + timedelta(days=365):
                raise ApiError("muted_until must be in the future and within a year.", 400)
            target.muted_until = until
            target.save(update_fields=["muted_until"])
            log(conv, actor, "member_muted", target_id=target.user_id, detail=f"until {iso(until)}")
        touched = True
    if not touched:
        raise ApiError("Nothing to change.", 400)
    return target


def can_remove(me, target_role, is_self):
    if is_self:
        return True
    if me.role == ConversationMember.ADMIN:
        return True
    return me.role == ConversationMember.MODERATOR and target_role == ConversationMember.MEMBER


def audit_page(conv, params):
    limit, before = 50, None
    try:
        limit = max(1, min(int(params.get("limit", 50)), 100))
        b = params.get("before")
        before = int(b) if b not in (None, "") else None
    except ValueError:
        raise ApiError("limit and before must be integers.", 400)
    qs = conv.audit.select_related("actor", "target")
    if before is not None:
        qs = qs.filter(id__lt=before)
    rows = list(qs[: limit + 1])
    return {
        "results": [
            {
                "id": r.id,
                "action": r.action,
                "actor": {"id": r.actor_id, "name": r.actor.name} if r.actor else None,
                "target": {"id": r.target_id, "name": r.target.name} if r.target else None,
                "detail": r.detail,
                "created_at": iso(r.created_at),
            }
            for r in rows[:limit]
        ],
        "has_more": len(rows) > limit,
    }


# ----------------------------------------------------------------- reports
def report_message(user, message_id, data):
    msg = Message.objects.select_related("conversation").filter(pk=message_id).first()
    member = ConversationMember.objects.filter(conversation_id=msg.conversation_id, user=user).first() if msg else None
    if msg is None or member is None:
        raise ApiError("Message not found.", 404)
    reason = data.get("reason")
    if not isinstance(reason, str) or not reason.strip() or len(reason.strip()) > 200:
        raise ApiError("reason must be 1-200 characters.", 400)
    if msg.sender_id == user.id:
        raise ApiError("You cannot report your own message.", 400)
    if msg.conversation.type != Conversation.GROUP:
        raise ApiError("Reports are for group messages.", 400)
    rep, created = MessageReport.objects.get_or_create(
        message=msg, reporter=user, defaults={"conversation": msg.conversation, "reason": reason.strip()}
    )
    return rep, created


def report_json(r):
    return {
        "id": r.id,
        "message_id": r.message_id,
        "sender_id": r.message.sender_id,
        "reporter": {"id": r.reporter_id, "name": r.reporter.name},
        "reason": r.reason,
        "created_at": iso(r.created_at),
        "resolved": r.resolved_at is not None,
    }


# ------------------------------------------------------ scheduled messages
def scheduled_json(s):
    return {
        "id": s.id,
        "conversation_id": s.conversation_id,
        "ciphertext": s.ciphertext,
        "nonce": s.nonce,
        "key_version": s.key_version,
        "send_at": iso(s.send_at),
        "created_at": iso(s.created_at),
        "status": "delivered" if s.delivered_at else "cancelled" if s.cancelled_at else "pending",
        "error": s.error,
    }


def create_scheduled(user, conv_id, data):
    member = services.get_member(user, conv_id)
    conv = member.conversation
    services.check_send_permissions(member, conv, "text")
    ct = services._clean_str(data.get("ciphertext"), services.MAX_CIPHERTEXT)
    nonce = services._clean_str(data.get("nonce"), 128)
    if not ct or not nonce:
        raise ApiError("ciphertext and nonce are required.", 400)
    kv = data.get("key_version", 1)
    if not isinstance(kv, int) or isinstance(kv, bool) or kv < 1 or kv > conv.key_version:
        raise ApiError("Invalid key_version.", 400)
    send_at = services.parse_dt(data.get("send_at"), "send_at")
    now = timezone.now()
    if send_at <= now + timedelta(seconds=5) or send_at > now + timedelta(days=90):
        raise ApiError("send_at must be in the future and within 90 days.", 400)
    pending = ScheduledMessage.objects.filter(
        conversation=conv, sender=user, delivered_at__isnull=True, cancelled_at__isnull=True
    )
    if pending.count() >= MAX_PENDING_SCHEDULED:
        raise ApiError("Too many scheduled messages.", 400)
    return ScheduledMessage.objects.create(
        conversation=conv, sender=user, ciphertext=ct, nonce=nonce, key_version=kv, send_at=send_at
    )


def cancel_scheduled(user, sched_id):
    s = ScheduledMessage.objects.filter(pk=sched_id, sender=user).first()
    if s is None:
        raise ApiError("Scheduled message not found.", 404)
    if s.delivered_at or s.cancelled_at:
        raise ApiError("This message is no longer scheduled.", 400)
    s.cancelled_at = timezone.now()
    s.save(update_fields=["cancelled_at"])
    return s


def deliver_due_scheduled(conv_ids=None):
    """Deliver due scheduled messages (all, or only for the given conversations). Each is claimed
    atomically so several workers never double-send. Returns ws events for services.dispatch()."""
    now = timezone.now()
    qs = ScheduledMessage.objects.filter(delivered_at__isnull=True, cancelled_at__isnull=True, send_at__lte=now)
    if conv_ids is not None:
        qs = qs.filter(conversation_id__in=conv_ids)
    events = []
    for s in list(qs.select_related("sender").order_by("send_at", "id")[:200]):
        if ScheduledMessage.objects.filter(pk=s.pk, delivered_at__isnull=True, cancelled_at__isnull=True).update(delivered_at=now) != 1:
            continue
        try:
            _msg, ev, _ = services.create_message(
                s.sender, s.conversation_id,
                {"ciphertext": s.ciphertext, "nonce": s.nonce, "key_version": s.key_version, "client_id": f"sched-{s.id}"},
                scheduled=True,
            )
            events += ev
        except ApiError as e:  # sender was removed / muted meanwhile: keep a record, do not send
            ScheduledMessage.objects.filter(pk=s.pk).update(delivered_at=None, cancelled_at=now, error=str(e.detail)[:200])
    return events


def drop_member_data(user_id, conv_id):
    ScheduledMessage.objects.filter(
        sender_id=user_id, conversation_id=conv_id, delivered_at__isnull=True, cancelled_at__isnull=True
    ).update(cancelled_at=timezone.now(), error="Left the group")
