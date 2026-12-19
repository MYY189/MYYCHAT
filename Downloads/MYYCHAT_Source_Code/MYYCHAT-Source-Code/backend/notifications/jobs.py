"""Time based notifications ("tasks" = message reminders + meetings that start soon)."""
from datetime import timedelta

from django.utils import timezone

from meetings.models import Meeting, MeetingParticipant

from .models import Notification
from .services import notify

SOON_MINUTES = 15


def meetings_soon(user_id=None, collect=None):
    """Scheduled meetings that start within 15 minutes (or began in the last 5) notify the host, the people who joined
    and everyone who was invited. One notification per person and meeting. Returns how many were created."""
    now = timezone.now()
    qs = Meeting.objects.filter(status=Meeting.SCHEDULED, scheduled_at__gte=now - timedelta(minutes=5),
                                scheduled_at__lte=now + timedelta(minutes=SOON_MINUTES))
    made = 0
    for m in qs.select_related("host"):
        people = {m.host_id} | set(MeetingParticipant.objects.filter(meeting=m, admitted=True, banned=False).values_list("user_id", flat=True))
        people |= set(Notification.objects.filter(kind=Notification.INVITE, ref__startswith=f"invite:{m.code}:").values_list("user_id", flat=True))
        if user_id is not None:
            people &= {user_id}
        for uid in people:
            if notify(uid, Notification.TASK, "Meeting starts soon", m.title or "Scheduled meeting", f"/meet/{m.code}", f"meet-soon:{m.code}", collect=collect):
                made += 1
    return made


def fire_all_reminders():
    """Fire due message reminders for every user (the websocket loop only does it for connected users)."""
    from chat import features, services
    from chat.models import Reminder

    n = 0
    now = timezone.now()
    for uid in Reminder.objects.filter(fired_at__isnull=True, remind_at__lte=now).values_list("user_id", flat=True).distinct():
        extra = []
        events = features.fire_due_reminders(uid, extra)
        services.dispatch(events + extra)
        n += len(events)
    return n
