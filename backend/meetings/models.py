import secrets

from django.conf import settings
from django.db import models
from django.utils import timezone

CODE_ALPHABET = "abcdefghjkmnpqrstuvwxyz"  # lowercase, no ambiguous letters


def generate_code():
    def part(n):
        return "".join(secrets.choice(CODE_ALPHABET) for _ in range(n))

    return f"{part(3)}-{part(4)}-{part(3)}"


DEFAULT_SETTINGS = {
    "waiting_room": False,
    "allow_screen_share": "all",
    "allow_whiteboard_edit": "all",
    "attendance_threshold_pct": 75,
    "max_participants": 50,
}


class Meeting(models.Model):
    SCHEDULED, LIVE, ENDED = "scheduled", "live", "ended"
    STATUS_CHOICES = [(SCHEDULED, "Scheduled"), (LIVE, "Live"), (ENDED, "Ended")]

    code = models.CharField(max_length=16, unique=True, default=generate_code)
    title = models.CharField(max_length=200, blank=True)
    host = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="hosted_meetings")
    status = models.CharField(max_length=10, choices=STATUS_CHOICES, default=SCHEDULED, db_index=True)
    scheduled_at = models.DateTimeField(null=True, blank=True)
    started_at = models.DateTimeField(null=True, blank=True)
    ended_at = models.DateTimeField(null=True, blank=True)
    settings = models.JSONField(default=dict, blank=True)
    locked = models.BooleanField(default=False)
    whiteboard = models.JSONField(default=list, blank=True)
    # Shared meeting notes: [{"id": 1, "user_id": 3, "name": "Ana", "text": "...", "at": iso, "edited": false}]
    notes = models.JSONField(default=list, blank=True)
    notes_locked = models.BooleanField(default=False)
    # Breakout rooms: {} when off, else {"active": true, "rooms": [{"id": "r1", "name": "Room 1"}], "assign": {"<user id>": "r1"}}
    breakouts = models.JSONField(default=dict, blank=True)
    # Transcript (opt-in per meeting, announced to everyone) and the AI summary made from it
    transcript_on = models.BooleanField(default=False)
    summary = models.TextField(blank=True, default="")
    summary_at = models.DateTimeField(null=True, blank=True)
    summary_provider = models.CharField(max_length=20, blank=True, default="")
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["-created_at", "-id"]

    def __str__(self):
        return f"{self.code} ({self.title})"

    def get_settings(self):
        s = dict(DEFAULT_SETTINGS)
        if isinstance(self.settings, dict):
            s.update({k: v for k, v in self.settings.items() if k in DEFAULT_SETTINGS})
        return s


class MeetingParticipant(models.Model):
    HOST, COHOST, PARTICIPANT = "host", "cohost", "participant"
    ROLE_CHOICES = [(HOST, "Host"), (COHOST, "Co-host"), (PARTICIPANT, "Participant")]

    meeting = models.ForeignKey(Meeting, on_delete=models.CASCADE, related_name="participants")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="meeting_participations")
    role = models.CharField(max_length=12, choices=ROLE_CHOICES, default=PARTICIPANT)
    admitted = models.BooleanField(default=True)
    banned = models.BooleanField(default=False)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["meeting", "user"], name="uniq_meeting_participant")]

    @property
    def is_host_like(self):
        return self.role in (self.HOST, self.COHOST)


class AttendanceSession(models.Model):
    participant = models.ForeignKey(MeetingParticipant, on_delete=models.CASCADE, related_name="sessions")
    joined_at = models.DateTimeField(default=timezone.now)
    last_heartbeat = models.DateTimeField(default=timezone.now)
    left_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["joined_at", "id"]
        indexes = [models.Index(fields=["left_at", "last_heartbeat"])]


class HandRaise(models.Model):
    meeting = models.ForeignKey(Meeting, on_delete=models.CASCADE, related_name="hand_raises")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="hand_raises")
    raised_at = models.DateTimeField(default=timezone.now)
    lowered_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["raised_at", "id"]


class TranscriptLine(models.Model):
    """One finished sentence of speech, transcribed in the speaker's own browser. Stored only while the host has the
    transcript switched on (everyone in the meeting is told). Meeting content is protected by TLS, not end-to-end encryption."""

    meeting = models.ForeignKey(Meeting, on_delete=models.CASCADE, related_name="transcript_lines")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="transcript_lines")
    text = models.CharField(max_length=600)
    room = models.CharField(max_length=8, default="main")
    at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["at", "id"]
        indexes = [models.Index(fields=["meeting", "at"])]
