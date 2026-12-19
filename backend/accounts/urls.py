from django.urls import path

from . import views

urlpatterns = [
    path("auth/config/", views.AuthConfigView.as_view()),
    path("auth/captcha/", views.CaptchaView.as_view()),
    path("auth/otp/request/", views.OTPRequestView.as_view()),
    path("auth/otp/verify/", views.OTPVerifyView.as_view()),
    path("auth/phone/start/", views.PhoneStartView.as_view()),
    path("auth/phone/verify/", views.PhoneVerifyView.as_view()),
    path("auth/google/", views.GoogleLoginView.as_view()),
    path("auth/refresh/", views.RefreshView.as_view()),
    path("auth/logout/", views.LogoutView.as_view()),
    path("auth/logout-all/", views.LogoutAllView.as_view()),
    path("auth/sessions/", views.SessionsView.as_view()),
    path("auth/sessions/<int:pk>/", views.SessionDetailView.as_view()),
    path("auth/link/start/", views.LinkStartView.as_view()),
    path("auth/link/<str:code>/", views.LinkPollView.as_view()),
    path("auth/link/<str:code>/preview/", views.LinkPreviewView.as_view()),
    path("auth/link/<str:code>/approve/", views.LinkApproveView.as_view()),
    path("me/", views.MeView.as_view()),
    path("me/avatar/", views.AvatarView.as_view()),
    path("me/export/", views.ExportView.as_view()),
    path("keys/me/", views.MyKeysView.as_view()),
    path("keys/<int:user_id>/", views.UserKeyView.as_view()),
    path("users/search/", views.UserSearchView.as_view()),
    path("users/<int:user_id>/report/", views.ReportView.as_view()),
    path("contacts/", views.ContactsView.as_view()),
    path("contacts/blocked/", views.BlockedListView.as_view()),
    path("contacts/<int:user_id>/", views.ContactDetailView.as_view()),
    path("contacts/<int:user_id>/block/", views.BlockView.as_view()),
    path("contacts/<int:user_id>/unblock/", views.UnblockView.as_view()),
]
