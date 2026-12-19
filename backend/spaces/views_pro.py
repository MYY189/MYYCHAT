import json

from django.http import HttpResponse
from django.utils import timezone
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle

import postkit.services as pkit
from accounts.serializers import ApiError
from accounts.utils import iso

from . import pro
from . import services as svc
from .models import (JoinRequest, ModLog, Notification, PostView, SpaceBan, SpaceComment, SpaceMember, SpacePost, SpaceReport, SpaceTopic, Space)
from .views import WriteThrottled, _d, _post, _post_any


def _staff(pk, user):
    space, m = svc.require_member(pk, user)
    if not m.can_moderate:
        raise ApiError("Only moderators and admins can do that.", 403)
    return space, m


# ------------------------------------------------------------------ topics
class TopicsView(WriteThrottled):
    def get(self, request, pk):
        space, m = svc.require_member(pk, request.user)
        return Response([pro.topic_payload(t) for t in space.topics.all()])

    def post(self, request, pk):
        space, m = svc.require_admin(pk, request.user)
        t = pro.save_topic(space, None, _d(request))
        pro.log(space, request.user, "topic_created", t.name)
        return Response(pro.topic_payload(t), status=201)


class TopicDetailView(WriteThrottled):
    def patch(self, request, pk, topic_id):
        space, m = svc.require_admin(pk, request.user)
        t = SpaceTopic.objects.filter(space=space, pk=topic_id).first()
        if t is None:
            raise ApiError("Not found.", 404)
        return Response(pro.topic_payload(pro.save_topic(space, t, _d(request))))

    def delete(self, request, pk, topic_id):
        space, m = svc.require_admin(pk, request.user)
        n, _ = SpaceTopic.objects.filter(space=space, pk=topic_id).delete()  # posts stay, they just lose the topic
        if not n:
            raise ApiError("Not found.", 404)
        return Response(status=204)


# ------------------------------------------------------------------ me in this space
class MySettingsView(WriteThrottled):
    def patch(self, request, pk):
        space, m = svc.require_member(pk, request.user)
        v = _d(request).get("notify")
        if v not in ("all", "mentions", "none"):
            raise ApiError("notify must be all, mentions or none.")
        m.notify = v
        m.save(update_fields=["notify"])
        return Response(svc.space_payload(space, m))


class AcceptRulesView(WriteThrottled):
    def post(self, request, pk):
        space, m = svc.require_member(pk, request.user)
        m.rules_accepted_at = timezone.now()
        m.save(update_fields=["rules_accepted_at"])
        return Response(svc.space_payload(space, m))


# ------------------------------------------------------------------ moderation
class ModerateMemberView(WriteThrottled):
    def post(self, request, pk, user_id):
        space, m = _staff(pk, request.user)
        d = _d(request)
        pro.moderate_member(space, m, user_id, d.get("action"), d.get("hours"), d.get("reason"))
        return Response(status=204)


class BansView(WriteThrottled):
    def get(self, request, pk):
        space, m = _staff(pk, request.user)
        return Response([{"user_id": b.user_id, "name": b.user.name, "reason": b.reason, "created_at": iso(b.created_at)}
                         for b in SpaceBan.objects.filter(space=space).select_related("user")])


class BanDetailView(WriteThrottled):
    def delete(self, request, pk, user_id):
        space, m = _staff(pk, request.user)
        pro.unban(space, m, user_id)
        return Response(status=204)


class JoinRequestsView(WriteThrottled):
    def get(self, request, pk):
        space, m = _staff(pk, request.user)
        rows = JoinRequest.objects.filter(space=space, status="pending").select_related("user").order_by("id")
        return Response([{"id": r.id, "user_id": r.user_id, "name": r.user.name, "avatar_url": r.user.avatar_url, "answer": r.answer, "created_at": iso(r.created_at)} for r in rows])


class JoinRequestDecideView(WriteThrottled):
    approve = True

    def post(self, request, pk, request_id):
        space, m = _staff(pk, request.user)
        pro.decide_request(space, m, request_id, self.approve)
        return Response(status=204)


class JoinRequestDenyView(JoinRequestDecideView):
    approve = False


class ReportPostView(WriteThrottled):
    def post(self, request, pk, post_id):
        space, m = svc.require_member(pk, request.user)
        pro.report(space, m, post=_post(space, post_id), reason=_d(request).get("reason"))
        return Response(status=204)


class ReportCommentView(WriteThrottled):
    def post(self, request, pk, comment_id):
        space, m = svc.require_member(pk, request.user)
        c = SpaceComment.objects.filter(pk=comment_id, post__space=space).select_related("post").first()
        if c is None:
            raise ApiError("Not found.", 404)
        pro.report(space, m, post=c.post, comment=c, reason=_d(request).get("reason"))
        return Response(status=204)


class ReportsView(WriteThrottled):
    def get(self, request, pk):
        space, m = _staff(pk, request.user)
        rows = SpaceReport.objects.filter(space=space, status="open").select_related("post", "comment", "reporter").order_by("-id")[:100]
        return Response([pro.report_row(r) for r in rows])


class ReportResolveView(WriteThrottled):
    def post(self, request, pk, report_id):
        space, m = _staff(pk, request.user)
        pro.resolve_report(space, m, report_id, bool(_d(request).get("remove")))
        return Response(status=204)


class ModLogView(WriteThrottled):
    def get(self, request, pk):
        space, m = svc.require_admin(pk, request.user)
        return Response([{"id": e.id, "actor": e.actor.name if e.actor else None, "action": e.action, "target": e.target, "detail": e.detail, "created_at": iso(e.created_at)}
                         for e in ModLog.objects.filter(space=space).select_related("actor")[:200]])


# ------------------------------------------------------------------ per-post actions
class SaveView(WriteThrottled):
    def put(self, request, pk, post_id):
        space, m = svc.require_member(pk, request.user)
        pro.save_post(request.user, _post(space, post_id), True)
        return Response({"saved": True})

    def delete(self, request, pk, post_id):
        space, m = svc.require_member(pk, request.user)
        pro.save_post(request.user, _post(space, post_id), False)
        return Response({"saved": False})


class RsvpView(WriteThrottled):
    def put(self, request, pk, post_id):
        space, m = svc.require_member(pk, request.user)
        if space.archived:
            raise ApiError("This " + space.kind + " is archived.", 403)
        return Response(pro.rsvp(space, m, _post(space, post_id), _d(request).get("status")))

    def get(self, request, pk, post_id):
        """Who is coming: admins only."""
        space, m = svc.require_admin(pk, request.user)
        post = _post(space, post_id)
        ev = getattr(post, "event", None)
        if ev is None:
            raise ApiError("This post is not an event.", 400)
        return Response([{"user_id": r.user_id, "name": r.user.name, "status": r.status} for r in ev.rsvps.select_related("user")])


class ViewsView(WriteThrottled):
    """The app tells us which posts a member actually looked at. One view per person per post."""

    def post(self, request, pk):
        space, m = svc.require_member(pk, request.user)
        ids = _d(request).get("post_ids")
        if not isinstance(ids, list) or len(ids) > 100 or any(not isinstance(i, int) or isinstance(i, bool) for i in ids):
            raise ApiError("post_ids must be a list of up to 100 ids.")
        have = set(PostView.objects.filter(user=request.user, post_id__in=ids).values_list("post_id", flat=True))
        ok = [i for i in space.posts.filter(id__in=ids).values_list("id", flat=True) if i not in have]
        PostView.objects.bulk_create([PostView(post_id=i, user=request.user) for i in ok], ignore_conflicts=True)
        return Response(status=204)


class ShareToFeedView(WriteThrottled):
    """Posts in PUBLIC channels can be shared to your feed (as a link). Private content never leaves its space."""

    def post(self, request, pk, post_id):
        space, m = svc.require_member(pk, request.user)
        post = _post(space, post_id)
        if not (space.kind == Space.CHANNEL and space.is_public):
            raise ApiError("Only posts from public channels can be shared.", 403)
        from social import services as social
        note = str(_d(request).get("text") or "").strip()[:200]
        text = (note + "\n\n" if note else "") + f"From {space.name}: {pro.snippet(post)}\n/c/{space.id}"
        p = social.create_post(request.user, {"text": text[:500]})
        return Response({"id": p.id if hasattr(p, "id") else p.get("id")}, status=201)


# ------------------------------------------------------------------ admin tools
class LibraryView(WriteThrottled):
    def get(self, request, pk):
        space, m = svc.require_member(pk, request.user)
        kinds = {"gallery": ("image", "video"), "files": ("file", "audio", "document")}.get(request.query_params.get("tab"), ("image", "video", "file", "audio", "document"))
        return Response(pro.library(space, kinds))


class InsightsView(WriteThrottled):
    def get(self, request, pk):
        space, m = svc.require_admin(pk, request.user)
        return Response(pro.insights(space))


class ExportView(WriteThrottled):
    def get(self, request, pk):
        space, m = svc.require_admin(pk, request.user)
        rows = pro.export_rows(space)
        pro.log(space, request.user, "export", "", f"{len(rows)} posts")
        if request.query_params.get("format") == "csv":
            resp = HttpResponse(pro.export_csv(rows), content_type="text/csv; charset=utf-8")
            resp["Content-Disposition"] = f'attachment; filename="space-{space.id}.csv"'
            return resp
        resp = HttpResponse(json.dumps({"space": space.name, "exported_at": iso(timezone.now()), "posts": rows}, ensure_ascii=False, indent=1), content_type="application/json")
        resp["Content-Disposition"] = f'attachment; filename="space-{space.id}.json"'
        return resp


# ------------------------------------------------------------------ notifications (all spaces)
class NotificationsView(WriteThrottled):
    def get(self, request):
        qs = Notification.objects.filter(user=request.user).select_related("space")
        rows = list(qs[:60])
        return Response({"unread": qs.filter(read_at=None).count(),
                         "items": [{"id": n.id, "space_id": n.space_id, "space": n.space.name if n.space else None, "kind": n.kind, "text": n.text,
                                    "post_id": n.post_id, "created_at": iso(n.created_at), "read": n.read_at is not None} for n in rows]})

    def post(self, request):
        Notification.objects.filter(user=request.user, read_at=None).update(read_at=timezone.now())
        return Response(status=204)


class SavedPostsView(WriteThrottled):
    def get(self, request):
        from .models import SavedPost
        out = []
        for sp in SavedPost.objects.filter(user=request.user).select_related("post__space", "post__author").order_by("-id")[:100]:
            space = sp.post.space
            m = svc.membership(space, request.user)
            if m is None:
                continue
            row = svc.posts_payload([sp.post], space, m)[0]
            row["space_name"] = space.name
            out.append(row)
        return Response(out)


# ------------------------------------------------------------------ public channel page (no sign-in)
class PublicPageView(WriteThrottled):
    permission_classes = [AllowAny]
    authentication_classes = []
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "public"

    def get(self, request, pk):
        space = Space.objects.filter(pk=pk, kind=Space.CHANNEL, is_public=True).first()
        if space is None:
            raise ApiError("Not found.", 404)
        posts = list(space.posts.order_by("-id")[:12])
        counts = {}
        from django.db.models import Count
        for p in posts:
            counts[p.id] = dict(p.reactions.values_list("emoji").annotate(n=Count("id")))
        return Response({
            "id": space.id, "name": space.name, "description": space.description, "category": space.category, "verified": space.verified,
            "follower_count": space.members.count(), "join_mode": space.join_mode,
            "posts": [{"id": p.id, "text": p.text, "created_at": iso(p.created_at), "reactions": counts[p.id],
                       "media": [md for md in pkit.media_for(p.media_ids) if md["kind"] == "image"][:4], "has_more_media": len(p.media_ids) > 4} for p in posts],
        })
