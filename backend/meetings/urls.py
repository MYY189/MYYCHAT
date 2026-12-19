from django.urls import path

from . import views

urlpatterns = [
    path("ice-servers/", views.IceServersView.as_view()),
    path("meetings/", views.MeetingListView.as_view()),
    path("meetings/<str:code>/", views.MeetingDetailView.as_view()),
    path("meetings/<str:code>/join/", views.MeetingJoinView.as_view()),
    path("meetings/<str:code>/invite/", views.MeetingInviteView.as_view()),
    path("meetings/<str:code>/end/", views.MeetingEndView.as_view()),
    path("meetings/<str:code>/summary/", views.SummaryView.as_view()),
    path("meetings/<str:code>/transcript/", views.TranscriptView.as_view()),
    path("meetings/<str:code>/notes/", views.NotesView.as_view()),
    path("meetings/<str:code>/attendance/", views.AttendanceView.as_view()),
    path("meetings/<str:code>/attendance/export/", views.AttendanceExportView.as_view()),
]
