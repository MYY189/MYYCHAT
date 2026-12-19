from django.contrib import admin

from .models import Attachment, Bookmark, Conversation, ConversationMember, Folder, Message, Pin, Poll, Reaction, Reminder


class MemberInline(admin.TabularInline):
    model = ConversationMember
    extra = 0
    exclude = ("wrapped_keys",)


@admin.register(Conversation)
class ConversationAdmin(admin.ModelAdmin):
    list_display = ("id", "type", "name", "key_version", "updated_at")
    list_filter = ("type",)
    inlines = [MemberInline]


@admin.register(Message)
class MessageAdmin(admin.ModelAdmin):
    # ciphertext is deliberately not displayed
    list_display = ("id", "conversation", "sender", "type", "created_at", "deleted")
    exclude = ("ciphertext", "nonce")
    list_filter = ("type", "deleted")


@admin.register(Attachment)
class AttachmentAdmin(admin.ModelAdmin):
    list_display = ("id", "uploader", "size", "created_at")


# V2 metadata. Private text fields (bookmark/reminder notes) are never shown.
@admin.register(Reaction)
class ReactionAdmin(admin.ModelAdmin):
    list_display = ("id", "message", "user", "emoji", "created_at")


@admin.register(Pin)
class PinAdmin(admin.ModelAdmin):
    list_display = ("id", "message", "conversation", "pinned_by", "created_at")


@admin.register(Bookmark)
class BookmarkAdmin(admin.ModelAdmin):
    list_display = ("id", "user", "message", "created_at")
    exclude = ("note",)


@admin.register(Poll)
class PollAdmin(admin.ModelAdmin):
    list_display = ("id", "message", "option_count", "multiple", "closes_at", "closed_at")


@admin.register(Folder)
class FolderAdmin(admin.ModelAdmin):
    list_display = ("id", "user", "name", "order")


@admin.register(Reminder)
class ReminderAdmin(admin.ModelAdmin):
    list_display = ("id", "user", "message", "remind_at", "fired_at")
    exclude = ("note",)
