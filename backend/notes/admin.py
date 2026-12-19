from django.contrib import admin

from .models import Note


@admin.register(Note)
class NoteAdmin(admin.ModelAdmin):
    list_display = ("id", "user", "pinned", "updated_at")
    exclude = ("ciphertext", "nonce")  # opaque by design: admins cannot read notes
