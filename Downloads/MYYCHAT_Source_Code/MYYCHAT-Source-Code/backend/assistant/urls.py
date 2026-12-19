from django.urls import path

from . import views

urlpatterns = [
    path("assistant/config/", views.ConfigView.as_view()),
    path("assistant/profile/", views.ProfileView.as_view()),
    path("assistant/threads/", views.ThreadListView.as_view()),
    path("assistant/threads/<int:pk>/", views.ThreadDetailView.as_view()),
    path("assistant/threads/<int:pk>/messages/", views.ThreadMessagesView.as_view()),
]
