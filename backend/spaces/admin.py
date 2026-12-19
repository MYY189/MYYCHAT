from django.contrib import admin

from .models import JoinRequest, ModLog, Notification, Space, SpaceBan, SpaceEvent, SpaceMember, SpacePost, SpaceReport, SpaceTopic


@admin.register(Space)
class SpaceAdmin(admin.ModelAdmin):
    list_display = ("name", "kind", "category", "verified", "is_public", "archived")
    list_filter = ("kind", "verified", "category")
    search_fields = ("name",)


for m in (SpaceMember, SpacePost, SpaceTopic, SpaceEvent, JoinRequest, SpaceBan, SpaceReport, ModLog, Notification):
    admin.site.register(m)
