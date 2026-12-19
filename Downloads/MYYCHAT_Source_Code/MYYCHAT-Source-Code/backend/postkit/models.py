"""Shared building blocks for posts in communities, channels and the social feed: media files, polls and @mentions.

These posts are broadcasts, not end-to-end encrypted. (Chats keep their own encrypted attachments and polls.)"""
import uuid

from django.conf import settings
from django.db import models
from django.utils import timezone


def media_path(instance, filename):
    return f"posts/{instance.uploader_id}/{filename}"


class Media(models.Model):
    IMAGE, VIDEO, AUDIO, FILE = "image", "video", "audio", "file"
    uploader = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="post_media")
    file = models.FileField(upload_to=media_path)
    kind = models.CharField(max_length=6)
    mime = models.CharField(max_length=100)
    name = models.CharField(max_length=120)
    size = models.PositiveBigIntegerField(default=0)
    attached = models.BooleanField(default=False, help_text="False until a post uses it")
    created_at = models.DateTimeField(default=timezone.now)


class Poll(models.Model):
    """One poll on one post. `kind` + `ref_id` name the post (space post, space comment is not used, social post)."""
    kind = models.CharField(max_length=10)
    ref_id = models.PositiveIntegerField()
    question = models.CharField(max_length=200)
    options = models.JSONField(default=list)
    multiple = models.BooleanField(default=False)
    closes_at = models.DateTimeField(null=True, blank=True)
    correct = models.PositiveSmallIntegerField(null=True, blank=True, help_text="Quiz: index of the right option")

    class Meta:
        constraints = [models.UniqueConstraint(fields=["kind", "ref_id"], name="uniq_poll_per_post")]


class PollVote(models.Model):
    poll = models.ForeignKey(Poll, on_delete=models.CASCADE, related_name="votes")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    option = models.PositiveSmallIntegerField()

    class Meta:
        constraints = [models.UniqueConstraint(fields=["poll", "user", "option"], name="uniq_postkit_vote")]


class Mention(models.Model):
    """Who was tagged in a feed post (powers the Mentions tab). Spaces keep mentions in the post itself."""
    kind = models.CharField(max_length=10)
    ref_id = models.PositiveIntegerField()
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")

    class Meta:
        indexes = [models.Index(fields=["kind", "user", "ref_id"])]
