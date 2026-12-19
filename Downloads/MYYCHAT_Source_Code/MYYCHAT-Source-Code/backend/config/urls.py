from django.conf import settings
from django.conf.urls.static import static
from django.contrib import admin
from django.http import JsonResponse
from django.urls import include, path


def root(request):
    """Friendly landing for the API server (the web app is the separate React frontend)."""
    return JsonResponse(
        {
            "name": "MYYCHAT API",
            "status": "ok",
            "web_app": "Run the frontend (npm run dev) and open http://localhost:5173",
            "endpoints": {"auth_config": "/api/auth/config/", "health": "/api/health/", "admin": "/admin/"},
        }
    )


def health(request):
    return JsonResponse({"status": "ok"})

urlpatterns = [
    path("", root),
    path("api/health/", health),
    path("admin/", admin.site.urls),
    path("api/", include("accounts.urls")),
    path("api/", include("chat.urls")),
    path("api/", include("meetings.urls")),
    path("api/", include("assistant.urls")),
    path("api/", include("notes.urls")),
    path("api/", include("spaces.urls")),
    path("api/", include("social.urls")),
    path("api/", include("postkit.urls")),
    path("api/", include("notifications.urls")),
]
# Only active when DEBUG=1 (daphne cannot serve media otherwise; use nginx).
urlpatterns += static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)
