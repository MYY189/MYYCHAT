from django.conf import settings
from django.db import models
from django.utils import timezone


class Conversation(models.Model):
    DIRECT, GROUP = "direct", "group"
    TYPE_CHOICES = [(DIRECT, "Direct"), (GROUP, "Group")]

    type = models.CharField(max_length=10, choices=TYPE_CHOICES)
    name = models.CharField(max_length=100, blank=True, null=True)
    key_version = models.PositiveIntegerField(default=1)
    # "<low_id>:<high_id>" for direct chats; unique => race-free get-or-create
    direct_key = models.CharField(max_length=40, unique=True, null=True, blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    announce_only = models.BooleanField(default=False)
    # Groups upgrade: plain-text group metadata (NOT end-to-end encrypted, set by admins)
    description = models.CharField(max_length=500, blank=True, default="")
    rules = models.TextField(max_length=2000, blank=True, default="")
    welcome_message = models.CharField(max_length=500, blank=True, default="")
    invite_code = models.CharField(max_length=32, unique=True, null=True, blank=True)
    join_mode = models.CharField(max_length=10, default="approval")  # "open" | "approval"
    avatar = models.FileField(upload_to="group_avatars/", blank=True)
    banner = models.FileField(upload_to="group_banners/", blank=True)
    slow_mode_seconds = models.PositiveIntegerField(default=0)
    disappear_ttl = models.PositiveIntegerField(default=0)  # seconds; 0 = off
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        ordering = ["-updated_at", "-id"]

    def __str__(self):
        return self.name or f"{self.type} #{self.pk}"


class ConversationMember(models.Model):
    ADMIN, MODERATOR, MEMBER = "admin", "moderator", "member"
    ROLE_CHOICES = [(ADMIN, "Admin"), (MODERATOR, "Moderator"), (MEMBER, "Member")]

    conversation = models.ForeignKey(Conversation, on_delete=models.CASCADE, related_name="members")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="conversation_memberships")
    role = models.CharField(max_length=10, choices=ROLE_CHOICES, default=MEMBER)
    # {"<key_version>": {"nonce", "ciphertext", "sender_public_key"}} (opaque to the server)
    wrapped_keys = models.JSONField(default=dict, blank=True)
    last_read_message_id = models.BigIntegerField(null=True, blank=True)
    last_delivered_message_id = models.BigIntegerField(null=True, blank=True)
    muted = models.BooleanField(default=False)
    muted_until = models.DateTimeField(null=True, blank=True)  # moderation mute (cannot send until)
    pinned = models.BooleanField(default=False)
    archived = models.BooleanField(default=False)
    cleared_at = models.DateTimeField(null=True, blank=True)  # "Clear chat": hide history up to here (for this member only)
    joined_at = models.DateTimeField(default=timezone.now)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["conversation", "user"], name="uniq_conversation_member")]


def attachment_path(instance, filename):
    return f"attachments/{instance.uploader_id}/{filename}"


class Attachment(models.Model):
    uploader = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="attachments")
    file = models.FileField(upload_to=attachment_path)
    size = models.PositiveBigIntegerField(default=0)
    created_at = models.DateTimeField(default=timezone.now)

    mime = "application/octet-stream"  # always opaque; real mime lives inside the message ciphertext


class Message(models.Model):
    TYPES = ["text", "image", "file", "audio", "call", "system", "poll", "announcement"]

    conversation = models.ForeignKey(Conversation, on_delete=models.CASCADE, related_name="messages")
    sender = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="sent_messages")
    type = models.CharField(max_length=10, default="text")
    ciphertext = models.TextField(blank=True)
    nonce = models.CharField(max_length=128, blank=True)
    key_version = models.PositiveIntegerField(default=1)
    attachment = models.ForeignKey(Attachment, null=True, blank=True, on_delete=models.SET_NULL, related_name="messages")
    reply_to = models.ForeignKey("self", null=True, blank=True, on_delete=models.SET_NULL, related_name="replies")
    # V2.3: id of the thread ROOT this message replies in (null for normal messages and roots)
    thread = models.ForeignKey("self", null=True, blank=True, on_delete=models.SET_NULL, related_name="thread_replies")
    client_id = models.CharField(max_length=64, null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now)
    edited_at = models.DateTimeField(null=True, blank=True)
    deleted = models.BooleanField(default=False)
    expires_at = models.DateTimeField(null=True, blank=True, db_index=True)  # disappearing messages

    class Meta:
        ordering = ["id"]
        indexes = [models.Index(fields=["conversation", "id"])]
        constraints = [
            models.UniqueConstraint(
                fields=["conversation", "sender", "client_id"],
                condition=models.Q(client_id__isnull=False),
                name="uniq_message_client_id",
            )
        ]


# ------------------------------------------------------------------ V2 features
# Metadata only: the server never sees message text. Poll question/options live in the ciphertext.
class Reaction(models.Model):
    message = models.ForeignKey(Message, on_delete=models.CASCADE, related_name="reactions")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    emoji = models.CharField(max_length=64)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["message", "user"], name="uniq_reaction_per_user")]


class Pin(models.Model):
    message = models.OneToOneField(Message, on_delete=models.CASCADE, related_name="pin")
    conversation = models.ForeignKey(Conversation, on_delete=models.CASCADE, related_name="pins")
    pinned_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    created_at = models.DateTimeField(default=timezone.now)


class Bookmark(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="bookmarks")
    message = models.ForeignKey(Message, on_delete=models.CASCADE, related_name="bookmarks")
    note = models.CharField(max_length=200, blank=True, default="")
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["user", "message"], name="uniq_bookmark")]


class Poll(models.Model):
    message = models.OneToOneField(Message, on_delete=models.CASCADE, related_name="poll")
    option_count = models.PositiveSmallIntegerField()
    multiple = models.BooleanField(default=False)
    closes_at = models.DateTimeField(null=True, blank=True)
    closed_at = models.DateTimeField(null=True, blank=True)


class PollVote(models.Model):
    poll = models.ForeignKey(Poll, on_delete=models.CASCADE, related_name="votes")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    option = models.PositiveSmallIntegerField()
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["poll", "user", "option"], name="uniq_poll_vote")]


class Folder(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="chat_folders")
    name = models.CharField(max_length=30)
    order = models.IntegerField(default=0)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["order", "id"]


class FolderItem(models.Model):
    folder = models.ForeignKey(Folder, on_delete=models.CASCADE, related_name="items")
    conversation = models.ForeignKey(Conversation, on_delete=models.CASCADE, related_name="+")

    class Meta:
        constraints = [models.UniqueConstraint(fields=["folder", "conversation"], name="uniq_folder_item")]


class Reminder(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="reminders")
    message = models.ForeignKey(Message, on_delete=models.CASCADE, related_name="reminders")
    conversation = models.ForeignKey(Conversation, on_delete=models.CASCADE, related_name="+")
    remind_at = models.DateTimeField(db_index=True)
    note = models.CharField(max_length=140, blank=True, default="")
    fired_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["remind_at", "id"]
        indexes = [models.Index(fields=["user", "fired_at", "remind_at"])]


# ------------------------------------------------------------- Groups upgrade
class GroupJoinRequest(models.Model):
    """A request to join a group through its invite link. An admin/moderator approves it from the UI,
    because only a member's client can wrap the group key for the newcomer (end-to-end encryption)."""

    PENDING, APPROVED, DENIED = "pending", "approved", "denied"

    conversation = models.ForeignKey(Conversation, on_delete=models.CASCADE, related_name="join_requests")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    status = models.CharField(max_length=10, default=PENDING)
    created_at = models.DateTimeField(default=timezone.now)
    decided_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    decided_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["created_at", "id"]
        constraints = [models.UniqueConstraint(fields=["conversation", "user"], name="uniq_join_request")]


class ScheduledMessage(models.Model):
    """An already-encrypted message held by the server until send_at (ciphertext only)."""

    conversation = models.ForeignKey(Conversation, on_delete=models.CASCADE, related_name="scheduled")
    sender = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="scheduled_messages")
    ciphertext = models.TextField()
    nonce = models.CharField(max_length=128)
    key_version = models.PositiveIntegerField(default=1)
    send_at = models.DateTimeField(db_index=True)
    created_at = models.DateTimeField(default=timezone.now)
    delivered_at = models.DateTimeField(null=True, blank=True)
    cancelled_at = models.DateTimeField(null=True, blank=True)
    error = models.CharField(max_length=200, blank=True, default="")

    class Meta:
        ordering = ["send_at", "id"]


class GroupAuditLog(models.Model):
    conversation = models.ForeignKey(Conversation, on_delete=models.CASCADE, related_name="audit")
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    action = models.CharField(max_length=40)
    target = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    detail = models.CharField(max_length=300, blank=True, default="")
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["-id"]


class MessageReport(models.Model):
    """Ids and a reason only. The server never receives the reported text."""

    conversation = models.ForeignKey(Conversation, on_delete=models.CASCADE, related_name="reports")
    message = models.ForeignKey(Message, on_delete=models.CASCADE, related_name="reports")
    reporter = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    reason = models.CharField(max_length=200)
    created_at = models.DateTimeField(default=timezone.now)
    resolved_at = models.DateTimeField(null=True, blank=True)
    resolved_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")

    class Meta:
        ordering = ["-id"]
        constraints = [models.UniqueConstraint(fields=["message", "reporter"], name="uniq_report_per_user")]
