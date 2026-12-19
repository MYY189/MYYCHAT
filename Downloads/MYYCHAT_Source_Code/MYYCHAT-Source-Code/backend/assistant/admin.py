from django.contrib import admin

from .models import AssistantProfile, AssistantThread, AssistantUsage


@admin.register(AssistantProfile)
class AssistantProfileAdmin(admin.ModelAdmin):
    list_display = ("user", "memory_enabled", "default_provider", "updated_at")
    exclude = ("memory", "instructions")  # personal text: not shown to staff


@admin.register(AssistantThread)
class AssistantThreadAdmin(admin.ModelAdmin):
    list_display = ("id", "user", "provider", "updated_at")  # titles/messages are private


@admin.register(AssistantUsage)
class AssistantUsageAdmin(admin.ModelAdmin):
    list_display = ("user", "day", "count")
    list_filter = ("day",)
