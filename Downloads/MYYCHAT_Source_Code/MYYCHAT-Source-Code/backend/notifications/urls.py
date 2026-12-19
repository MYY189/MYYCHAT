from django.urls import path

from . import views

urlpatterns = [
    path("notifications/", views.NotificationListView.as_view()),
    path("notifications/unread-count/", views.UnreadCountView.as_view()),
    path("notifications/read/", views.ReadView.as_view()),
    path("notifications/read-all/", views.ReadAllView.as_view()),
    path("notifications/<int:pk>/read/", views.ReadOneView.as_view()),
    path("notifications/<int:pk>/", views.NotificationDetailView.as_view()),
    path("calls/", views.CallListView.as_view()),
    path("calls/clear/", views.CallClearView.as_view()),
    path("calls/missed-count/", views.MissedCountView.as_view()),
    path("calls/seen/", views.CallSeenView.as_view()),
    path("calls/<int:pk>/", views.CallDetailView.as_view()),
]
