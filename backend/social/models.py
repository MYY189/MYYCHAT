"""Social feed (a Threads-style platform inside MYYCHAT).

Accounts are public or private. A public account's posts are visible to every signed-in user and anyone can follow.
A private account's posts are visible only to approved followers (and the owner); following it creates a request.
Posts are broadcasts, not end-to-end encrypted (the UI says so)."""
import re

from django.conf import settings
from django.db import models
from django.utils import timezone

from postkit.codes import new_feed_code

POST_MAX = 500


class SocialProfile(models.Model):
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="social")
    handle = models.CharField(max_length=24, unique=True)
    is_private = models.BooleanField(default=False)
    banner = models.CharField(max_length=20, blank=True, default="", help_text="preset:0-11 or color:#rrggbb; empty = automatic")
    banner_media_id = models.PositiveIntegerField(null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now)

    def __str__(self):
        return f"@{self.handle}"


HANDLE_RE = re.compile(r"^[a-z0-9_]{3,24}$")


class Follow(models.Model):
    follower = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="social_following")
    following = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="social_followers")
    accepted = models.BooleanField(default=True, help_text="False while a private account has not approved yet")
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        unique_together = [("follower", "following")]
        indexes = [models.Index(fields=["following", "accepted"])]


class SocialPost(models.Model):
    author = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="social_posts")
    parent = models.ForeignKey("self", null=True, blank=True, on_delete=models.CASCADE, related_name="replies")
    text = models.CharField(max_length=POST_MAX, blank=True)
    media_ids = models.JSONField(default=list, blank=True)
    mentions = models.JSONField(default=list, blank=True)
    created_at = models.DateTimeField(default=timezone.now, db_index=True)
    code = models.CharField(max_length=12, unique=True, default=new_feed_code, editable=False)

    class Meta:
        ordering = ["-id"]


class SocialLike(models.Model):
    post = models.ForeignKey(SocialPost, on_delete=models.CASCADE, related_name="likes")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")

    class Meta:
        unique_together = [("post", "user")]
