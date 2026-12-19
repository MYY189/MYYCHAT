from django.urls import path

from . import views as v

urlpatterns = [
    path("posts/media/", v.UploadView.as_view()),
    path("posts/polls/<int:pk>/vote/", v.VoteView.as_view()),
]
