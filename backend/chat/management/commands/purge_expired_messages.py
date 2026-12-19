from django.core.management.base import BaseCommand
from django.utils import timezone

from chat.models import Message


class Command(BaseCommand):
    help = "Hard-delete disappearing messages whose expires_at has passed (and their attachment files)."

    def handle(self, *args, **opts):
        n = 0
        qs = Message.objects.filter(expires_at__isnull=False, expires_at__lte=timezone.now()).select_related("attachment")
        while True:
            batch = list(qs[:500])
            if not batch:
                break
            for m in batch:
                att = m.attachment if m.attachment_id else None
                m.delete()
                if att is not None:
                    att.file.delete(save=False)
                    att.delete()
                n += 1
        self.stdout.write(f"Purged {n} expired message(s).")
