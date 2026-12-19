from django.urls import path

from . import views as v

urlpatterns = [
    path("social/me/", v.MeView.as_view()),
    path("social/feed/", v.FeedView.as_view()),
    path("social/posts/", v.PostCreateView.as_view()),
    path("social/posts/<str:pk>/", v.PostView.as_view()),
    path("social/posts/<int:pk>/like/", v.LikeView.as_view()),
    path("social/people/<str:handle>/", v.ProfileView.as_view()),
    path("social/people/<str:handle>/posts/", v.ProfilePostsView.as_view()),
    path("social/people/<str:handle>/<str:kind>/", v.PeopleListView.as_view()),
    path("social/follow/<int:user_id>/", v.FollowView.as_view()),
    path("social/requests/", v.RequestsView.as_view()),
    path("social/requests/<int:user_id>/", v.RequestAnswerView.as_view()),
    path("social/followers/<int:user_id>/", v.FollowerRemoveView.as_view()),
    path("social/suggestions/", v.SuggestionsView.as_view()),
    path("social/mentionables/", v.MentionablesView.as_view()),
    path("social/search/", v.SearchView.as_view()),
]
