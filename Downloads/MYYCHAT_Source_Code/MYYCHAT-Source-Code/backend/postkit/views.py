from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from accounts.serializers import ApiError

from . import services as svc
from .models import Poll


class UploadView(APIView):
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "upload"

    def post(self, request):
        m = svc.save_upload(request.user, request.FILES.get("file"))
        return Response(svc.media_payload(m), status=201)


class VoteView(APIView):
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "write"

    def post(self, request, pk):
        poll = Poll.objects.filter(pk=pk).first()
        if poll is None:
            raise ApiError("Poll not found.", 404)
        # whoever may see the post may vote
        if poll.kind == "social":
            from social.services import visible_post
            visible_post(request.user, poll.ref_id)
        elif poll.kind == "space":
            from spaces.models import SpacePost
            from spaces.services import require_member
            post = SpacePost.objects.filter(pk=poll.ref_id).first()
            if post is None:
                raise ApiError("Poll not found.", 404)
            require_member(post.space_id, request.user)
        else:
            raise ApiError("Poll not found.", 404)
        data = request.data if isinstance(request.data, dict) else {}
        svc.vote(poll, request.user, data.get("options"))
        return Response(svc.polls_for(poll.kind, [poll.ref_id], request.user)[poll.ref_id])
