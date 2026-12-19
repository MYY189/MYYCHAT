"""Pure attendance maths (no DB, no clock): everything is passed in so it is trivially testable."""
from datetime import timedelta


def effective_end(joined_at, left_at, last_heartbeat, now, meeting_ended_at=None, stale_seconds=90):
    """Where a session really stopped.
    - left_at set -> left_at
    - meeting ended -> ended_at (never earlier than joined_at)
    - heartbeat stale (> stale_seconds old) -> last_heartbeat
    - otherwise it is still running -> now
    """
    if left_at is not None:
        return left_at
    if meeting_ended_at is not None:
        return max(joined_at, meeting_ended_at)
    hb = last_heartbeat or joined_at
    if now - hb > timedelta(seconds=stale_seconds):
        return max(joined_at, hb)
    return max(joined_at, now)


def merge_intervals(intervals):
    out = []
    for s, e in sorted(i for i in intervals if i[1] > i[0]):
        if out and s <= out[-1][1]:
            if e > out[-1][1]:
                out[-1] = (out[-1][0], e)
        else:
            out.append((s, e))
    return out


def total_seconds(sessions, window_start, window_end, now, meeting_ended_at=None, stale_seconds=90):
    """sessions: iterable of (joined_at, left_at, last_heartbeat). Returns seconds present inside
    [window_start, window_end]; overlapping sessions (several tabs) are counted once."""
    if window_start is None or window_end is None or window_end <= window_start:
        return 0.0
    clipped = []
    for joined, left, hb in sessions:
        end = effective_end(joined, left, hb, now, meeting_ended_at, stale_seconds)
        s, e = max(joined, window_start), min(end, window_end)
        if e > s:
            clipped.append((s, e))
    return sum((e - s).total_seconds() for s, e in merge_intervals(clipped))


def percentage(total, duration):
    if not duration or duration <= 0:
        return 0.0
    return round(min(100.0, max(0.0, total / duration * 100.0)), 2)


def status_for(pct, threshold):
    if pct >= threshold:
        return "present"
    if pct > 0:
        return "partial"
    return "absent"


def user_attendance(sessions, started_at, ended_at, now, threshold, stale_seconds=90):
    """Summary for one user. Returns dict(total_seconds, percentage, status, first_join, last_leave, sessions)."""
    window_end = ended_at or now
    duration = (window_end - started_at).total_seconds() if started_at else 0
    sessions = list(sessions)
    total = total_seconds(sessions, started_at, window_end, now, ended_at, stale_seconds)
    pct = percentage(total, duration)
    first = min((s[0] for s in sessions), default=None)
    ends = [effective_end(j, l, h, now, ended_at, stale_seconds) for j, l, h in sessions]
    still_open = any(
        l is None and ended_at is None and now - (h or j) <= timedelta(seconds=stale_seconds) for j, l, h in sessions
    )
    return {
        "total_seconds": int(round(total)),
        "percentage": pct,
        "status": status_for(pct, threshold),
        "first_join": first,
        "last_leave": None if (still_open or not ends) else max(ends),
        "sessions": len(sessions),
    }
