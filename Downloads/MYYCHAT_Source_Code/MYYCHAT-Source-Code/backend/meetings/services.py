"""Meeting business logic (sync, DB only). Real-time pushes are returned as event dicts:
{"to": "all"|"user"|"wait"|"everyone", "uid": int, "payload": {...}, "close": code|None, "exclude_user": uid|None,
 "activate": bool} and sent by `dispatch()` / `adispatch()`."""
from datetime import timedelta

from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer
from django.conf import settings
from django.core.cache import cache
from django.db import transaction
from django.utils import timezone

from accounts.models import User
from accounts.serializers import ApiError, contact_ids, user_public
from accounts.utils import counter_decr, counter_get, counter_incr, iso

from . import attendance as att
from .models import AttendanceSession, HandRaise, Meeting, MeetingParticipant, TranscriptLine

MAX_STROKES = 2000
MAX_CHAT = 2000
MAX_CAPTION = 400
MAX_NOTE = 2000
MAX_NOTES = 300
MAX_ROOMS = 10
HOST_LIKE = ("host", "cohost")


# ------------------------------------------------------------------ groups
def g_all(code):
    return f"meet_{code}"


def g_wait(code):
    return f"meetw_{code}"


def g_user(code, uid):
    return f"meetu_{code}_{uid}"


def ev(to, payload, uid=None, close=None, exclude_user=None, activate=False):
    return {"to": to, "uid": uid, "payload": payload, "close": close, "exclude_user": exclude_user, "activate": activate}


def _targets(code, e):
    if e["to"] == "all":
        return [g_all(code)]
    if e["to"] == "wait":
        return [g_wait(code)]
    if e["to"] == "everyone":
        return [g_all(code), g_wait(code)]
    return [g_user(code, e["uid"])]


def _msg(e):
    return {"type": "m.event", "payload": e["payload"], "close": e["close"],
            "exclude_user": e["exclude_user"], "activate": e["activate"]}


def dispatch(code, events):
    layer = get_channel_layer()
    for e in events:
        for g in _targets(code, e):
            async_to_sync(layer.group_send)(g, _msg(e))


async def adispatch(code, events):
    layer = get_channel_layer()
    for e in events:
        for g in _targets(code, e):
            await layer.group_send(g, _msg(e))


# ------------------------------------------------------------ media / waiting (cache)
def _media_key(code, uid):
    return f"meet:{code}:media:{uid}"


def get_media(code, uid):
    m = cache.get(_media_key(code, uid)) or {}
    return {"audio": m.get("audio", True), "video": m.get("video", True), "sharing": m.get("sharing", False)}


def set_media(code, uid, **kw):
    m = get_media(code, uid)
    m.update(kw)
    cache.set(_media_key(code, uid), m, 86400)
    return m


def clear_media(code, uid):
    cache.delete(_media_key(code, uid))


# ------------------------------------------------------------------ live captions (meeting-wide switch, cache only)
def captions_on(code):
    return bool(cache.get(f"meet:{code}:captions"))


def set_captions(code, on):
    if on:
        cache.set(f"meet:{code}:captions", True, 86400)
    else:
        cache.delete(f"meet:{code}:captions")


# ------------------------------------------------------------------ screen access (per person) and recording flag
def _access_key(code):
    return f"meet:{code}:screen_access"


def screen_access(code):
    return dict(cache.get(_access_key(code)) or {})


def set_screen_access(code, uid, allow):
    a = screen_access(code)
    a[str(uid)] = "allow" if allow else "deny"
    cache.set(_access_key(code), a, 86400)


# ---- stage and audience ------------------------------------------------------------------------------
# Calls are peer to peer, so only a limited number of people can send audio and video at once. Everyone can join
# (up to the meeting limit, 50 or more): the first MAX_STAGE people and all hosts are "on stage"; later joiners are
# in the audience: they see and hear the stage, and the host can bring them on stage (for example after a raised hand).
MAX_STAGE = int(getattr(settings, "MEETING_MAX_STAGE", 8))  # a settings override lets tests use a small stage


def _stage_key(code):
    return f"meet:{code}:stage"


def stage_ids(meeting, online=None):
    """Ids of online people on stage. Fills free slots in join order and keeps earlier decisions."""
    if online is None:
        online = online_user_ids(meeting)
    st = cache.get(_stage_key(meeting.code)) or {"on": [], "off": []}
    on = [u for u in st["on"]]
    changed = False
    hosts = set(host_ids(meeting))
    for uid in sorted(online, key=lambda u: (u not in hosts,)):
        if uid in on or uid in st["off"]:
            continue
        if uid in hosts or len([u for u in on if u in online]) < MAX_STAGE:
            on.append(uid)
            changed = True
    if changed:
        cache.set(_stage_key(meeting.code), {"on": on, "off": st["off"]}, 86400)
    return {u for u in on if u in online}


def set_stage(meeting, uid, on):
    st = cache.get(_stage_key(meeting.code)) or {"on": [], "off": []}
    ons = [u for u in st["on"] if u != uid]
    offs = [u for u in st["off"] if u != uid]
    if not on:
        # Pin the current audience, so a freed slot stays free for the person the host picks next.
        current = stage_ids(meeting)
        for u in online_user_ids(meeting):
            if u not in current and u != uid and u not in offs and u not in ons:
                offs.append(u)
    (ons if on else offs).append(uid)
    cache.set(_stage_key(meeting.code), {"on": ons, "off": offs}, 86400)


def is_on_stage(meeting, uid):
    return uid in stage_ids(meeting)


def can_share(meeting, p):
    """Hosts and co-hosts always can. Others follow an explicit host decision, else the meeting setting.
    People in the audience cannot share until they are brought on stage."""
    if p.is_host_like:
        return True
    if not is_on_stage(meeting, p.user_id):
        return False
    rule = screen_access(meeting.code).get(str(p.user_id))
    if rule:
        return rule == "allow"
    return (meeting.settings or {}).get("allow_screen_share", "all") == "all"


def recording_state(code):
    return cache.get(f"meet:{code}:recording") or None


def set_recording(code, on, by=""):
    if on:
        cache.set(f"meet:{code}:recording", {"by": by, "since": timezone.now().isoformat()}, 86400)
    else:
        cache.delete(f"meet:{code}:recording")


# ------------------------------------------------------------------ breakout rooms
def breakout_state(meeting):
    b = meeting.breakouts if isinstance(meeting.breakouts, dict) else {}
    if not b.get("active"):
        return {"active": False, "rooms": [], "assign": {}}
    return {"active": True, "rooms": list(b.get("rooms", [])), "assign": dict(b.get("assign", {}))}


def room_of(meeting, uid):
    """Which room a user is in right now: 'main' or a breakout room id such as 'r2'."""
    b = breakout_state(meeting)
    return b["assign"].get(str(uid), "main") if b["active"] else "main"


def _wait_key(code, uid):
    return f"meet:{code}:wait:{uid}"


def wait_incr(code, uid):
    return counter_incr(_wait_key(code, uid), 86400)


def wait_decr(code, uid):
    return counter_decr(_wait_key(code, uid))


# --------------------------------------------------------------- lookups
def plan_max(user):
    return user.limits["max_meeting_participants"]


def effective_max(meeting):
    return min(int(meeting.get_settings().get("max_participants") or 0) or 10**6, plan_max(meeting.host))


def get_meeting(code):
    m = Meeting.objects.select_related("host").filter(code=(code or "").lower()).first()
    if m is None:
        raise ApiError("Meeting not found.", 404)
    return m


def get_participant(meeting, user):
    p = MeetingParticipant.objects.filter(meeting=meeting, user=user).first()
    if p is None:
        raise ApiError("You have not joined this meeting.", 403)
    return p


def stale_cutoff():
    return timezone.now() - timedelta(seconds=settings.HEARTBEAT_STALE_SECONDS)


def online_sessions(meeting):
    return AttendanceSession.objects.filter(
        participant__meeting=meeting, left_at__isnull=True, last_heartbeat__gte=stale_cutoff()
    ).select_related("participant__user")


def online_user_ids(meeting):
    return set(online_sessions(meeting).values_list("participant__user_id", flat=True))


def serialize_meeting(meeting, user=None, role=None):
    if role is None and user is not None:
        if meeting.host_id == user.id:
            role = "host"
        else:
            p = MeetingParticipant.objects.filter(meeting=meeting, user=user).first()
            role = p.role if p else None
    return {
        "id": meeting.id,
        "code": meeting.code,
        "title": meeting.title,
        "host": user_public(meeting.host, viewer_id=user.id if user else None),
        "status": meeting.status,
        "scheduled_at": iso(meeting.scheduled_at),
        "started_at": iso(meeting.started_at),
        "ended_at": iso(meeting.ended_at),
        "settings": meeting.get_settings(),
        "created_at": iso(meeting.created_at),
        "my_role": role,
        "link": f"/meet/{meeting.code}",
        "transcript_on": meeting.transcript_on,
        "has_summary": bool(meeting.summary),
    }


# ------------------------------------------------------------------ create / join / end
def clean_settings(raw, host, base=None):
    s = dict(base or {})
    if raw is None:
        raw = {}
    if not isinstance(raw, dict):
        raise ApiError("settings must be an object.")
    if "waiting_room" in raw:
        if not isinstance(raw["waiting_room"], bool):
            raise ApiError("waiting_room must be a boolean.")
        s["waiting_room"] = raw["waiting_room"]
    for k in ("allow_screen_share", "allow_whiteboard_edit"):
        if k in raw:
            if raw[k] not in ("all", "host"):
                raise ApiError(f"{k} must be 'all' or 'host'.")
            s[k] = raw[k]
    if "attendance_threshold_pct" in raw:
        v = raw["attendance_threshold_pct"]
        if not isinstance(v, (int, float)) or isinstance(v, bool) or not 1 <= v <= 100:
            raise ApiError("attendance_threshold_pct must be between 1 and 100.")
        s["attendance_threshold_pct"] = int(v)
    cap = plan_max(host)
    if "max_participants" in raw:
        v = raw["max_participants"]
        if not isinstance(v, int) or isinstance(v, bool) or v < 2:
            raise ApiError("max_participants must be an integer >= 2.")
        s["max_participants"] = min(v, cap)
    s.setdefault("max_participants", cap)
    s["max_participants"] = min(s["max_participants"], cap)
    return s


def create_meeting(user, data):
    title = data.get("title", "")
    if not isinstance(title, str) or len(title) > 200:
        raise ApiError("Invalid title.")
    scheduled_at = None
    if data.get("scheduled_at"):
        from django.utils.dateparse import parse_datetime

        scheduled_at = parse_datetime(data["scheduled_at"]) if isinstance(data["scheduled_at"], str) else None
        if scheduled_at is None:
            raise ApiError("Invalid scheduled_at.")
        if timezone.is_naive(scheduled_at):
            scheduled_at = timezone.make_aware(scheduled_at, __import__("datetime").timezone.utc)
    s = clean_settings(data.get("settings"), user, base={"waiting_room": False, "allow_screen_share": "all",
                                                         "allow_whiteboard_edit": "all", "attendance_threshold_pct": 75})
    meeting = Meeting.objects.create(title=title.strip(), host=user, scheduled_at=scheduled_at, settings=s)
    MeetingParticipant.objects.create(meeting=meeting, user=user, role="host", admitted=True)
    return meeting


def join_meeting(user, code):
    """REST join. Returns (meeting, participant)."""
    with transaction.atomic():
        meeting = Meeting.objects.select_for_update().select_related("host").filter(code=(code or "").lower()).first()
        if meeting is None:
            raise ApiError("Meeting not found.", 404)
        if meeting.status == Meeting.ENDED:
            raise ApiError("This meeting has ended.", 403)
        is_host = meeting.host_id == user.id
        p = MeetingParticipant.objects.filter(meeting=meeting, user=user).first()
        if p and p.banned:
            raise ApiError("You were removed from this meeting.", 403)
        if not is_host and p is None and meeting.locked:
            raise ApiError("This meeting is locked.", 403)
        if not is_host:
            online = online_user_ids(meeting)
            if user.id not in online and len(online) >= effective_max(meeting):
                raise ApiError("This meeting is full.", 403)
        if p is None:
            admitted = is_host or not meeting.get_settings().get("waiting_room")
            p = MeetingParticipant.objects.create(
                meeting=meeting, user=user, role="host" if is_host else "participant", admitted=admitted
            )
        if is_host and meeting.status == Meeting.SCHEDULED:
            meeting.status = Meeting.LIVE
            meeting.started_at = timezone.now()
            meeting.save(update_fields=["status", "started_at"])
    return meeting, p


def close_all_sessions(meeting, when):
    AttendanceSession.objects.filter(participant__meeting=meeting, left_at__isnull=True).update(left_at=when)
    HandRaise.objects.filter(meeting=meeting, lowered_at__isnull=True).update(lowered_at=when)


def end_meeting(meeting):
    now = timezone.now()
    with transaction.atomic():
        Meeting.objects.filter(pk=meeting.pk).update(status=Meeting.ENDED, ended_at=now)
        meeting.status, meeting.ended_at = Meeting.ENDED, now
        close_all_sessions(meeting, now)
    set_captions(meeting.code, False)
    set_recording(meeting.code, False)
    cache.delete(_access_key(meeting.code))
    cache.delete(_stage_key(meeting.code))
    return [ev("everyone", {"type": "ended"}, close=1000)]


# ------------------------------------------------------------------ attendance report
def attendance_report(meeting, viewer):
    now = timezone.now()
    s = meeting.get_settings()
    threshold = s["attendance_threshold_pct"]
    window_end = meeting.ended_at or now
    duration = int((window_end - meeting.started_at).total_seconds()) if meeting.started_at else 0
    contacts = contact_ids(viewer.id)
    hands = {}
    for uid in HandRaise.objects.filter(meeting=meeting).values_list("user_id", flat=True):
        hands[uid] = hands.get(uid, 0) + 1
    rows = []
    parts = MeetingParticipant.objects.filter(meeting=meeting).select_related("user").prefetch_related("sessions")
    for p in parts:
        if not p.admitted and not p.sessions.all():
            continue
        r = att.user_attendance(
            [(x.joined_at, x.left_at, x.last_heartbeat) for x in p.sessions.all()],
            meeting.started_at, meeting.ended_at, now, threshold, settings.HEARTBEAT_STALE_SECONDS,
        )
        rows.append({
            "user": user_public(p.user, contacts=contacts, include_email=True),
            "first_join": iso(r["first_join"]),
            "last_leave": iso(r["last_leave"]),
            "total_seconds": r["total_seconds"],
            "percentage": r["percentage"],
            "sessions": r["sessions"],
            "status": r["status"],
            "hand_raises": hands.get(p.user_id, 0),
        })
    rows.sort(key=lambda x: (-x["percentage"], x["user"]["name"].lower()))
    return {"meeting": serialize_meeting(meeting, viewer), "duration_seconds": duration,
            "threshold_pct": threshold, "rows": rows}


# ------------------------------------------------------------------ real-time state
def participant_payload(meeting, p, joined_at=None, hands=None, stage=None):
    code = meeting.code
    if hands is None:
        hands = hands_map(meeting)
    if stage is None:
        stage = stage_ids(meeting)
    media = get_media(code, p.user_id)
    return {
        "user_id": p.user_id,
        "name": p.user.name,
        "avatar_url": p.user.avatar_url,
        "role": p.role,
        "audio": media["audio"],
        "video": media["video"],
        "sharing": media["sharing"],
        "joined_at": iso(joined_at),
        "hand_raised_at": iso(hands.get(p.user_id)),
        "room": room_of(meeting, p.user_id),
        "can_share": can_share(meeting, p),
        "on_stage": p.user_id in stage,
    }


def hands_map(meeting):
    out = {}
    for h in HandRaise.objects.filter(meeting=meeting, lowered_at__isnull=True).order_by("raised_at", "id"):
        out.setdefault(h.user_id, h.raised_at)
    return out


def online_participants(meeting):
    first = {}
    parts = {}
    for s in online_sessions(meeting).order_by("joined_at", "id"):
        first.setdefault(s.participant_id, s.joined_at)
        parts[s.participant_id] = s.participant
    return [(parts[k], first[k]) for k in parts]


def waiting_list(meeting):
    out = []
    for p in MeetingParticipant.objects.filter(meeting=meeting, admitted=False, banned=False).select_related("user"):
        if counter_get(_wait_key(meeting.code, p.user_id)) > 0:
            out.append({"user_id": p.user_id, "name": p.user.name})
    return out


def build_state(meeting, p):
    hm = hands_map(meeting)
    state = {
        "type": "meeting.state",
        "you": {"user_id": p.user_id, "role": p.role, "admitted": p.admitted},
        "locked": meeting.locked,
        "participants": [],
        "hands": [],
        "whiteboard": [],
        "started_at": iso(meeting.started_at),
        "transcript_on": meeting.transcript_on,
        "captions_on": captions_on(meeting.code),
        "breakouts": breakout_state(meeting),
        "recording": bool(recording_state(meeting.code)),
        "notes": [],
        "notes_locked": meeting.notes_locked,
    }
    if p.admitted:
        stage = stage_ids(meeting)
        state["participants"] = [participant_payload(meeting, x, j, hm, stage) for x, j in online_participants(meeting)]
        state["max_stage"] = MAX_STAGE
        state["hands"] = [uid for uid, _ in sorted(hm.items(), key=lambda kv: kv[1])]
        state["whiteboard"] = list(meeting.whiteboard or [])
        state["notes"] = list(meeting.notes or [])
        if p.is_host_like:
            state["waiting"] = waiting_list(meeting)
    return state


def host_ids(meeting):
    return list(MeetingParticipant.objects.filter(meeting=meeting, role__in=HOST_LIKE).values_list("user_id", flat=True))


def connect_check(code, user):
    """-> dict or None (None => close 4403)."""
    meeting = Meeting.objects.select_related("host").filter(code=code).first()
    if meeting is None or meeting.status == Meeting.ENDED:
        return None
    p = MeetingParticipant.objects.filter(meeting=meeting, user=user).first()
    if p is None or p.banned:
        return None
    return {"role": p.role, "admitted": p.admitted}


def open_session(code, user):
    """Create an attendance session. -> (session_id, state, events, error)"""
    meeting = get_meeting(code)
    if meeting.status == Meeting.ENDED:
        raise ApiError("Meeting has ended.", 403)
    p = get_participant(meeting, user)
    if p.banned or not p.admitted:
        raise ApiError("Not admitted.", 403)
    already = AttendanceSession.objects.filter(
        participant=p, left_at__isnull=True, last_heartbeat__gte=stale_cutoff()
    ).exists()
    if not already and not p.is_host_like and len(online_user_ids(meeting) - {user.id}) >= effective_max(meeting):
        raise ApiError("This meeting is full.", 403)
    now = timezone.now()
    s = AttendanceSession.objects.create(participant=p, joined_at=now, last_heartbeat=now)
    events = []
    if not already:
        clear_media(code, user.id)
        events.append(ev("all", {"type": "participant.joined", "participant": participant_payload(meeting, p, now)},
                         exclude_user=user.id))
    return s.id, build_state(meeting, p), events


def heartbeat(session_id):
    AttendanceSession.objects.filter(pk=session_id, left_at__isnull=True).update(last_heartbeat=timezone.now())


def close_session(code, user_id, session_id):
    now = timezone.now()
    AttendanceSession.objects.filter(pk=session_id, left_at__isnull=True).update(left_at=now)
    meeting = Meeting.objects.filter(code=code).first()
    if meeting is None or meeting.status == Meeting.ENDED:
        return []
    still = AttendanceSession.objects.filter(
        participant__meeting=meeting, participant__user_id=user_id, left_at__isnull=True, last_heartbeat__gte=stale_cutoff()
    ).exists()
    if still:
        return []
    events = lower_hand(meeting, user_id)
    clear_media(code, user_id)
    events.append(ev("all", {"type": "participant.left", "user_id": user_id}))
    return events


# ------------------------------------------------------------------ hands
def raise_hand(meeting, user_id):
    with transaction.atomic():
        if HandRaise.objects.filter(meeting=meeting, user_id=user_id, lowered_at__isnull=True).exists():
            return []
        h = HandRaise.objects.create(meeting=meeting, user_id=user_id, raised_at=timezone.now())
    return [ev("all", {"type": "hand.raised", "user_id": user_id, "raised_at": iso(h.raised_at)})]


def lower_hand(meeting, user_id):
    n = HandRaise.objects.filter(meeting=meeting, user_id=user_id, lowered_at__isnull=True).update(lowered_at=timezone.now())
    return [ev("all", {"type": "hand.lowered", "user_id": user_id})] if n else []


# ------------------------------------------------------------------ frame handlers
def _require_host_like(p):
    if not p.is_host_like:
        raise ApiError("Only the host or a co-host can do that.", 403)


def _uid(frame):
    v = frame.get("user_id")
    if not isinstance(v, int) or isinstance(v, bool):
        raise ApiError("user_id is required.")
    return v


def _is_online(meeting, uid):
    return uid in online_user_ids(meeting)


def handle_frame(code, user, frame):
    """Process any non-signal client frame for an admitted participant. Returns events."""
    meeting = get_meeting(code)
    if meeting.status == Meeting.ENDED:
        raise ApiError("Meeting has ended.", 403)
    p = get_participant(meeting, user)
    if p.banned or not p.admitted:
        raise ApiError("Not admitted.", 403)
    kind = frame.get("type")
    cfg = meeting.get_settings()

    if kind == "hand.raise":
        return raise_hand(meeting, user.id)
    if kind == "hand.lower":
        target = frame.get("user_id", user.id)
        if target != user.id:
            _require_host_like(p)
        if not isinstance(target, int) or isinstance(target, bool):
            raise ApiError("Invalid user_id.")
        return lower_hand(meeting, target)

    if kind == "media.state":
        kw = {k: bool(frame[k]) for k in ("audio", "video") if k in frame}
        if not is_on_stage(meeting, user.id):
            kw = {k: False for k in kw}  # the audience cannot publish audio or video
        set_media(code, user.id, **kw)
        return [ev("all", {"type": "participant.updated", "participant": participant_payload(meeting, p)})]

    if kind == "screenshare.state":
        sharing = bool(frame.get("sharing"))
        if sharing and not can_share(meeting, p):
            raise ApiError("The host has not allowed you to share your screen.", 403)
        set_media(code, user.id, sharing=sharing)
        return [ev("all", {"type": "participant.updated", "participant": participant_payload(meeting, p)})]

    if kind == "chat":
        text = frame.get("text")
        if not isinstance(text, str) or not text.strip():
            raise ApiError("Message is empty.")
        return [ev("all", {"type": "chat", "user_id": user.id, "name": user.name,
                           "text": text.strip()[:MAX_CHAT], "at": iso(timezone.now())})]

    if kind.startswith("notes."):
        return _notes(meeting, p, user, frame)
    if kind == "caption":
        return _caption(meeting, user, frame)
    if kind == "captions.set":
        on = bool(frame.get("on"))
        set_captions(code, on)
        return [ev("all", {"type": "captions.state", "on": on, "by": user.name})]

    if kind == "whiteboard.update":
        if cfg["allow_whiteboard_edit"] != "all" and not p.is_host_like:
            raise ApiError("Only the host can edit the whiteboard.", 403)
        return _whiteboard(meeting, user, frame)

    if kind.startswith("host."):
        return _host_action(meeting, p, user, frame)
    raise ApiError("Unknown frame type.")


def _notes(meeting, p, user, frame):
    """Shared meeting notes: a list of short entries, each with its author. Everyone may add (unless the host locked
    it), authors edit their own, authors and hosts delete. Meeting-wide: not limited to a breakout room."""
    kind = frame["type"]
    with transaction.atomic():
        m = Meeting.objects.select_for_update().get(pk=meeting.pk)
        notes = list(m.notes or [])
        if kind in ("notes.add", "notes.edit") and m.notes_locked and not p.is_host_like:
            raise ApiError("The host has locked the notes.", 403)
        if kind == "notes.add":
            text = frame.get("text")
            if not isinstance(text, str) or not text.strip():
                raise ApiError("Note is empty.")
            if len(notes) >= MAX_NOTES:
                raise ApiError("These meeting notes are full.", 400)
            note = {"id": max([n["id"] for n in notes] + [0]) + 1, "user_id": user.id, "name": user.name,
                    "text": text.strip()[:MAX_NOTE], "at": iso(timezone.now()), "edited": False}
            notes.append(note)
            ev_out = {"type": "notes.added", "note": note}
        else:
            nid = frame.get("id")
            note = next((n for n in notes if n["id"] == nid), None) if isinstance(nid, int) and not isinstance(nid, bool) else None
            if note is None:
                raise ApiError("Note not found.", 404)
            own = note["user_id"] == user.id
            if kind == "notes.edit":
                text = frame.get("text")
                if not own:
                    raise ApiError("You can only edit your own notes.", 403)
                if not isinstance(text, str) or not text.strip():
                    raise ApiError("Note is empty.")
                note["text"], note["edited"] = text.strip()[:MAX_NOTE], True
                ev_out = {"type": "notes.updated", "note": note}
            elif kind == "notes.delete":
                if not own and not p.is_host_like:
                    raise ApiError("Only the author or the host can remove a note.", 403)
                notes = [n for n in notes if n["id"] != nid]
                ev_out = {"type": "notes.removed", "id": nid}
            else:
                raise ApiError("Unknown frame type.")
        m.notes = notes
        m.save(update_fields=["notes"])
    return [ev("all", ev_out)]


def notes_text(meeting):
    """Plain-text export of the shared notes."""
    lines = [f"{meeting.title or 'Meeting'} ({meeting.code}): shared notes", ""]
    for n in meeting.notes or []:
        lines.append(f"[{n['at'][11:16]}] {n['name']}: {n['text']}")
    return "\n".join(lines) + "\n"


def _caption(meeting, user, frame):
    """Live caption from the speaker's browser. Interim text is only relayed; finished sentences are also saved
    when the host has the transcript on. Captions go to everyone in the speaker's room."""
    text = frame.get("text")
    if not isinstance(text, str) or not text.strip():
        return []
    text = " ".join(text.split())[:MAX_CAPTION]
    final = bool(frame.get("final"))
    room = room_of(meeting, user.id)
    now = timezone.now()
    if final and meeting.transcript_on:
        TranscriptLine.objects.create(meeting=meeting, user=user, text=text, room=room, at=now)
    return [ev("all", {"type": "caption", "user_id": user.id, "name": user.name, "text": text, "final": final,
                       "room": room, "at": iso(now)}, exclude_user=user.id)]


def _breakout_events(meeting):
    return [ev("all", {"type": "breakout.state", "breakouts": breakout_state(meeting)})]


def _breakout_start(meeting, frame):
    names = frame.get("rooms")
    if not isinstance(names, list) or not 2 <= len(names) <= MAX_ROOMS:
        raise ApiError(f"Create between 2 and {MAX_ROOMS} rooms.")
    rooms = []
    for i, n in enumerate(names, 1):
        name = (n if isinstance(n, str) else "").strip()[:30] or f"Room {i}"
        rooms.append({"id": f"r{i}", "name": name})
    members = {
        p.user_id: p
        for p in MeetingParticipant.objects.filter(meeting=meeting, admitted=True, banned=False)
    }
    assign = {}
    raw = frame.get("assign")
    if raw is None:  # auto: spread everyone who is online (except host and co-hosts) round-robin
        online = [p for p, _ in online_participants(meeting) if p.role not in HOST_LIKE]
        for i, p in enumerate(online):
            assign[str(p.user_id)] = rooms[i % len(rooms)]["id"]
    elif isinstance(raw, dict):
        for k, idx in raw.items():
            try:
                uid = int(k)
            except (TypeError, ValueError):
                raise ApiError("Invalid assignment.")
            if uid not in members:
                raise ApiError("Someone in the assignment is not in this meeting.")
            if idx is None:
                continue
            if not isinstance(idx, int) or isinstance(idx, bool) or not 0 <= idx < len(rooms):
                raise ApiError("Invalid room number.")
            assign[str(uid)] = rooms[idx]["id"]
    else:
        raise ApiError("assign must be an object.")
    meeting.breakouts = {"active": True, "rooms": rooms, "assign": assign}
    Meeting.objects.filter(pk=meeting.pk).update(breakouts=meeting.breakouts)
    return _breakout_events(meeting)


def _breakout_move(meeting, frame):
    b = breakout_state(meeting)
    if not b["active"]:
        raise ApiError("Breakout rooms are not open.")
    uid = _uid(frame)
    room = frame.get("room")
    ids = {r["id"] for r in b["rooms"]}
    if room != "main" and room not in ids:
        raise ApiError("Unknown room.")
    if not MeetingParticipant.objects.filter(meeting=meeting, user_id=uid, admitted=True, banned=False).exists():
        raise ApiError("User is not in this meeting.", 404)
    assign = b["assign"]
    if room == "main":
        assign.pop(str(uid), None)
    else:
        assign[str(uid)] = room
    meeting.breakouts = {"active": True, "rooms": b["rooms"], "assign": assign}
    Meeting.objects.filter(pk=meeting.pk).update(breakouts=meeting.breakouts)
    return _breakout_events(meeting)


def _whiteboard(meeting, user, frame):
    action = frame.get("action")
    if action not in ("add", "remove", "clear"):
        raise ApiError("Invalid whiteboard action.")
    out = {"type": "whiteboard.update", "action": action, "user_id": user.id}
    with transaction.atomic():
        m = Meeting.objects.select_for_update().get(pk=meeting.pk)
        strokes = list(m.whiteboard or [])
        if action == "add":
            stroke = frame.get("stroke")
            if not isinstance(stroke, dict):
                raise ApiError("stroke is required.")
            if len(strokes) >= MAX_STROKES:
                raise ApiError("Whiteboard is full.")
            stroke = dict(stroke)
            sid = stroke.get("id") or frame.get("id")
            if not isinstance(sid, str) or not sid:
                raise ApiError("stroke id is required.")
            stroke["id"], stroke["user_id"] = sid, user.id
            strokes.append(stroke)
            out.update(stroke=stroke, id=sid)
        elif action == "remove":
            sid = frame.get("id")
            if not isinstance(sid, str):
                raise ApiError("id is required.")
            strokes = [s for s in strokes if s.get("id") != sid]
            out["id"] = sid
        else:
            strokes = []
        m.whiteboard = strokes
        m.save(update_fields=["whiteboard"])
    return [ev("all", out)]


def _host_action(meeting, p, user, frame):
    kind = frame["type"]
    code = meeting.code
    if kind == "host.role":
        if p.role != "host":
            raise ApiError("Only the host can change roles.", 403)
    else:
        _require_host_like(p)

    if kind == "host.notes_lock":
        locked = bool(frame.get("locked"))
        Meeting.objects.filter(pk=meeting.pk).update(notes_locked=locked)
        return [ev("all", {"type": "notes.lock", "locked": locked, "by": p.user.name})]
    if kind == "host.stage":
        uid = frame.get("user_id")
        if not isinstance(uid, int) or isinstance(uid, bool) or uid not in online_user_ids(meeting):
            raise ApiError("Person not found.", 404)
        target = get_participant(meeting, User.objects.get(pk=uid))
        on = bool(frame.get("on"))
        if on and uid not in stage_ids(meeting) and len(stage_ids(meeting)) >= MAX_STAGE:
            raise ApiError(f"The stage is full ({MAX_STAGE}). Move someone to the audience first.", 400)
        if not on and target.is_host_like:
            raise ApiError("Hosts and co-hosts stay on stage.", 400)
        set_stage(meeting, uid, on)
        if not on:
            set_media(meeting.code, uid, audio=False, video=False, sharing=False)
        out = lower_hand(meeting, uid) if on else []  # a raised hand is answered by bringing the person on stage
        return out + [ev("all", {"type": "participant.updated", "participant": participant_payload(meeting, target)})]
    if kind == "host.lock":
        locked = bool(frame.get("locked"))
        Meeting.objects.filter(pk=meeting.pk).update(locked=locked)
        return [ev("all", {"type": "locked", "locked": locked})]
    if kind == "host.end":
        return end_meeting(meeting)
    if kind == "host.transcript":
        on = bool(frame.get("on"))
        Meeting.objects.filter(pk=meeting.pk).update(transcript_on=on)
        return [ev("all", {"type": "transcript.state", "on": on, "by": p.user.name})]
    if kind == "host.record":
        if p.role != "host":
            raise ApiError("Only the host can record.", 403)
        on = bool(frame.get("on"))
        set_recording(code, on, p.user.name)
        return [ev("all", {"type": "recording.state", "on": on, "by": p.user.name})]
    if kind == "host.breakout.start":
        return _breakout_start(meeting, frame)
    if kind == "host.breakout.move":
        return _breakout_move(meeting, frame)
    if kind == "host.breakout.end":
        Meeting.objects.filter(pk=meeting.pk).update(breakouts={})
        meeting.breakouts = {}
        return _breakout_events(meeting)

    target_id = _uid(frame)
    target = MeetingParticipant.objects.filter(meeting=meeting, user_id=target_id).select_related("user").first()
    if target is None:
        raise ApiError("User is not in this meeting.", 404)

    if kind == "host.admit":
        MeetingParticipant.objects.filter(pk=target.pk).update(admitted=True)
        return [ev("user", {"type": "admitted"}, uid=target_id, activate=True)]
    if kind == "host.deny":
        MeetingParticipant.objects.filter(pk=target.pk, admitted=False).delete()
        return [ev("user", {"type": "denied"}, uid=target_id, close=4403)]
    if target.role == "host" and target_id != user.id:
        raise ApiError("You cannot do that to the host.", 403)
    if kind in ("host.screen", "host.screen.request", "host.screen.stop"):
        out = []
        if kind == "host.screen":
            allow = bool(frame.get("allow"))
            if target.is_host_like and not allow:
                raise ApiError("Hosts and co-hosts can always share.", 400)
            set_screen_access(code, target_id, allow)
            if not allow and get_media(code, target_id)["sharing"]:
                kind = "host.screen.stop"
        elif kind == "host.screen.request":
            set_screen_access(code, target_id, True)
            out.append(ev("user", {"type": "screen.requested", "by": p.user.name}, uid=target_id))
        if kind == "host.screen.stop":
            set_media(code, target_id, sharing=False)
            out.append(ev("user", {"type": "screen.stop", "by": p.user.name}, uid=target_id))
        if _is_online(meeting, target_id):
            out.append(ev("all", {"type": "participant.updated", "participant": participant_payload(meeting, target)}))
        return out
    if kind == "host.mute":
        set_media(code, target_id, audio=False)
        out = [ev("user", {"type": "muted"}, uid=target_id)]
        if _is_online(meeting, target_id):
            out.append(ev("all", {"type": "participant.updated", "participant": participant_payload(meeting, target)}))
        return out
    if kind == "host.remove":
        if target.role in HOST_LIKE and p.role != "host":
            raise ApiError("Only the host can remove a co-host.", 403)
        if target_id == user.id:
            raise ApiError("You cannot remove yourself.")
        MeetingParticipant.objects.filter(pk=target.pk).update(banned=True)
        return [ev("user", {"type": "removed"}, uid=target_id, close=4403)]
    if kind == "host.role":
        role = frame.get("role")
        if role not in ("cohost", "participant") or target.role == "host":
            raise ApiError("Invalid role change.")
        MeetingParticipant.objects.filter(pk=target.pk).update(role=role)
        target.role = role
        if not _is_online(meeting, target_id):
            return []
        return [ev("all", {"type": "participant.updated", "participant": participant_payload(meeting, target)})]
    raise ApiError("Unknown frame type.")


def waiting_events(meeting, user):
    payload = {"type": "waiting", "user_id": user.id, "name": user.name}
    return [ev("user", payload, uid=h) for h in host_ids(meeting)]


def signal_target_ok(code, user, to_id):
    meeting = get_meeting(code)
    if to_id == user.id:
        return False
    # people only connect to others in their own room, so breakout rooms are truly separate audio/video
    if to_id not in online_user_ids(meeting) or room_of(meeting, user.id) != room_of(meeting, to_id):
        return False
    # two people in the audience never connect to each other: that keeps a big meeting light
    stage = stage_ids(meeting)
    return user.id in stage or to_id in stage


# ------------------------------------------------------------------ invites
MAX_INVITES = 50


def invite_people(user, code, ids):
    """Host or co-host invites people (their contacts, or people already in the meeting). Creates a notification each."""
    from accounts.models import Contact
    from notifications.models import Notification
    from notifications.services import notify

    meeting = get_meeting(code)
    p = MeetingParticipant.objects.filter(meeting=meeting, user=user).first()
    if meeting.host_id != user.id and not (p and p.is_host_like):
        raise ApiError("Only the host or a co-host can invite people.", 403)
    if meeting.status == Meeting.ENDED:
        raise ApiError("This meeting has ended.", 400)
    if not isinstance(ids, list) or not ids:
        raise ApiError("Choose at least one person to invite.")
    if len(ids) > MAX_INVITES:
        raise ApiError(f"You can invite at most {MAX_INVITES} people at a time.")
    if any(isinstance(i, bool) or not isinstance(i, int) for i in ids):
        raise ApiError("user_ids must be a list of numbers.")
    ids = set(ids) - {user.id}
    allowed = set(Contact.objects.filter(owner=user, contact_id__in=ids).values_list("contact_id", flat=True))
    allowed |= set(MeetingParticipant.objects.filter(meeting=meeting, user_id__in=ids).values_list("user_id", flat=True))
    invited = 0
    title = meeting.title or "a meeting"
    when = f" ({meeting.scheduled_at:%d %b %H:%M} UTC)" if meeting.scheduled_at else ""
    for u in User.objects.filter(pk__in=allowed, is_active=True):
        if notify(u, Notification.INVITE, f"{user.name} invited you to {title}", f"Meeting{when}", f"/meet/{meeting.code}",
                  f"invite:{meeting.code}:{user.id}", actor=user):
            invited += 1
    return {"invited": invited, "skipped": len(ids) - invited}
