"""Run every minute (cron / PythonAnywhere scheduled task):  python manage.py space_jobs
Publishes scheduled posts, sends event reminders and deletes posts past a space's retention period."""
from django.core.management.base import BaseCommand

from spaces import pro


class Command(BaseCommand):
    help = "Publish due scheduled posts, send event reminders, purge expired posts."

    def handle(self, *a, **o):
        self.stdout.write(f"published={pro.publish_due()} reminders={pro.send_event_reminders()} purged={pro.purge_old()}")
