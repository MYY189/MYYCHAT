from django.conf import settings
from django.core.management.base import BaseCommand
from django.db.models import F
from django.utils import timezone
from datetime import timedelta

from meetings.models import AttendanceSession


class Command(BaseCommand):
    help = "Close attendance sessions whose heartbeat went stale, and those of ended meetings."

    def handle(self, *args, **opts):
        now = timezone.now()
        cutoff = now - timedelta(seconds=settings.HEARTBEAT_STALE_SECONDS)
        n = 0
        for s in AttendanceSession.objects.filter(left_at__isnull=True).select_related("participant__meeting"):
            m = s.participant.meeting
            if m.ended_at:
                s.left_at = max(s.joined_at, m.ended_at)
            elif s.last_heartbeat < cutoff:
                s.left_at = max(s.joined_at, s.last_heartbeat)
            else:
                continue
            s.save(update_fields=["left_at"])
            n += 1
        self.stdout.write(f"Closed {n} stale attendance session(s).")
