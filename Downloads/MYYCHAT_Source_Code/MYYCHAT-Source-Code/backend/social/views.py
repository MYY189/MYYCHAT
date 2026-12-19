from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from accounts.serializers import ApiError

from . import services as svc
from .models import Follow


def _d(request):
    return request.data if isinstance(request.data, dict) else {}


def _before(request):
    try:
        return int(request.query_params.get("before")) if request.query_params.get("before") else None
    except ValueError:
        raise ApiError("before must be a number.")


class W(APIView):
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "write"


class MeView(W):
    def get(self, request):
        return Response({**svc.profile_payload(request.user, request.user),
                         "pending_requests": Follow.objects.filter(following=request.user, accepted=False).count()})

    def patch(self, request):
        svc.set_settings(request.user, _d(request))
        return self.get(request)


class FeedView(W):
    def get(self, request):
        tab = request.query_params.get("tab")
        tab = tab if tab in ("following", "mentions") else "foryou"
        svc.profile_of(request.user)
        posts, nxt = svc.feed(request.user, tab, _before(request))
        return Response({"posts": posts, "next": nxt})


class PostCreateView(W):
    def post(self, request):
        p = svc.create_post(request.user, _d(request))
        return Response(svc.payloads([p], request.user)[0], status=201)


class PostView(W):
    def get(self, request, pk):
        post = svc.visible_post(request.user, pk)
        chain, main, replies = svc.thread(request.user, post)
        return Response({"parents": chain, "post": main, "replies": replies})

    def delete(self, request, pk):
        if not str(pk).isdigit():
            raise ApiError("Post not found.", 404)  # delete by id only; a shared code never deletes anything
        svc.delete_post(request.user, int(pk))
        return Response(status=204)


class LikeView(W):
    def put(self, request, pk):
        return Response({"like_count": svc.like(request.user, pk, True), "liked": True})

    def delete(self, request, pk):
        return Response({"like_count": svc.like(request.user, pk, False), "liked": False})


class ProfileView(W):
    def get(self, request, handle):
        u = svc.user_by_handle(handle)
        return Response(svc.profile_payload(request.user, u))


class ProfilePostsView(W):
    def get(self, request, handle):
        u = svc.user_by_handle(handle)
        posts, nxt = svc.user_posts(request.user, u, _before(request), replies=request.query_params.get("tab") == "replies")
        return Response({"posts": posts, "next": nxt})


class PeopleListView(W):
    def get(self, request, handle, kind):
        if kind not in ("followers", "following"):
            raise ApiError("Not found.", 404)
        return Response(svc.people_list(request.user, svc.user_by_handle(handle), kind))


class FollowView(W):
    def put(self, request, user_id):
        f = svc.follow(request.user, svc.get_user(user_id))
        return Response({"relationship": "following" if f.accepted else "requested"})

    def delete(self, request, user_id):
        svc.unfollow(request.user, svc.get_user(user_id))
        return Response({"relationship": "none"})


class RequestsView(W):
    def get(self, request):
        rows = Follow.objects.filter(following=request.user, accepted=False).select_related("follower").order_by("-id")[:100]
        return Response([svc.mini(f.follower) for f in rows])


class RequestAnswerView(W):
    def post(self, request, user_id):
        accept = _d(request).get("accept")
        if not isinstance(accept, bool):
            raise ApiError("accept must be true or false.")
        svc.answer_request(request.user, user_id, accept)
        return Response(status=204)


class FollowerRemoveView(W):
    def delete(self, request, user_id):
        svc.remove_follower(request.user, user_id)
        return Response(status=204)


class SuggestionsView(W):
    def get(self, request):
        svc.profile_of(request.user)
        return Response(svc.suggestions(request.user))


class SearchView(W):
    def get(self, request):
        return Response(svc.search(request.user, request.query_params.get("q")))


class MentionablesView(W):
    def get(self, request):
        svc.profile_of(request.user)
        return Response(svc.mention_candidates(request.user, request.query_params.get("q")))
