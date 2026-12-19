from django.conf import settings
from django.db import models


class AssistantProfile(models.Model):
    """Per-user personalisation for the AI assistant. Plain text on the server by design:
    the assistant is NOT end-to-end encrypted (the provider must read the prompts)."""

    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="assistant_profile")
    memory = models.TextField(blank=True, default="", help_text="Facts the user wants the assistant to remember")
    memory_enabled = models.BooleanField(default=True)
    instructions = models.TextField(blank=True, default="", help_text="How the user wants the assistant to answer")
    default_provider = models.CharField(max_length=20, blank=True, default="")
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"AssistantProfile({self.user_id})"


class AssistantThread(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="assistant_threads")
    title = models.CharField(max_length=120, default="New chat")
    provider = models.CharField(max_length=20, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-updated_at", "-id"]


class AssistantMessage(models.Model):
    ROLES = [("user", "user"), ("assistant", "assistant")]
    thread = models.ForeignKey(AssistantThread, on_delete=models.CASCADE, related_name="messages")
    role = models.CharField(max_length=10, choices=ROLES)
    content = models.TextField()
    provider = models.CharField(max_length=20, blank=True, default="")
    model = models.CharField(max_length=80, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]


class AssistantUsage(models.Model):
    """Assistant replies generated per user per UTC day (quota accounting)."""

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="assistant_usage")
    day = models.DateField()
    count = models.PositiveIntegerField(default=0)

    class Meta:
        unique_together = [("user", "day")]
