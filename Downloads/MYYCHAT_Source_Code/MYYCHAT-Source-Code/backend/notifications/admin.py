from django.contrib import admin

from .models import CallLog, Notification

admin.site.register(Notification)
admin.site.register(CallLog)
