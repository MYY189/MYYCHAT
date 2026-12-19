from django.contrib import admin

from .models import Follow, SocialLike, SocialPost, SocialProfile

admin.site.register(SocialProfile)
admin.site.register(Follow)
admin.site.register(SocialPost)
admin.site.register(SocialLike)
