"""Communities and channels.

Privacy rule for both: the member / follower list is visible only to admins. Everyone else sees a count.
A space can have several admins (owner + admins). Posts are not end-to-end encrypted (they are broadcasts, like
WhatsApp Channels), the UI says so."""
import secrets

from django.conf import settings
from django.db import models
from django.utils import timezone

from postkit.codes import new_space_code


def new_invite_code():
    return secrets.token_urlsafe(9)


class Space(models.Model):
    COMMUNITY, CHANNEL = "community", "channel"
    KIND_CHOICES = [(COMMUNITY, "Community"), (CHANNEL, "Channel")]

    kind = models.CharField(max_length=10, choices=KIND_CHOICES)
    name = models.CharField(max_length=80)
    description = models.CharField(max_length=500, blank=True)
    is_public = models.BooleanField(default=False, help_text="Channels only: can be found by name")
    comments_on = models.BooleanField(default=False, help_text="Communities only: members may comment on posts")
    invite_code = models.CharField(max_length=24, unique=True, default=new_invite_code)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, related_name="+")
    created_at = models.DateTimeField(default=timezone.now)
    # ---- V2 ----
    category = models.CharField(max_length=20, blank=True, default="")
    verified = models.BooleanField(default=False, help_text="Official badge. Set only in the Django admin.")
    join_mode = models.CharField(max_length=10, default="open", choices=[("open", "Open"), ("approval", "Admins approve each request")])
    join_question = models.CharField(max_length=200, blank=True, default="")
    welcome = models.CharField(max_length=1000, blank=True, default="")
    rules = models.CharField(max_length=2000, blank=True, default="")
    slow_mode_seconds = models.PositiveIntegerField(default=0)
    banned_words = models.JSONField(default=list, blank=True)
    archived = models.BooleanField(default=False)
    retention_days = models.PositiveIntegerField(default=0, help_text="0 = keep posts forever")
    avatar = models.FileField(upload_to="space_avatars/", blank=True)
    banner = models.FileField(upload_to="space_banners/", blank=True)

    def __str__(self):
        return f"{self.kind}:{self.name}"


class SpaceMember(models.Model):
    OWNER, ADMIN, MODERATOR, EDITOR, MEMBER = "owner", "admin", "moderator", "editor", "member"
    ROLE_CHOICES = [(OWNER, "Owner"), (ADMIN, "Admin"), (MODERATOR, "Moderator"), (EDITOR, "Editor"), (MEMBER, "Member")]

    space = models.ForeignKey(Space, on_delete=models.CASCADE, related_name="members")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="space_memberships")
    role = models.CharField(max_length=10, choices=ROLE_CHOICES, default=MEMBER)
    joined_at = models.DateTimeField(default=timezone.now)
    last_read_post_id = models.PositiveIntegerField(default=0)
    notify = models.CharField(max_length=10, default="all", choices=[("all", "All posts"), ("mentions", "Mentions and replies"), ("none", "Muted")])
    muted_until = models.DateTimeField(null=True, blank=True)
    rules_accepted_at = models.DateTimeField(null=True, blank=True)
    last_active_at = models.DateTimeField(null=True, blank=True)
    last_posted_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["space", "user"], name="uniq_space_member")]

    @property
    def is_admin(self):
        return self.role in (self.OWNER, self.ADMIN)

    @property
    def can_write(self):
        """Publish announcements, schedule, create events."""
        return self.role in (self.OWNER, self.ADMIN, self.EDITOR)

    @property
    def can_moderate(self):
        return self.role in (self.OWNER, self.ADMIN, self.MODERATOR)

    @property
    def is_muted(self):
        return bool(self.muted_until and self.muted_until > timezone.now())


class PublishedManager(models.Manager):
    """Default manager: only live posts. Scheduled posts and drafts are reached through SpacePost.everything."""

    def get_queryset(self):
        return super().get_queryset().filter(status="published")


class SpaceTopic(models.Model):
    space = models.ForeignKey(Space, on_delete=models.CASCADE, related_name="topics")
    name = models.CharField(max_length=40)
    announce_only = models.BooleanField(default=False, help_text="Only editors and admins can post here")
    members_can_post = models.BooleanField(default=False, help_text="Communities: members may post, not just editors")
    order = models.IntegerField(default=0)

    class Meta:
        ordering = ["order", "id"]
        constraints = [models.UniqueConstraint(fields=["space", "name"], name="uniq_space_topic")]


class SpacePost(models.Model):
    PUBLISHED, SCHEDULED, DRAFT = "published", "scheduled", "draft"
    space = models.ForeignKey(Space, on_delete=models.CASCADE, related_name="posts")
    author = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, related_name="+")
    text = models.TextField(max_length=4000, blank=True)
    created_at = models.DateTimeField(default=timezone.now)
    edited_at = models.DateTimeField(null=True, blank=True)
    pinned = models.BooleanField(default=False)
    media_ids = models.JSONField(default=list, blank=True)
    mentions = models.JSONField(default=list, blank=True)
    topic = models.ForeignKey(SpaceTopic, null=True, blank=True, on_delete=models.SET_NULL, related_name="posts")
    status = models.CharField(max_length=10, default="published", db_index=True)
    publish_at = models.DateTimeField(null=True, blank=True)
    code = models.CharField(max_length=12, unique=True, default=new_space_code, editable=False)

    objects = PublishedManager()
    everything = models.Manager()

    class Meta:
        ordering = ["id"]
        base_manager_name = "everything"


class SpaceReaction(models.Model):
    post = models.ForeignKey(SpacePost, on_delete=models.CASCADE, related_name="reactions")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    emoji = models.CharField(max_length=8)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["post", "user"], name="uniq_space_reaction")]


class SpaceComment(models.Model):
    post = models.ForeignKey(SpacePost, on_delete=models.CASCADE, related_name="comments")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    text = models.CharField(max_length=1000, blank=True)
    media_ids = models.JSONField(default=list, blank=True)
    mentions = models.JSONField(default=list, blank=True)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["id"]


class SpaceEvent(models.Model):
    post = models.OneToOneField(SpacePost, on_delete=models.CASCADE, related_name="event")
    title = models.CharField(max_length=120)
    starts_at = models.DateTimeField()
    ends_at = models.DateTimeField(null=True, blank=True)
    place = models.CharField(max_length=200, blank=True, default="")
    link = models.CharField(max_length=300, blank=True, default="")
    reminder_sent = models.BooleanField(default=False)


class SpaceRSVP(models.Model):
    event = models.ForeignKey(SpaceEvent, on_delete=models.CASCADE, related_name="rsvps")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    status = models.CharField(max_length=8)  # going | maybe | no

    class Meta:
        constraints = [models.UniqueConstraint(fields=["event", "user"], name="uniq_space_rsvp")]


class JoinRequest(models.Model):
    space = models.ForeignKey(Space, on_delete=models.CASCADE, related_name="join_requests")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    answer = models.CharField(max_length=500, blank=True, default="")
    status = models.CharField(max_length=8, default="pending")  # pending | approved | denied
    created_at = models.DateTimeField(default=timezone.now)
    decided_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    decided_at = models.DateTimeField(null=True, blank=True)


class SpaceBan(models.Model):
    space = models.ForeignKey(Space, on_delete=models.CASCADE, related_name="bans")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    reason = models.CharField(max_length=200, blank=True, default="")
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["space", "user"], name="uniq_space_ban")]


class SpaceReport(models.Model):
    space = models.ForeignKey(Space, on_delete=models.CASCADE, related_name="reports")
    post = models.ForeignKey(SpacePost, null=True, blank=True, on_delete=models.CASCADE, related_name="reports")
    comment = models.ForeignKey(SpaceComment, null=True, blank=True, on_delete=models.CASCADE, related_name="reports")
    reporter = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    reason = models.CharField(max_length=300, blank=True, default="")
    status = models.CharField(max_length=10, default="open")  # open | resolved
    created_at = models.DateTimeField(default=timezone.now)
    resolved_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")


class ModLog(models.Model):
    space = models.ForeignKey(Space, on_delete=models.CASCADE, related_name="modlog")
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    action = models.CharField(max_length=40)
    target = models.CharField(max_length=120, blank=True, default="")
    detail = models.CharField(max_length=300, blank=True, default="")
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["-id"]


class SavedPost(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    post = models.ForeignKey(SpacePost, on_delete=models.CASCADE, related_name="saves")
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["user", "post"], name="uniq_saved_space_post")]


class PostView(models.Model):
    post = models.ForeignKey(SpacePost, on_delete=models.CASCADE, related_name="views")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["post", "user"], name="uniq_space_post_view")]


class Notification(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="space_notifications")
    space = models.ForeignKey(Space, null=True, on_delete=models.CASCADE, related_name="+")
    kind = models.CharField(max_length=20)  # post | mention | comment | join_request | approved | report | event | event_reminder
    text = models.CharField(max_length=200)
    post_id = models.PositiveIntegerField(null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now, db_index=True)
    read_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-id"]
