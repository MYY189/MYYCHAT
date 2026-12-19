from django.conf import settings
from django.db import transaction
from django.db.models import Count, Max

from accounts.models import Contact, User
import postkit.services as pkit
from accounts.serializers import ApiError
from accounts.utils import iso
from chat.services import dispatch

from .models import Space, SpaceComment, SpaceMember, SpacePost, SpaceReaction

MAX_POST = 4000
MAX_COMMENT = 1000
REACTIONS = ["👍", "❤️", "😂", "😮", "🙏", "🎉"]
MAX_SPACES_PER_USER = 20
MAX_MEMBERS = int(getattr(settings, "SPACE_MAX_MEMBERS", 5000))


# ------------------------------------------------------------------ lookup / permissions
def get_space(pk):
    try:
        return Space.objects.get(pk=pk)
    except Space.DoesNotExist:
        raise ApiError("Not found.", 404)


def membership(space, user):
    return SpaceMember.objects.filter(space=space, user=user).first()


def require_member(space_id, user):
    space = get_space(space_id)
    m = membership(space, user)
    if m is None:
        raise ApiError("Not found.", 404)  # do not reveal that a private space exists
    return space, m


def require_admin(space_id, user):
    space, m = require_member(space_id, user)
    if not m.is_admin:
        raise ApiError("Only admins can do that.", 403)
    return space, m


# ------------------------------------------------------------------ serializers
def post_payload(post, space, viewer_member, counts=None, mine=None, ncomments=None, poll=None):
    """Followers/members never learn who reacted. In channels the author is hidden from non-admins."""
    if counts is None:
        counts = dict(SpaceReaction.objects.filter(post=post).values_list("emoji").annotate(n=Count("id")))
    if mine is None:
        mine = SpaceReaction.objects.filter(post=post, user_id=viewer_member.user_id).values_list("emoji", flat=True).first() if viewer_member else None
    show_author = space.kind == Space.COMMUNITY or (viewer_member and viewer_member.is_admin)
    return {
        "id": post.id,
        "code": post.code,
        "space_id": space.id,
        "text": post.text,
        "author": (post.author.name if post.author and show_author else None),
        "created_at": iso(post.created_at),
        "edited_at": iso(post.edited_at),
        "pinned": post.pinned,
        "media": pkit.media_for(post.media_ids),
        "mentions": post.mentions,
        "poll": poll,
        "reactions": counts,
        "my_reaction": mine,
        "comments": ncomments if ncomments is not None else (post.comments.count() if space.kind == Space.COMMUNITY else 0),
    }


def posts_payload(posts, space, member):
    posts = list(posts)
    ids = [p.id for p in posts]
    counts, mine, ncom = {}, {}, {}
    if ids:
        for pid, emoji, n in SpaceReaction.objects.filter(post_id__in=ids).values_list("post_id", "emoji").annotate(n=Count("id")):
            counts.setdefault(pid, {})[emoji] = n
        mine = dict(SpaceReaction.objects.filter(post_id__in=ids, user=member.user).values_list("post_id", "emoji"))
        if space.kind == Space.COMMUNITY:
            ncom = dict(SpaceComment.objects.filter(post_id__in=ids).values_list("post_id").annotate(n=Count("id")))
    polls = pkit.polls_for("space", ids, member.user) if ids else {}
    out = [post_payload(p, space, member, counts.get(p.id, {}), mine.get(p.id), ncom.get(p.id, 0), polls.get(p.id)) for p in posts]
    from . import pro
    return pro.enrich(posts, out, space, member)


def space_payload(space, member):
    last = space.posts.select_related("author").order_by("-id").first()
    unread = space.posts.filter(id__gt=member.last_read_post_id).count()
    out = {
        "id": space.id,
        "kind": space.kind,
        "name": space.name,
        "description": space.description,
        "is_public": space.is_public,
        "comments_on": space.comments_on,
        "my_role": member.role,
        "member_count": space.members.count(),
        "unread": unread,
        "last_post": {"text": last.text[:120], "at": iso(last.created_at)} if last else None,
        "created_at": iso(space.created_at),
        "avatar_url": space.avatar.url if space.avatar else None, "banner_url": space.banner.url if space.banner else None,
        "category": space.category, "verified": space.verified, "join_mode": space.join_mode, "join_question": space.join_question,
        "welcome": space.welcome, "rules": space.rules, "rules_accepted": bool(not space.rules or member.rules_accepted_at or member.can_write),
        "slow_mode_seconds": space.slow_mode_seconds, "archived": space.archived, "retention_days": space.retention_days,
        "notify": member.notify, "muted_until": iso(member.muted_until) if member.is_muted else None,
        "can_write": member.can_write, "can_moderate": member.can_moderate,
        "topics": [{"id": t.id, "name": t.name, "announce_only": t.announce_only, "members_can_post": t.members_can_post} for t in space.topics.all()],
    }
    if member.is_admin:
        out["invite_code"] = space.invite_code
        out["banned_words"] = space.banned_words
    if member.can_moderate:
        out["pending_requests"] = space.join_requests.filter(status="pending").count()
        out["open_reports"] = space.reports.filter(status="open").count()
    return out


def public_preview(space):
    return {"id": space.id, "kind": space.kind, "name": space.name, "description": space.description,
            "member_count": space.members.count(), "is_public": space.is_public, "category": space.category, "verified": space.verified,
            "join_mode": space.join_mode, "join_question": space.join_question,
            "avatar_url": space.avatar.url if space.avatar else None, "banner_url": space.banner.url if space.banner else None}


def member_row(m, viewer_user):
    """Admins only. Contact details are shown to admins, but a phone number the person hid from everyone stays hidden."""
    u = m.user
    row = {"user_id": u.id, "name": u.name, "avatar_url": u.avatar_url, "role": m.role, "joined_at": iso(m.joined_at),
           "email": u.email, "last_active_at": iso(m.last_active_at), "muted": m.is_muted}
    if u.phone and u.get_privacy().get("find_by_phone") != "nobody":
        row["phone"] = u.phone
    return row


# ------------------------------------------------------------------ fan-out
def member_ids(space, exclude=None):
    ids = list(SpaceMember.objects.filter(space=space).values_list("user_id", flat=True))
    return [i for i in ids if i != exclude]


def push(space, payload, only_admins=False, exclude=None):
    qs = SpaceMember.objects.filter(space=space)
    if only_admins:
        qs = qs.filter(role__in=(SpaceMember.OWNER, SpaceMember.ADMIN))
    dispatch([(uid, payload, False) for uid in qs.values_list("user_id", flat=True) if uid != exclude])


# ------------------------------------------------------------------ actions
def clean_text(value, limit, what="Text"):
    if not isinstance(value, str) or not value.strip():
        raise ApiError(f"{what} cannot be empty.")
    return value.strip()[:limit]


def create_space(user, data):
    kind = data.get("kind")
    if kind not in (Space.COMMUNITY, Space.CHANNEL):
        raise ApiError("kind must be community or channel.")
    name = data.get("name")
    if not isinstance(name, str) or not name.strip() or len(name.strip()) > 80:
        raise ApiError("Name must be 1-80 characters.")
    desc = data.get("description", "")
    if not isinstance(desc, str) or len(desc) > 500:
        raise ApiError("Description must be at most 500 characters.")
    if SpaceMember.objects.filter(user=user, role=SpaceMember.OWNER).count() >= MAX_SPACES_PER_USER:
        raise ApiError("You have reached the limit of communities and channels you can own.", 400)
    with transaction.atomic():
        space = Space.objects.create(
            kind=kind, name=name.strip(), description=desc.strip(), created_by=user,
            is_public=bool(data.get("is_public")) and kind == Space.CHANNEL,
            comments_on=(kind == Space.COMMUNITY),
        )
        m = SpaceMember.objects.create(space=space, user=user, role=SpaceMember.OWNER)
    return space, m


def join(space, user, via_invite, answer=None):
    """Returns the membership, or a JoinRequest when admins approve each person first."""
    from . import pro
    if not via_invite and not (space.kind == Space.CHANNEL and space.is_public):
        raise ApiError("Not found.", 404)
    m = membership(space, user)
    if m:
        return m
    pro.join_gate(space, user)
    if space.join_mode == "approval":
        return pro.request_join(space, user, answer)
    if space.members.count() >= MAX_MEMBERS:
        raise ApiError("This space is full.", 400)
    m = SpaceMember.objects.create(space=space, user=user, last_read_post_id=space.posts.aggregate(x=Max("id"))["x"] or 0)
    return m


def add_contacts(space, admin_user, user_ids):
    """Admins can add people from their own contacts. The person is not asked; they can leave any time."""
    if not isinstance(user_ids, list) or not user_ids or len(user_ids) > 100 or not all(isinstance(i, int) and not isinstance(i, bool) for i in user_ids):
        raise ApiError("user_ids must be a list of up to 100 ids.")
    mine = set(Contact.objects.filter(owner=admin_user).values_list("contact_id", flat=True))
    added = []
    for u in User.objects.filter(id__in=[i for i in user_ids if i in mine], is_active=True):
        if not SpaceMember.objects.filter(space=space, user=u).exists() and space.members.count() < MAX_MEMBERS:
            SpaceMember.objects.create(space=space, user=u, last_read_post_id=space.posts.aggregate(x=Max("id"))["x"] or 0)
            added.append(u.id)
    return added


def set_role(space, actor_m, target_id, role):
    if role not in (SpaceMember.ADMIN, SpaceMember.MODERATOR, SpaceMember.EDITOR, SpaceMember.MEMBER):
        raise ApiError("role must be admin, moderator, editor or member.")
    target = SpaceMember.objects.filter(space=space, user_id=target_id).first()
    if target is None:
        raise ApiError("Not found.", 404)
    if target.role == SpaceMember.OWNER:
        raise ApiError("The owner's role cannot be changed.", 403)
    if SpaceMember.ADMIN in (role, target.role) and actor_m.role != SpaceMember.OWNER:
        raise ApiError("Only the owner can make or remove an admin.", 403)
    target.role = role
    target.save(update_fields=["role"])
    return target


def remove_member(space, actor_m, target_id):
    target = SpaceMember.objects.filter(space=space, user_id=target_id).first()
    if target is None:
        raise ApiError("Not found.", 404)
    if target.role == SpaceMember.OWNER:
        raise ApiError("The owner cannot be removed.", 403)
    if target.role == SpaceMember.ADMIN and actor_m.role != SpaceMember.OWNER:
        raise ApiError("Only the owner can remove an admin.", 403)
    target.delete()


def leave(space, m):
    if m.role == SpaceMember.OWNER:
        heir = SpaceMember.objects.filter(space=space, role=SpaceMember.ADMIN).order_by("joined_at", "id").first()
        if heir is None:
            raise ApiError("Make another admin first, or delete the " + space.kind + ".", 400)
        heir.role = SpaceMember.OWNER
        heir.save(update_fields=["role"])
    m.delete()


def mentionable_ids(space, post=None):
    """People who can be tagged. Members are hidden from each other, so only admins (whose names are public) and
    people who already commented on that post (their names are shown there) can be tagged."""
    ids = set(SpaceMember.objects.filter(space=space, role__in=(SpaceMember.OWNER, SpaceMember.ADMIN)).values_list("user_id", flat=True))
    if post is not None:
        ids |= set(SpaceComment.objects.filter(post=post).values_list("user_id", flat=True))
        if post.author_id:
            ids.add(post.author_id)
    return ids


def _body(d, what, limit):
    """Text may be empty when the post has media or a poll."""
    text = d.get("text")
    text = text.strip()[:limit] if isinstance(text, str) else ""
    return text


def make_post(space, user, d):
    text = _body(d, "Post", MAX_POST)
    media = pkit.claim_media(user, d.get("media")) if d.get("media") else []
    if not text and not media and not d.get("poll"):
        raise ApiError("Write something, or add a file or a poll.")
    mentions = pkit.clean_mentions(text, d.get("mentions"), mentionable_ids(space))
    with transaction.atomic():
        post = SpacePost.objects.create(space=space, author=user, text=text, media_ids=media, mentions=mentions)
        if d.get("poll"):
            pkit.create_poll("space", post.id, d["poll"])
    return post


def make_comment(space, post, user, d):
    from . import pro
    text = _body(d, "Comment", MAX_COMMENT)
    pro.guard_write(space, membership(space, user), text, comment=True)
    media = pkit.claim_media(user, d.get("media")) if d.get("media") else []
    if not text and not media:
        raise ApiError("Write something, or add a file.")
    if len(media) > 1:
        raise ApiError("One file per comment.")
    mentions = pkit.clean_mentions(text, d.get("mentions"), mentionable_ids(space, post))
    return SpaceComment.objects.create(post=post, user=user, text=text, media_ids=media, mentions=mentions)


def on_user_delete(user):
    """An owner deleting their account hands each space to its oldest admin, or removes it if nobody else is an admin."""
    for m in SpaceMember.objects.filter(user=user, role=SpaceMember.OWNER).select_related("space"):
        heir = SpaceMember.objects.filter(space=m.space, role=SpaceMember.ADMIN).order_by("joined_at", "id").first()
        if heir:
            heir.role = SpaceMember.OWNER
            heir.save(update_fields=["role"])
        else:
            m.space.delete()
