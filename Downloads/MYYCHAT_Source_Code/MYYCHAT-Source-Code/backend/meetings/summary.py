"""AI meeting summaries built from the saved transcript, using the same providers as the personal assistant."""
from django.utils import timezone

from accounts.serializers import ApiError
from assistant import providers
from assistant import services as ai

from . import services as svc
from .models import Meeting

MAX_TRANSCRIPT_CHARS = 60_000

SYSTEM = (
    "You write clear, honest meeting summaries for a team messaging app. Use ONLY what is in the transcript; never invent "
    "names, numbers, decisions or action items. The transcript was produced by browser speech recognition, so some words "
    "may be wrong: do not quote odd words as facts. Write in the language the meeting was mostly held in.\n\n"
    "Reply in Markdown with exactly these sections:\n"
    "## Summary\n2 to 4 sentences.\n"
    "## Key points\nShort bullet list of the main topics discussed.\n"
    "## Decisions\nBullet list, or 'None recorded.'\n"
    "## Action items\nBullet list as '**Owner**: task (due date if said)', or 'None recorded.'\n"
    "## Open questions\nBullet list, or 'None.'"
)


def _stamp(line, start):
    secs = max(0, int((line.at - start).total_seconds()))
    return f"{secs // 3600:d}:{secs % 3600 // 60:02d}:{secs % 60:02d}" if secs >= 3600 else f"{secs // 60:d}:{secs % 60:02d}"


def transcript_text(meeting):
    """-> (text, n_lines, truncated). Lines look like '[3:05] Alice: we should ship on Friday'."""
    start = meeting.started_at or meeting.created_at
    rooms = {r["id"]: r["name"] for r in svc.breakout_state(meeting)["rooms"]}
    lines = []
    for ln in meeting.transcript_lines.select_related("user").order_by("at", "id"):
        room = f" ({rooms.get(ln.room, 'breakout room')})" if ln.room != "main" else ""
        lines.append(f"[{_stamp(ln, start)}] {ln.user.name}{room}: {ln.text}")
    text = "\n".join(lines)
    truncated = len(text) > MAX_TRANSCRIPT_CHARS
    if truncated:
        text = text[-MAX_TRANSCRIPT_CHARS:]
        text = text[text.find("\n") + 1:]  # do not start mid-line
    return text, len(lines), truncated


def pick_provider(user, wanted=None):
    avail = [p.id for p in providers.PROVIDERS.values() if p.available]
    if wanted:
        if wanted not in providers.PROVIDERS:
            raise ApiError("Unknown AI provider.")
        if wanted not in avail:
            raise ApiError(f"{providers.PROVIDERS[wanted].label} is not configured on this server.")
        return wanted
    pref = ai.get_profile(user).default_provider
    for cand in (pref, *avail):
        if cand and cand in avail:
            return cand
    raise ApiError("No AI provider is configured on this server yet.", 503)


def generate(meeting, user, wanted=None):
    text, n, truncated = transcript_text(meeting)
    if n == 0:
        raise ApiError("No transcript was saved for this meeting. Turn on Transcript in the meeting to record one.")
    provider_id = pick_provider(user, wanted)
    q = ai.quota(user)
    if q["used"] >= q["limit"]:
        raise ApiError("You have reached today's AI message limit.", 429, quota=q)
    report = svc.attendance_report(meeting, user)
    who = ", ".join(f"{r['user']['name']} ({round(r['percentage'])}%)" for r in report["rows"]) or "unknown"
    mins = round(report["duration_seconds"] / 60)
    head = (
        f"Meeting title: {meeting.title or 'Untitled meeting'}\nDuration: about {mins} minutes\nAttendees (attendance): {who}\n"
        + ("Note: the transcript is long, so the beginning was cut off.\n" if truncated else "")
        + "\nTranscript:\n"
    )
    try:
        reply = providers.complete(provider_id, SYSTEM, [{"role": "user", "content": head + text}])
    except providers.ProviderError as exc:
        raise ApiError(str(exc), exc.status)
    now = timezone.now()
    Meeting.objects.filter(pk=meeting.pk).update(summary=reply, summary_at=now, summary_provider=provider_id)
    ai.record_usage(user)
    return {"summary": reply, "generated_at": now, "provider": provider_id, "lines": n, "truncated": truncated}
