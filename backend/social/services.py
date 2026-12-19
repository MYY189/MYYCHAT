import random
import re

from django.db import IntegrityError, transaction
from django.db.models import Count, Q

import postkit.services as pkit
from accounts.models import Block, Contact, User
from accounts.serializers import ApiError
from accounts.utils import iso

from .models import HANDLE_RE, POST_MAX, Follow, SocialLike, SocialPost, SocialProfile


# ---- profiles --------------------------------------------------------------------------------------------
def _make_handle(user):
    base = re.sub(r"[^a-z0-9_]", "", (user.email.split("@")[0] or "user").lower())[:18] or "user"
    if len(base) < 3:
        base = (base + "user")[:6]
    handle = base
    while SocialProfile.objects.filter(handle=handle).exists():
        handle = f"{base}{random.randint(10, 9999)}"[:24]
    return handle


def profile_of(user):
    p = getattr(user, "_social", None)
    if p is None:
        try:
            p = SocialProfile.objects.get(user=user)
        except SocialProfile.DoesNotExist:
            try:
                p = SocialProfile.objects.create(user=user, handle=_make_handle(user))
            except IntegrityError:
                p = SocialProfile.objects.get(user=user)
        user._social = p
    return p


def blocked(a_id, b_id):
    return Block.objects.filter(Q(blocker_id=a_id, blocked_id=b_id) | Q(blocker_id=b_id, blocked_id=a_id)).exists()


def following_ids(user_id):
    return set(Follow.objects.filter(follower_id=user_id, accepted=True).values_list("following_id", flat=True))


def relationship(viewer, target):
    if viewer.id == target.id:
        return "self"
    f = Follow.objects.filter(follower=viewer, following=target).first()
    if f is None:
        return "none"
    return "following" if f.accepted else "requested"


def can_view(viewer, author, rel=None):
    """May `viewer` see the posts of `author`?"""
    if viewer.id == author.id:
        return True
    if blocked(viewer.id, author.id):
        return False
    if not profile_of(author).is_private:
        return True
    return (rel or relationship(viewer, author)) == "following"


def get_user(uid):
    u = User.objects.filter(pk=uid, is_active=True).first() if isinstance(uid, int) else None
    if not u:
        raise ApiError("Person not found.", 404)
    return u


def user_by_handle(handle):
    p = SocialProfile.objects.filter(handle=(handle or "").lower().lstrip("@")).select_related("user").first()
    if not p:
        raise ApiError("Person not found.", 404)
    return p.user


def mini(user):
    p = profile_of(user)
    return {"id": user.id, "name": user.name, "avatar_url": user.avatar_url, "handle": p.handle, "is_private": p.is_private}


BANNER_RE = re.compile(r"^(preset:(?:[0-9]|1[01])|color:#[0-9a-fA-F]{6})$")


def banner_of(user):
    """What the profile background looks like. Always public, like the name and avatar."""
    p = profile_of(user)
    img = pkit.media_for([p.banner_media_id])[0]["url"] if p.banner_media_id else None
    return {"style": p.banner, "image": img}


def profile_payload(viewer, user):
    rel = relationship(viewer, user)
    visible = can_view(viewer, user, rel)
    return {
        **mini(user),
        "about": user.about,
        "banner": banner_of(user),
        "relationship": rel,
        "can_view": visible,
        "followers": Follow.objects.filter(following=user, accepted=True).count(),
        "following": Follow.objects.filter(follower=user, accepted=True).count(),
        "posts": SocialPost.objects.filter(author=user, parent__isnull=True).count() if visible else None,
        "follows_you": Follow.objects.filter(follower=user, following=viewer, accepted=True).exists(),
    }


def set_settings(user, data):
    p = profile_of(user)
    if "is_private" in data:
        if not isinstance(data["is_private"], bool):
            raise ApiError("is_private must be true or false.")
        was = p.is_private
        p.is_private = data["is_private"]
        if was and not p.is_private:
            # going public: pending requests are approved automatically
            Follow.objects.filter(following=user, accepted=False).update(accepted=True)
    if "handle" in data:
        h = str(data["handle"] or "").strip().lower().lstrip("@")
        if not HANDLE_RE.match(h):
            raise ApiError("Handle must be 3 to 24 letters, numbers or underscores.")
        if SocialProfile.objects.filter(handle=h).exclude(pk=p.pk).exists():
            raise ApiError("That handle is taken.", 409)
        p.handle = h
    if "banner" in data:
        b = data["banner"]
        if b not in ("", None) and not (isinstance(b, str) and BANNER_RE.match(b)):
            raise ApiError("Pick one of the background styles or a #rrggbb colour.")
        p.banner = b or ""
    if "banner_media" in data:
        mid = data["banner_media"]
        if mid is None:
            if p.banner_media_id:
                pkit.delete_media([p.banner_media_id])
            p.banner_media_id = None
        else:
            if isinstance(mid, bool) or not isinstance(mid, int):
                raise ApiError("banner_media must be an uploaded image.")
            claimed = pkit.claim_media(user, [mid])
            if pkit.media_for(claimed)[0]["kind"] != "image":
                pkit.delete_media(claimed)
                raise ApiError("The background must be an image.")
            if p.banner_media_id:
                pkit.delete_media([p.banner_media_id])
            p.banner_media_id = mid
    p.save()
    return p


# ---- follows ---------------------------------------------------------------------------------------------
def follow(viewer, target):
    if viewer.id == target.id:
        raise ApiError("You cannot follow yourself.")
    if blocked(viewer.id, target.id):
        raise ApiError("You cannot follow this person.", 403)
    private = profile_of(target).is_private
    f, created = Follow.objects.get_or_create(follower=viewer, following=target, defaults={"accepted": not private})
    return f


def unfollow(viewer, target):
    Follow.objects.filter(follower=viewer, following=target).delete()


def answer_request(me, follower_id, accept):
    f = Follow.objects.filter(follower_id=follower_id, following=me, accepted=False).first()
    if not f:
        raise ApiError("Request not found.", 404)
    if accept:
        f.accepted = True
        f.save(update_fields=["accepted"])
    else:
        f.delete()


def remove_follower(me, follower_id):
    Follow.objects.filter(follower_id=follower_id, following=me).delete()


# ---- posts -----------------------------------------------------------------------------------------------
def post_payload(post, viewer, liked_ids=None, counts=None, poll=None):
    likes, replies = counts.get(post.id, (None, None)) if counts else (None, None)
    if likes is None:
        likes = post.likes.count()
        replies = post.replies.count()
    liked = (post.id in liked_ids) if liked_ids is not None else post.likes.filter(user=viewer).exists()
    return {
        "id": post.id,
        "code": post.code,
        "author": mini(post.author),
        "text": post.text,
        "created_at": iso(post.created_at),
        "parent_id": post.parent_id,
        "like_count": likes,
        "reply_count": replies,
        "liked": liked,
        "mine": post.author_id == viewer.id,
        "media": pkit.media_for(post.media_ids),
        "mentions": post.mentions,
        "poll": poll,
    }


def payloads(posts, viewer):
    posts = list(posts)
    ids = [p.id for p in posts]
    liked = set(SocialLike.objects.filter(user=viewer, post_id__in=ids).values_list("post_id", flat=True))
    lc = dict(SocialLike.objects.filter(post_id__in=ids).values("post_id").annotate(n=Count("id")).values_list("post_id", "n"))
    rc = dict(SocialPost.objects.filter(parent_id__in=ids).values("parent_id").annotate(n=Count("id")).values_list("parent_id", "n"))
    counts = {i: (lc.get(i, 0), rc.get(i, 0)) for i in ids}
    polls = pkit.polls_for("social", ids, viewer) if ids else {}
    return [post_payload(p, viewer, liked, counts, polls.get(p.id)) for p in posts]


def create_post(user, data):
    text = data.get("text") or ""
    if not isinstance(text, str):
        raise ApiError("text must be a string.")
    text = text.strip()
    if len(text) > POST_MAX:
        raise ApiError(f"A post can have at most {POST_MAX} characters.")
    media = pkit.claim_media(user, data.get("media")) if data.get("media") else []
    if not text and not media and not data.get("poll"):
        raise ApiError("Write something, or add a file or a poll.")
    parent = None
    if data.get("parent_id") is not None:
        parent = visible_post(user, data.get("parent_id"))
        if data.get("poll"):
            raise ApiError("Polls can only be started in a new post, not in a reply.")
    profile_of(user)
    mentions = pkit.clean_mentions(text, data.get("mentions"), mentionable_ids(user, text))
    handles = dict(SocialProfile.objects.filter(user_id__in=[m["id"] for m in mentions]).values_list("user_id", "handle"))
    mentions = [{**m, "handle": handles.get(m["id"])} for m in mentions]  # lets the UI link a tag to the profile
    with transaction.atomic():
        post = SocialPost.objects.create(author=user, parent=parent, text=text, media_ids=media, mentions=mentions)
        if data.get("poll"):
            pkit.create_poll("social", post.id, data["poll"])
        pkit.set_mention_rows("social", post.id, mentions)
    _notify_post(user, post, parent, mentions)
    return post


def _notify_post(user, post, parent, mentions):
    """Unified notifications: people tagged in the post, and the author of the post or reply being answered."""
    from notifications.models import Notification
    from notifications.services import clip, notify

    snippet = clip(post.text, 100) or "Photo, file or poll"
    link = f"/feed/post/{post.id}"
    told = set()
    for m in mentions:
        target = User.objects.filter(pk=m["id"], is_active=True).first()
        if target and target.id != user.id and can_view(target, user):
            notify(target, Notification.MENTION, f"{user.name} mentioned you", snippet, link, f"social-mention:{post.id}", actor=user)
            told.add(target.id)
    if parent is not None and parent.author_id not in told and parent.author_id != user.id:
        target = parent.author
        if can_view(target, user):
            what = "your reply" if parent.parent_id else "your post"
            notify(target, Notification.REPLY, f"{user.name} replied to {what}", snippet, link, f"social-reply:{post.id}", actor=user)


def mentionable_ids(user, text=""):
    """Anyone with a social profile who has not blocked you or been blocked by you."""
    bad = set(Block.objects.filter(blocker=user).values_list("blocked_id", flat=True)) | set(
        Block.objects.filter(blocked=user).values_list("blocker_id", flat=True))
    return set(SocialProfile.objects.exclude(user_id__in=bad).values_list("user_id", flat=True))


def visible_post(viewer, pid):
    qs = SocialPost.objects.select_related("author")
    if isinstance(pid, int) or str(pid).isdigit():
        post = qs.filter(pk=int(pid)).first()
    else:  # a shared link carries the post's unique code, e.g. T-7K3QX9AB
        post = qs.filter(code=str(pid).strip().upper()).first()
    if not post or not can_view(viewer, post.author):
        raise ApiError("Post not found.", 404)  # a private post looks the same as a missing one
    return post


def visible_author_ids(viewer, author_ids):
    """Subset of author ids whose posts `viewer` may see (batch version of can_view)."""
    authors = User.objects.filter(pk__in=author_ids, is_active=True)
    private = set(SocialProfile.objects.filter(user__in=authors, is_private=True).values_list("user_id", flat=True))
    followed = following_ids(viewer.id)
    bad = set(Block.objects.filter(blocker=viewer).values_list("blocked_id", flat=True)) | set(
        Block.objects.filter(blocked=viewer).values_list("blocker_id", flat=True))
    return {a.id for a in authors if a.id not in bad and (a.id == viewer.id or a.id not in private or a.id in followed)}


def feed(viewer, tab, before=None, limit=20):
    if tab == "mentions":
        from postkit.models import Mention
        ids = Mention.objects.filter(kind="social", user=viewer).values_list("ref_id", flat=True)
        qs = SocialPost.objects.filter(pk__in=ids)
    elif tab == "following":
        authors = following_ids(viewer.id) | {viewer.id}
        qs = SocialPost.objects.filter(author_id__in=authors, parent__isnull=True)
    else:
        # For you: recent top-level posts of public accounts (and of people you follow), newest first
        public = SocialProfile.objects.filter(is_private=False).values_list("user_id", flat=True)
        qs = SocialPost.objects.filter(parent__isnull=True).filter(
            Q(author_id__in=public) | Q(author_id__in=following_ids(viewer.id)) | Q(author=viewer))
    if before:
        qs = qs.filter(id__lt=before)
    rows = list(qs.select_related("author").order_by("-id")[: limit * 3])
    ok = visible_author_ids(viewer, {r.author_id for r in rows})
    rows = [r for r in rows if r.author_id in ok][:limit]
    return payloads(rows, viewer), (rows[-1].id if len(rows) == limit else None)


def user_posts(viewer, author, before=None, limit=20, replies=False):
    if not can_view(viewer, author):
        return [], None
    qs = SocialPost.objects.filter(author=author)
    qs = qs.filter(parent__isnull=False) if replies else qs.filter(parent__isnull=True)
    if before:
        qs = qs.filter(id__lt=before)
    rows = list(qs.select_related("author").order_by("-id")[:limit])
    return payloads(rows, viewer), (rows[-1].id if len(rows) == limit else None)


def thread(viewer, post):
    """The post, its parent chain (for a reply) and its replies. Replies by private accounts only show to followers."""
    chain = []
    p = post
    while p.parent_id and len(chain) < 10:
        p = SocialPost.objects.select_related("author").get(pk=p.parent_id)
        if not can_view(viewer, p.author):
            break
        chain.insert(0, p)
    reps = list(SocialPost.objects.filter(parent=post).select_related("author").order_by("id")[:100])
    ok = visible_author_ids(viewer, {r.author_id for r in reps})
    reps = [r for r in reps if r.author_id in ok]
    return payloads(chain, viewer), payloads([post], viewer)[0], payloads(reps, viewer)


def delete_post(user, pid):
    post = SocialPost.objects.filter(pk=pid, author=user).first() if isinstance(pid, int) else None
    if not post:
        raise ApiError("Post not found.", 404)
    ids = [post.id] + list(SocialPost.objects.filter(parent=post).values_list("id", flat=True))
    media = list(post.media_ids)
    for r in SocialPost.objects.filter(parent=post):
        media += r.media_ids
    for i in ids:
        pkit.drop_post_extras("social", i, [])
    pkit.delete_media(media)
    post.delete()


def like(user, pid, on):
    post = visible_post(user, pid)
    if on:
        SocialLike.objects.get_or_create(post=post, user=user)
    else:
        SocialLike.objects.filter(post=post, user=user).delete()
    return post.likes.count()


# ---- people ----------------------------------------------------------------------------------------------
def suggestions(viewer, limit=12):
    """Who to follow. Score = people you follow who follow them (x3) + they follow you (x2) + they are in your contacts (x2)
    + a small popularity bonus. Only accounts you do not already follow or have requested, and not blocked."""
    mine = following_ids(viewer.id)
    pending = set(Follow.objects.filter(follower=viewer, accepted=False).values_list("following_id", flat=True))
    skip = mine | pending | {viewer.id}
    skip |= set(Block.objects.filter(blocker=viewer).values_list("blocked_id", flat=True))
    skip |= set(Block.objects.filter(blocked=viewer).values_list("blocker_id", flat=True))
    contacts = set(Contact.objects.filter(owner=viewer).values_list("contact_id", flat=True))
    followers_me = set(Follow.objects.filter(following=viewer, accepted=True).values_list("follower_id", flat=True))
    via = {}
    for uid, n in Follow.objects.filter(follower_id__in=mine, accepted=True).exclude(following_id__in=skip).values_list("following_id").annotate(n=Count("id")):
        via[uid] = n
    pop = dict(Follow.objects.filter(accepted=True).values_list("following_id").annotate(n=Count("id")))
    cand = set(via) | (contacts - skip) | (followers_me - skip)
    pool = set(User.objects.filter(is_active=True, social__is_private=False).exclude(pk__in=skip).order_by("-id").values_list("id", flat=True)[:40])
    cand |= pool
    # only people who opened the feed have a social profile; nobody is pulled in because of their contacts
    cand &= set(SocialProfile.objects.filter(user_id__in=cand).values_list("user_id", flat=True))
    scored = []
    for uid in cand:
        reason = None
        score = pop.get(uid, 0) * 0.1
        if via.get(uid):
            score += 3 * via[uid]
            reason = f"Followed by {via[uid]} {'person' if via[uid] == 1 else 'people'} you follow"
        if uid in followers_me:
            score += 2
            reason = reason or "Follows you"
        if uid in contacts:
            score += 2
            reason = reason or "In your contacts"
        scored.append((score, uid, reason or "Popular on MYYCHAT"))
    scored.sort(key=lambda t: (-t[0], -t[1]))
    users = {u.id: u for u in User.objects.filter(pk__in=[s[1] for s in scored[:limit]])}
    return [{**mini(users[uid]), "reason": reason} for _, uid, reason in scored[:limit] if uid in users]


def search(viewer, q):
    q = (q or "").strip().lstrip("@")[:40]
    if len(q) < 2:
        return []
    qs = User.objects.filter(is_active=True).filter(Q(name__icontains=q) | Q(social__handle__icontains=q)).exclude(pk=viewer.id)[:20]
    out = []
    for u in qs:
        if blocked(viewer.id, u.id) or not SocialProfile.objects.filter(user=u).exists():
            continue  # people who never opened the feed have no social profile
        out.append({**mini(u), "relationship": relationship(viewer, u)})
    return out


def people_list(viewer, target, kind):
    if not can_view(viewer, target):
        raise ApiError("This account is private.", 403)
    if kind == "followers":
        ids = Follow.objects.filter(following=target, accepted=True).order_by("-id").values_list("follower_id", flat=True)[:200]
    else:
        ids = Follow.objects.filter(follower=target, accepted=True).order_by("-id").values_list("following_id", flat=True)[:200]
    users = {u.id: u for u in User.objects.filter(pk__in=list(ids))}
    return [{**mini(users[i]), "relationship": relationship(viewer, users[i])} for i in ids if i in users]


def on_user_delete(user):
    pass  # cascades handle everything


def mention_candidates(viewer, q):
    """For the @ box while typing: people you follow first, then anyone matching. Needs a social profile."""
    q = (q or "").strip().lstrip("@")[:40]
    ok = mentionable_ids(viewer) - {viewer.id}
    mine = following_ids(viewer.id)
    qs = User.objects.filter(pk__in=ok, is_active=True)
    if q:
        qs = qs.filter(Q(name__icontains=q) | Q(social__handle__icontains=q))
    users = sorted(qs[:60], key=lambda u: (u.id not in mine, u.name.lower()))[:8]
    return [mini(u) for u in users]
