from django.core.management.base import BaseCommand

from notifications import calls, jobs, services


class Command(BaseCommand):
    help = ("Create time based notifications: due message reminders, meetings starting within 15 minutes, "
            "settle call rings nobody answered, and delete notifications older than 60 days. Safe to run often (every minute).")

    def handle(self, *args, **opts):
        reminders = jobs.fire_all_reminders()
        soon = jobs.meetings_soon()
        stale = len(calls.settle_stale())
        old = services.cleanup()
        self.stdout.write(f"Old notifications removed: {old}. Reminder events: {reminders}; meeting-soon notifications: {soon}; call events: {stale}.")
