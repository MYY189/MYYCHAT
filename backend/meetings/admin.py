from django.contrib import admin

from .models import AttendanceSession, HandRaise, Meeting, MeetingParticipant


class ParticipantInline(admin.TabularInline):
    model = MeetingParticipant
    extra = 0


@admin.register(Meeting)
class MeetingAdmin(admin.ModelAdmin):
    list_display = ("code", "title", "host", "status", "started_at", "ended_at")
    list_filter = ("status",)
    search_fields = ("code", "title")
    exclude = ("whiteboard",)
    inlines = [ParticipantInline]


@admin.register(AttendanceSession)
class AttendanceSessionAdmin(admin.ModelAdmin):
    list_display = ("participant", "joined_at", "last_heartbeat", "left_at")


@admin.register(HandRaise)
class HandRaiseAdmin(admin.ModelAdmin):
    list_display = ("meeting", "user", "raised_at", "lowered_at")
