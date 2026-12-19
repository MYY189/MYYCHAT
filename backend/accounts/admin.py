from django.contrib import admin

from .models import Block, Contact, OTPRequest, RefreshSession, Report, User


@admin.register(User)
class UserAdmin(admin.ModelAdmin):
    list_display = ("id", "email", "name", "plan", "is_active", "is_staff", "created_at")
    list_filter = ("plan", "is_active", "is_staff")
    search_fields = ("email", "name")
    readonly_fields = ("email_hash", "phone_hash", "public_key", "key_backup", "keys_updated_at", "last_seen")
    exclude = ("password", "groups", "user_permissions", "last_login")


@admin.register(OTPRequest)
class OTPAdmin(admin.ModelAdmin):
    list_display = ("email", "created_at", "expires_at", "attempts", "used", "ip")
    exclude = ("code_hash",)


@admin.register(RefreshSession)
class RefreshSessionAdmin(admin.ModelAdmin):
    list_display = ("user", "device", "ip", "created_at", "last_used_at", "revoked_at")
    exclude = ("token_hash", "prev_token_hash")


@admin.register(Report)
class ReportAdmin(admin.ModelAdmin):
    list_display = ("reporter", "reported", "created_at", "resolved")
    list_filter = ("resolved",)


admin.site.register(Contact)
admin.site.register(Block)
