"""Unified notifications and the 1:1 call history.

Everything here is metadata (who, what kind, when). Notification text is written by the server from names and titles
and never contains chat message text, because chats are end-to-end encrypted. Call logs hold no media and no
signalling payloads: only who called whom, audio or video, and when it was answered or ended."""
from django.conf import settings
from django.db import models
from django.utils import timezone


class Notification(models.Model):
    MENTION, REPLY, TASK, INVITE, MISSED_CALL = "mention", "reply", "task", "invite", "missed_call"
    KINDS = [(MENTION, "Mention"), (REPLY, "Reply"), (TASK, "Task"), (INVITE, "Invite"), (MISSED_CALL, "Missed call")]

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="unified_notifications")
    kind = models.CharField(max_length=12, choices=KINDS)
    title = models.CharField(max_length=160)
    body = models.CharField(max_length=240, blank=True, default="")
    link = models.CharField(max_length=200, blank=True, default="", help_text="In-app path, e.g. /feed/post/12")
    ref = models.CharField(max_length=100, blank=True, default="", help_text="Dedupe key per user and kind")
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(default=timezone.now, db_index=True)
    read_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at", "-id"]
        indexes = [models.Index(fields=["user", "read_at"]), models.Index(fields=["user", "kind", "-id"])]
        constraints = [
            models.UniqueConstraint(fields=["user", "kind", "ref"], condition=~models.Q(ref=""), name="uniq_notification_ref"),
        ]


class CallLog(models.Model):
    AUDIO, VIDEO = "audio", "video"
    RINGING, MISSED, DECLINED, ANSWERED, CANCELLED, BUSY = "ringing", "missed", "declined", "answered", "cancelled", "busy"
    STATUSES = [(RINGING, "Ringing"), (MISSED, "Missed"), (DECLINED, "Declined"), (ANSWERED, "Answered"), (CANCELLED, "Cancelled"), (BUSY, "Busy")]
    #: what the callee sees as a missed call
    MISSED_FOR_CALLEE = (MISSED, CANCELLED)

    call_id = models.CharField(max_length=64)
    caller = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="calls_made")
    callee = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="calls_received")
    kind = models.CharField(max_length=5, default=AUDIO)
    status = models.CharField(max_length=10, choices=STATUSES, default=RINGING)
    started_at = models.DateTimeField(default=timezone.now, db_index=True)
    answered_at = models.DateTimeField(null=True, blank=True)
    ended_at = models.DateTimeField(null=True, blank=True)
    caller_hidden = models.BooleanField(default=False)
    callee_hidden = models.BooleanField(default=False)

    class Meta:
        ordering = ["-started_at", "-id"]
        indexes = [models.Index(fields=["caller", "-id"]), models.Index(fields=["callee", "-id"]), models.Index(fields=["call_id"])]


class CallSeen(models.Model):
    """When the person last opened the Calls page: missed calls after this are the badge."""
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    seen_at = models.DateTimeField(default=timezone.now)
