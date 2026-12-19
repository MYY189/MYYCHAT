from django.db import transaction
from django.db.models import Count
from django.utils import timezone
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

import postkit.services as pkit
from accounts.models import User
from accounts.serializers import ApiError
from accounts.utils import iso

from . import pro
from . import services as svc
from .models import Space, SpaceComment, SpaceMember, SpacePost, SpaceReaction
from .models import new_invite_code


def _d(request):
    return request.data if isinstance(request.data, dict) else {}


class WriteThrottled(APIView):
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "write"


class SpaceListView(WriteThrottled):
    def get(self, request):
        ms = list(SpaceMember.objects.filter(user=request.user).select_related("space"))
        pro.publish_due()
        rows = [svc.space_payload(m.space, m) for m in ms]
        rows.sort(key=lambda r: (r["last_post"]["at"] if r["last_post"] else r["created_at"]), reverse=True)
        return Response(rows)

    def post(self, request):
        space, m = svc.create_space(request.user, _d(request))
        return Response(svc.space_payload(space, m), status=201)


class DiscoverView(WriteThrottled):
    """Public channels only. Communities and private channels can only be joined with an invite link.
    ?q= name, ?category=, ?sort=new|trending|popular"""

    def get(self, request):
        q = (request.query_params.get("q") or "").strip()[:60]
        cat = request.query_params.get("category") or ""
        sort = request.query_params.get("sort") or "new"
        qs = Space.objects.filter(kind=Space.CHANNEL, is_public=True)
        if q:
            qs = qs.filter(name__icontains=q)
        if cat:
            qs = qs.filter(category=cat)
        mine = set(SpaceMember.objects.filter(user=request.user).values_list("space_id", flat=True))
        spaces = list(qs.order_by("-created_at")[:60])
        if sort == "trending":
            spaces.sort(key=lambda s: -pro.trending_score(s))
        elif sort == "popular":
            spaces.sort(key=lambda s: -s.members.count())
        out = []
        for s_ in spaces[:30]:
            row = svc.public_preview(s_)
            row["joined"] = s_.id in mine
            out.append(row)
        return Response(out)


class SpaceDetailView(WriteThrottled):
    def get(self, request, pk):
        space, m = svc.require_member(pk, request.user)
        return Response(svc.space_payload(space, m))

    def patch(self, request, pk):
        space, m = svc.require_admin(pk, request.user)
        d = _d(request)
        fields = []
        if "name" in d:
            if not isinstance(d["name"], str) or not d["name"].strip() or len(d["name"].strip()) > 80:
                raise ApiError("Name must be 1-80 characters.")
            space.name = d["name"].strip(); fields.append("name")
        if "description" in d:
            if not isinstance(d["description"], str) or len(d["description"]) > 500:
                raise ApiError("Description must be at most 500 characters.")
            space.description = d["description"].strip(); fields.append("description")
        if "is_public" in d and space.kind == Space.CHANNEL:
            space.is_public = bool(d["is_public"]); fields.append("is_public")
        if "comments_on" in d and space.kind == Space.COMMUNITY:
            space.comments_on = bool(d["comments_on"]); fields.append("comments_on")
        fields += pro.apply_settings(space, d)
        if fields:
            space.save(update_fields=fields)
            pro.log(space, request.user, "settings", ", ".join(fields))
            svc.push(space, {"type": "space.updated", "space_id": space.id, "name": space.name, "description": space.description,
                             "is_public": space.is_public, "comments_on": space.comments_on})
        return Response(svc.space_payload(space, m))

    def delete(self, request, pk):
        space, m = svc.require_member(pk, request.user)
        if m.role != SpaceMember.OWNER:
            raise ApiError("Only the owner can delete this.", 403)
        ids = svc.member_ids(space)
        sid = space.id
        space.delete()
        from chat.services import dispatch
        dispatch([(uid, {"type": "space.removed", "space_id": sid}, False) for uid in ids])
        return Response(status=204)


class InvitePreviewView(WriteThrottled):
    """Look at a space from its invite code before joining. Shows name, description and a member count only."""

    def get(self, request, code):
        space = Space.objects.filter(invite_code=code).first()
        if space is None:
            raise ApiError("This invite link is not valid any more.", 404)
        row = svc.public_preview(space)
        row["joined"] = svc.membership(space, request.user) is not None
        row["pending"] = space.join_requests.filter(user=request.user, status="pending").exists()
        return Response(row)

    def post(self, request, code):
        space = Space.objects.filter(invite_code=code).first()
        if space is None:
            raise ApiError("This invite link is not valid any more.", 404)
        m = svc.join(space, request.user, via_invite=True, answer=_d(request).get("answer"))
        if not isinstance(m, SpaceMember):
            return Response({"pending": True}, status=202)
        return Response(svc.space_payload(space, m))


class PublicJoinView(WriteThrottled):
    def post(self, request, pk):
        space = svc.get_space(pk)
        m = svc.join(space, request.user, via_invite=False, answer=_d(request).get("answer"))
        if not isinstance(m, SpaceMember):
            return Response({"pending": True}, status=202)
        return Response(svc.space_payload(space, m))


class LeaveView(WriteThrottled):
    def post(self, request, pk):
        space, m = svc.require_member(pk, request.user)
        svc.leave(space, m)
        return Response(status=204)


class InviteResetView(WriteThrottled):
    def post(self, request, pk):
        space, m = svc.require_admin(pk, request.user)
        space.invite_code = new_invite_code()
        space.save(update_fields=["invite_code"])
        return Response({"invite_code": space.invite_code})


class MembersView(WriteThrottled):
    """The member list exists only for admins. Everyone else gets 403 (the count is in the space payload)."""

    def get(self, request, pk):
        space, m = svc.require_admin(pk, request.user)
        rows = SpaceMember.objects.filter(space=space).select_related("user").order_by("joined_at", "id")
        return Response([svc.member_row(x, request.user) for x in rows])

    def post(self, request, pk):
        space, m = svc.require_admin(pk, request.user)
        added = svc.add_contacts(space, request.user, _d(request).get("user_ids"))
        return Response({"added": added})


class MemberDetailView(WriteThrottled):
    def patch(self, request, pk, user_id):
        space, m = svc.require_admin(pk, request.user)
        t = svc.set_role(space, m, user_id, _d(request).get("role"))
        svc.push(space, {"type": "space.role", "space_id": space.id, "user_id": t.user_id, "role": t.role})
        return Response(svc.member_row(t, request.user))

    def delete(self, request, pk, user_id):
        space, m = svc.require_admin(pk, request.user)
        svc.remove_member(space, m, user_id)
        from chat.services import dispatch
        dispatch([(user_id, {"type": "space.removed", "space_id": space.id}, False)])
        return Response(status=204)


class PostListView(WriteThrottled):
    def get(self, request, pk):
        space, m = svc.require_member(pk, request.user)
        pro.publish_due(space)
        pro.purge_old(space)
        try:
            limit = max(1, min(int(request.query_params.get("limit", 40)), 100))
            before = int(request.query_params["before"]) if "before" in request.query_params else None
        except ValueError:
            raise ApiError("Invalid paging value.")
        status = request.query_params.get("status")
        if status in ("scheduled", "draft"):
            if not m.can_write:
                raise ApiError("Only editors can see scheduled posts and drafts.", 403)
            qs = SpacePost.everything.filter(space=space, status=status).select_related("author")
            if not m.is_admin:
                qs = qs.filter(author=request.user)
            rows = list(qs.order_by("id")[:100])
            return Response({"posts": svc.posts_payload(rows, space, m), "has_more": False, "pinned": None})
        qs = pro.filter_posts(space.posts.select_related("author"), space, m, request.query_params)
        if before:
            qs = qs.filter(id__lt=before)
        rows = list(qs.order_by("-id")[:limit])[::-1]
        pinned = None if request.query_params.get("q") else space.posts.select_related("author").filter(pinned=True).order_by("-id").first()
        SpaceMember.objects.filter(pk=m.pk).update(last_active_at=timezone.now())
        return Response({"posts": svc.posts_payload(rows, space, m), "has_more": bool(rows) and space.posts.filter(id__lt=rows[0].id).exists(),
                         "pinned": svc.posts_payload([pinned], space, m)[0] if pinned else None})

    def post(self, request, pk):
        space, m = svc.require_member(pk, request.user)
        post = pro.create_post(space, m, _d(request))
        if post.status == SpacePost.PUBLISHED:
            m.last_read_post_id = max(m.last_read_post_id, post.id)
            m.save(update_fields=["last_read_post_id"])
            pro.after_publish(space, post)
        return Response(svc.posts_payload([post], space, m)[0], status=201)


def _push_post(space, post, kind):
    """Each member gets the shape that member is allowed to see (author hidden in channels for non-admins)."""
    from chat.services import dispatch
    events = []
    poll = pkit.polls_for("space", [post.id], None).get(post.id)
    for mm in SpaceMember.objects.filter(space=space).select_related("user"):
        events.append((mm.user_id, {"type": kind, "post": svc.post_payload(post, space, mm, {}, None, 0, poll)}, False))
    dispatch(events)


def _unified_comment_notes(space, post, comment, actor, mentioned):
    from notifications.models import Notification
    from notifications.services import notify

    pro.unified_mentions(space, actor, mentioned, f"space-comment-mention:{comment.id}")
    if post.author_id and post.author_id not in mentioned and SpaceMember.objects.filter(space=space, user_id=post.author_id).exists():
        notify(post.author_id, Notification.REPLY, f"{actor.name} commented on your post", f"In {space.name}",
               f"/spaces/{space.id}", f"space-comment:{comment.id}", actor=actor)


def _post(space, pid):
    p = SpacePost.objects.filter(space=space, pk=pid).select_related("author").first()
    if p is None:
        raise ApiError("Not found.", 404)
    return p


def _post_any(space, pid):
    p = SpacePost.everything.filter(space=space, pk=pid).select_related("author").first()
    if p is None:
        raise ApiError("Not found.", 404)
    return p


class PostDetailView(WriteThrottled):
    def patch(self, request, pk, post_id):
        space, m = svc.require_member(pk, request.user)
        post = _post_any(space, post_id)
        d = _d(request)
        if not pro.can_edit_post(m, post):
            raise ApiError("You cannot edit this post.", 403)
        if space.archived:
            raise ApiError("This " + space.kind + " is archived.", 403)
        if "pinned" in d and not m.is_admin:
            raise ApiError("Only admins can pin.", 403)
        if post.status != SpacePost.PUBLISHED:
            if d.get("publish"):
                pro.publish_post(post)
                return Response(svc.posts_payload([post], space, m)[0])
            if "publish_at" in d:
                post.publish_at = pro.when(d["publish_at"], "publish time", future=True)
                post.status = SpacePost.SCHEDULED
                post.save(update_fields=["publish_at", "status"])
        if "event" in d and d["event"] is not None:
            pro.set_event(post, d["event"])
        fields = []
        if "text" in d:
            text = svc._body(d, "Post", svc.MAX_POST)
            if not text and not post.media_ids and not pkit.polls_for("space", [post.id], None):
                raise ApiError("A post needs text, a file or a poll.")
            post.text = text
            post.mentions = pkit.clean_mentions(text, post.mentions, svc.mentionable_ids(space, post))
            post.edited_at = timezone.now()
            fields += ["text", "mentions", "edited_at"]
        if "pinned" in d:
            want = bool(d["pinned"])
            with transaction.atomic():
                if want:
                    SpacePost.objects.filter(space=space, pinned=True).update(pinned=False)
                post.pinned = want
            fields.append("pinned")
        if fields:
            post.save(update_fields=fields)
            if post.status == SpacePost.PUBLISHED:
                _push_post(space, post, "space.post.updated")
        return Response(svc.posts_payload([post], space, m)[0])

    def delete(self, request, pk, post_id):
        space, m = svc.require_member(pk, request.user)
        post = _post_any(space, post_id)
        if not pro.can_delete_post(m, post):
            raise ApiError("You cannot delete this post.", 403)
        if post.author_id != request.user.id:
            pro.log(space, request.user, "post_deleted", post.author.name if post.author else "", pro.snippet(post))
        pid = post.id
        pkit.drop_post_extras("space", pid, post.media_ids)
        for c in post.comments.all():
            pkit.delete_media(c.media_ids)
        post.delete()
        svc.push(space, {"type": "space.post.deleted", "space_id": space.id, "post_id": pid})
        return Response(status=204)


class ReactionView(WriteThrottled):
    def put(self, request, pk, post_id):
        space, m = svc.require_member(pk, request.user)
        post = _post(space, post_id)
        if space.archived:
            raise ApiError("This " + space.kind + " is archived.", 403)
        emoji = _d(request).get("emoji")
        if emoji is None:
            SpaceReaction.objects.filter(post=post, user=request.user).delete()
        else:
            if emoji not in svc.REACTIONS:
                raise ApiError("Unsupported reaction.")
            SpaceReaction.objects.update_or_create(post=post, user=request.user, defaults={"emoji": emoji})
        counts = dict(SpaceReaction.objects.filter(post=post).values_list("emoji").annotate(n=Count("id")))
        svc.push(space, {"type": "space.reaction", "space_id": space.id, "post_id": post.id, "reactions": counts}, exclude=None)
        return Response({"reactions": counts, "my_reaction": emoji})


def _comment_json(c):
    return {"id": c.id, "post_id": c.post_id, "name": c.user.name, "user_id": c.user_id, "text": c.text, "created_at": iso(c.created_at),
            "media": pkit.media_for(c.media_ids), "mentions": c.mentions}


class CommentsView(WriteThrottled):
    def get(self, request, pk, post_id):
        space, m = svc.require_member(pk, request.user)
        post = _post(space, post_id)
        if space.kind != Space.COMMUNITY:
            raise ApiError("Comments are only available in communities.", 400)
        return Response([_comment_json(c) for c in post.comments.select_related("user").order_by("id")[:300]])

    def post(self, request, pk, post_id):
        space, m = svc.require_member(pk, request.user)
        post = _post(space, post_id)
        if space.kind != Space.COMMUNITY or not space.comments_on:
            raise ApiError("Comments are turned off here.", 403)
        c = svc.make_comment(space, post, request.user, _d(request))
        out = _comment_json(c)
        # names of commenters are shown to the community, never contact details
        svc.push(space, {"type": "space.comment", "space_id": space.id, "comment": out}, exclude=None)
        who = {x["id"] for x in c.mentions}
        pro.notify(space, who - {request.user.id}, "mention", f"{request.user.name} mentioned you in {space.name}", post.id, level="mentions")
        if post.author_id and post.author_id != request.user.id and post.author_id not in who:
            pro.notify(space, [post.author_id], "comment", f"{request.user.name} commented on your post", post.id, level="mentions")
        _unified_comment_notes(space, post, c, request.user, who)
        return Response(out, status=201)


class CommentDetailView(WriteThrottled):
    def delete(self, request, pk, comment_id):
        space, m = svc.require_member(pk, request.user)
        c = SpaceComment.objects.filter(pk=comment_id, post__space=space).first()
        if c is None:
            raise ApiError("Not found.", 404)
        if c.user_id != request.user.id and not m.can_moderate:
            raise ApiError("Only the author, a moderator or an admin can remove a comment.", 403)
        if c.user_id != request.user.id:
            pro.log(space, request.user, "comment_deleted", c.user.name, c.text[:80])
        pid, cid = c.post_id, c.id
        pkit.delete_media(c.media_ids)
        c.delete()
        svc.push(space, {"type": "space.comment.deleted", "space_id": space.id, "post_id": pid, "comment_id": cid})
        return Response(status=204)


class ReadView(WriteThrottled):
    def post(self, request, pk):
        space, m = svc.require_member(pk, request.user)
        last = space.posts.order_by("-id").values_list("id", flat=True).first() or 0
        if last > m.last_read_post_id:
            m.last_read_post_id = last
            m.save(update_fields=["last_read_post_id"])
        return Response(status=204)


class MentionablesView(WriteThrottled):
    """Who can be tagged here: admins, plus people who commented on ?post=. Ordinary members stay hidden."""

    def get(self, request, pk):
        space, m = svc.require_member(pk, request.user)
        post = None
        if request.query_params.get("post"):
            try:
                post = _post(space, int(request.query_params["post"]))
            except ValueError:
                raise ApiError("Invalid post.")
        ids = svc.mentionable_ids(space, post) - {request.user.id}
        users = User.objects.filter(pk__in=ids, is_active=True).order_by("name")[:50]
        return Response([{"id": u.id, "name": u.name, "avatar_url": u.avatar_url} for u in users])


class SpaceImageView(WriteThrottled):
    """Admins set or remove the photo (avatar) and banner of a community or channel."""
    throttle_scope = "upload"

    def post(self, request, pk, kind):
        from accounts.images import read_image, store
        if kind not in ("avatar", "banner"):
            raise ApiError("Unknown image type.", 404)
        space, m = svc.require_admin(pk, request.user)
        ext, data = read_image(request, 4 * 1024 * 1024 if kind == "banner" else 2 * 1024 * 1024, "Banner" if kind == "banner" else "Photo")
        store(getattr(space, kind), ext, data)
        space.save(update_fields=[kind])
        pro.log(space, request.user, "settings", kind)
        svc.push(space, {"type": "space.updated", "space_id": space.id, "name": space.name, "description": space.description,
                         "is_public": space.is_public, "comments_on": space.comments_on})
        return Response(svc.space_payload(space, m))

    def delete(self, request, pk, kind):
        if kind not in ("avatar", "banner"):
            raise ApiError("Unknown image type.", 404)
        space, m = svc.require_admin(pk, request.user)
        f = getattr(space, kind)
        if f:
            f.delete(save=False)
            space.save(update_fields=[kind])
        return Response(svc.space_payload(space, m))
