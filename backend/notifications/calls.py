"""1:1 call history, written from the websocket signalling consumer. Metadata only; the server never sees media.

Lifecycle: invite -> `ringing`; callee accepts -> `answered`; callee rejects -> `declined` (or `busy` when the callee
was already in a call); caller hangs up while ringing -> `cancelled` (or `missed` when the ring timed out);
callee unreachable (offline) -> `missed`. A ringing row nobody settled for STALE_SECONDS becomes `missed`.
A missed or cancelled call is a "missed call" for the callee: it raises the badge and makes a notification."""
from datetime import timedelta

from django.db.models import Q
from django.utils import timezone

from accounts.utils import iso

from . import services as notif
from .models import CallLog, CallSeen, Notification

STALE_SECONDS = 90
PAGE = 40


def _peer(u):
    return {"id": u.id, "name": u.name, "avatar_url": u.avatar_url}


def serialize(log, viewer_id):
    outgoing = log.caller_id == viewer_id
    other = log.callee if outgoing else log.caller
    status = log.status
    secs = None
    if log.answered_at and log.ended_at:
        secs = max(0, int((log.ended_at - log.answered_at).total_seconds()))
    return {
        "id": log.id, "direction": "outgoing" if outgoing else "incoming", "peer": _peer(other), "kind": log.kind,
        "status": status, "missed": (not outgoing) and status in CallLog.MISSED_FOR_CALLEE,
        "started_at": iso(log.started_at), "answered_at": iso(log.answered_at), "ended_at": iso(log.ended_at),
        "duration_seconds": secs,
    }


def _event(uid, log):
    return (uid, {"type": "call.log", "call": serialize(log, uid), "missed_count": missed_count(uid)}, False)


def _finish(log, status, collect):
    """Settle a ringing call. Notifies the callee when it counts as missed. Returns the websocket events."""
    now = timezone.now()
    n = CallLog.objects.filter(pk=log.pk, status=CallLog.RINGING).update(status=status, ended_at=now)
    if not n:
        return False
    log.status, log.ended_at = status, now
    if status in CallLog.MISSED_FOR_CALLEE:
        word = "video" if log.kind == CallLog.VIDEO else "voice"
        notif.notify(log.callee, Notification.MISSED_CALL, f"Missed {word} call from {log.caller.name}", "", "/calls",
                     f"call:{log.call_id}", actor=log.caller, collect=collect)
    collect.append(_event(log.callee_id, log))
    collect.append(_event(log.caller_id, log))
    return True


def settle_stale(collect=None):
    """Ringing rows older than STALE_SECONDS were never settled (a tab closed): count them as missed.
    Sync callers leave `collect` empty and the live events are sent here."""
    send = collect is None
    collect = [] if send else collect
    cutoff = timezone.now() - timedelta(seconds=STALE_SECONDS)
    for log in CallLog.objects.filter(status=CallLog.RINGING, started_at__lt=cutoff).select_related("caller", "callee")[:100]:
        _finish(log, CallLog.MISSED, collect)
    if send and collect:
        from chat.services import dispatch

        dispatch(collect)
    return collect


def _find(call_id, a_id, b_id):
    return (CallLog.objects.filter(call_id=call_id).filter(
        Q(caller_id=a_id, callee_id=b_id) | Q(caller_id=b_id, callee_id=a_id)
    ).select_related("caller", "callee").order_by("-id").first())


def on_invite(caller, callee_id, call_id, video, unavailable=None):
    """Returns websocket events. `unavailable`: 'offline' logs a missed call for the callee; 'blocked' logs nothing."""
    if unavailable == "blocked":
        return []
    call_id = str(call_id)[:64]
    log = CallLog.objects.create(call_id=call_id, caller=caller, callee_id=callee_id, kind=CallLog.VIDEO if video else CallLog.AUDIO)
    events = []
    if unavailable:
        log = CallLog.objects.select_related("caller", "callee").get(pk=log.pk)
        _finish(log, CallLog.MISSED, events)
    else:
        events.append(_event(caller.id, CallLog.objects.select_related("caller", "callee").get(pk=log.pk)))
    return events


def on_signal(user, kind, to_id, call_id, content):
    """accept / reject / end from `user` about the call with `to_id`. Returns websocket events."""
    log = _find(str(call_id)[:64], user.id, to_id)
    events = []
    if log is None:
        return events
    now = timezone.now()
    is_callee = log.callee_id == user.id
    if kind == "call.accept" and is_callee and log.status == CallLog.RINGING:
        if CallLog.objects.filter(pk=log.pk, status=CallLog.RINGING).update(status=CallLog.ANSWERED, answered_at=now):
            log.status, log.answered_at = CallLog.ANSWERED, now
            events += [_event(log.caller_id, log), _event(log.callee_id, log)]
    elif kind == "call.reject" and is_callee and log.status == CallLog.RINGING:
        _finish(log, CallLog.BUSY if content.get("busy") else CallLog.DECLINED, events)
    elif kind == "call.end":
        if log.status == CallLog.RINGING:
            if is_callee:
                _finish(log, CallLog.DECLINED, events)
            else:
                _finish(log, CallLog.MISSED if content.get("reason") == "timeout" else CallLog.CANCELLED, events)
        elif log.status == CallLog.ANSWERED and log.ended_at is None:
            CallLog.objects.filter(pk=log.pk, ended_at__isnull=True).update(ended_at=now)
            log.ended_at = now
            events += [_event(log.caller_id, log), _event(log.callee_id, log)]
    return events


# ---- queries ---------------------------------------------------------------------------------------------
def visible(user):
    return CallLog.objects.filter(Q(caller=user, caller_hidden=False) | Q(callee=user, callee_hidden=False))


def list_for(user, before=None, missed=False, limit=PAGE):
    settle_stale()
    qs = visible(user).select_related("caller", "callee")
    if missed:
        qs = qs.filter(callee=user, status__in=CallLog.MISSED_FOR_CALLEE)
    if before:
        qs = qs.filter(id__lt=before)
    rows = list(qs.order_by("-id")[:limit])
    return rows, (rows[-1].id if len(rows) == limit else None)


def seen_at(user_id):
    row = CallSeen.objects.filter(user_id=user_id).first()
    return row.seen_at if row else None


def missed_count(user_id):
    qs = CallLog.objects.filter(callee_id=user_id, callee_hidden=False, status__in=CallLog.MISSED_FOR_CALLEE)
    s = seen_at(user_id)
    if s:
        qs = qs.filter(ended_at__gt=s)  # missed calls end when they are settled
    return qs.count()


def mark_seen(user_id):
    CallSeen.objects.update_or_create(user_id=user_id, defaults={"seen_at": timezone.now()})


def hide(user, log):
    field = "caller_hidden" if log.caller_id == user.id else "callee_hidden"
    setattr(log, field, True)
    if log.caller_hidden and log.callee_hidden:
        log.delete()
    else:
        log.save(update_fields=[field])


def clear(user):
    CallLog.objects.filter(caller=user).update(caller_hidden=True)
    CallLog.objects.filter(callee=user).update(callee_hidden=True)
    CallLog.objects.filter(caller_hidden=True, callee_hidden=True).delete()
