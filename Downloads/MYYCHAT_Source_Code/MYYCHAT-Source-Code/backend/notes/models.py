from django.conf import settings
from django.db import models


class Note(models.Model):
    """A private note. The title and body live inside `ciphertext`, encrypted in the browser with a key
    derived from the user's own secret key, so the server only ever sees opaque bytes plus `pinned` and timestamps."""

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="notes")
    ciphertext = models.TextField()
    nonce = models.CharField(max_length=64)
    pinned = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-pinned", "-updated_at", "-id"]
        indexes = [models.Index(fields=["user", "-updated_at"])]

    def __str__(self):
        return f"Note({self.pk}, user={self.user_id})"
