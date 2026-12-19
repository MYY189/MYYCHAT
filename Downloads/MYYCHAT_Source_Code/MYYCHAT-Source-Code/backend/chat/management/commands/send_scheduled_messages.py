from django.core.management.base import BaseCommand

from chat import groups, services


class Command(BaseCommand):
    help = "Deliver scheduled group/direct messages whose send_at has passed (run every minute)."

    def handle(self, *args, **opts):
        events = groups.deliver_due_scheduled()
        try:
            services.dispatch(events)
        except Exception as e:  # realtime push is best effort; the messages are stored either way
            self.stderr.write(f"Realtime push failed: {e}")
        self.stdout.write(f"Delivered {len({e[1]['message']['id'] for e in events if e[1]['type'] == 'message.new'})} scheduled message(s).")
