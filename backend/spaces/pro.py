"""Communities and channels, V2: roles, topics, scheduling, events, moderation, approvals, notifications, insights.

Permission ladder (who may do what):
  owner / admin  everything, incl. settings, roles, member list, insights, export
  editor         publish, edit and delete their own posts, schedule, create events
  moderator      delete any post or comment, mute / kick / ban, handle reports and join requests
  member         read, react, comment (communities), post in topics that allow it, report, save
"""
import csv
import io
import re
from datetime import timedelta

from django.db import transaction
from django.db.models import Count, Max, Q
from django.utils import timezone
from django.utils.dateparse import parse_datetime

import postkit.services as pkit
from accounts.models import User
from accounts.serializers import ApiError
from accounts.utils import iso
from chat.services import dispatch

from . import services as svc
from .models import (JoinRequest, ModLog, Notification, PostView, SavedPost, Space, SpaceBan, SpaceComment, SpaceEvent,
                     SpaceMember, SpacePost, SpaceReaction, SpaceReport, SpaceRSVP, SpaceTopic)

CATEGORIES = ["news", "education", "tech", "business", "sports", "entertainment", "health", "community", "other"]
STAFF_ROLES = (SpaceMember.OWNER, SpaceMember.ADMIN, SpaceMember.MODERATOR)
MAX_TOPICS = 20


# ------------------------------------------------------------------ small helpers
def when(value, what="time", future=False):
    dt = parse_datetime(str(value)) if value else None
    if dt is None:
        raise ApiError(f"Invalid {what}.")
    if timezone.is_naive(dt):
        dt = timezone.make_aware(dt)
    if future and dt <= timezone.now():
        raise ApiError(f"The {what} must be in the future.")
    return dt


def log(space, actor, action, target="", detail=""):
    ModLog.objects.create(space=space, actor=actor, action=action, target=str(target)[:120], detail=str(detail)[:300])


def notify(space, user_ids, kind, text, post_id=None, level="all"):
    """Creates an in-app notification (and pushes it live) for each person whose settings allow it.
    level: 'all' = they chose to hear every post, 'mentions' = mentions/replies, 'always' = staff alerts."""
    ids = set(user_ids)
    if not ids:
        return
    members = {m.user_id: m for m in SpaceMember.objects.filter(space=space, user_id__in=ids)}
    rows = []
    for uid in ids:
        m = members.get(uid)
        if m is None:
            continue
        if level != "always":
            if m.notify == "none" or m.is_muted and level == "all":
                continue
            if m.notify == "mentions" and level == "all":
                continue
        rows.append(Notification(user_id=uid, space=space, kind=kind, text=text[:200], post_id=post_id))
    made = Notification.objects.bulk_create(rows)
    dispatch([(n.user_id, {"type": "notification", "space_id": space.id, "kind": kind, "text": n.text, "post_id": post_id}, False) for n in made])


def unified_mentions(space, actor, user_ids, ref_prefix):
    """Mirror mentions into the unified Notifications center (members only; skips self and blocks)."""
    from notifications.models import Notification
    from notifications.services import notify

    if actor is None:
        return
    for uid in SpaceMember.objects.filter(space=space, user_id__in=set(user_ids)).values_list("user_id", flat=True):
        notify(uid, Notification.MENTION, f"{actor.name} mentioned you", f"In {space.name}", f"/spaces/{space.id}", ref_prefix, actor=actor)


def staff_ids(space):
    return list(SpaceMember.objects.filter(space=space, role__in=STAFF_ROLES).values_list("user_id", flat=True))


def snippet(post):
    t = (post.text or "").strip().replace("\n", " ")
    return t[:90] or ("Photo/file" if post.media_ids else "New post")


# ------------------------------------------------------------------ write guards
def has_banned_word(space, text):
    low = (text or "").lower()
    for w in space.banned_words or []:
        w = str(w).strip().lower()
        if w and re.search(r"(?<!\w)" + re.escape(w) + r"(?!\w)", low):
            return w
    return None


def guard_write(space, m, text="", comment=False):
    """Everything that stops somebody who is not staff from posting or commenting right now."""
    if space.archived:
        raise ApiError("This " + space.kind + " is archived. It is read-only.", 403)
    if m.is_muted:
        raise ApiError(f"You are muted here until {m.muted_until:%d %b %H:%M}.", 403)
    if m.can_write:
        return
    if space.rules and not m.rules_accepted_at:
        raise ApiError("Accept the rules first.", 403)
    if has_banned_word(space, text):
        raise ApiError("Your message contains a word that is not allowed here.", 400)
    if space.slow_mode_seconds and m.last_posted_at and not m.can_moderate:
        wait = (m.last_posted_at + timedelta(seconds=space.slow_mode_seconds) - timezone.now()).total_seconds()
        if wait > 0:
            raise ApiError(f"Slow mode: wait {int(wait) + 1} s before posting again.", 429)
    m.last_posted_at = timezone.now()
    m.save(update_fields=["last_posted_at"])


def topic_for(space, topic_id):
    if topic_id in (None, "", 0):
        return None
    t = SpaceTopic.objects.filter(space=space, pk=topic_id).first() if isinstance(topic_id, int) else None
    if t is None:
        raise ApiError("Unknown topic.")
    return t


def may_post(space, m, topic):
    if m.can_write:
        return True
    return bool(space.kind == Space.COMMUNITY and topic and topic.members_can_post and not topic.announce_only)


# ------------------------------------------------------------------ posts: topics, scheduling, events
def create_post(space, m, d):
    """Publish now, schedule (publish_at) or save a draft (draft: true). Optional topic_id and event."""
    topic = topic_for(space, d.get("topic_id"))
    if not may_post(space, m, topic):
        raise ApiError("Only admins and editors can post here." if not topic else "Only editors can post in this topic.", 403)
    guard_write(space, m, d.get("text") if isinstance(d.get("text"), str) else "")
    status, publish_at = SpacePost.PUBLISHED, None
    if d.get("draft"):
        status = SpacePost.DRAFT
    elif d.get("publish_at"):
        if not m.can_write:
            raise ApiError("Only editors can schedule posts.", 403)
        publish_at = when(d["publish_at"], "publish time", future=True)
        status = SpacePost.SCHEDULED
    if status != SpacePost.PUBLISHED and not m.can_write:
        raise ApiError("Only editors can schedule posts.", 403)
    event = d.get("event")
    if event is not None and not m.can_write:
        raise ApiError("Only editors can create events.", 403)
    with transaction.atomic():
        post = svc.make_post(space, m.user, d)
        post.topic, post.status, post.publish_at = topic, status, publish_at
        post.save(update_fields=["topic", "status", "publish_at"])
        if event is not None:
            set_event(post, event)
    return post


def set_event(post, spec):
    if not isinstance(spec, dict):
        raise ApiError("event must be an object.")
    title = str(spec.get("title") or "").strip()
    if not title or len(title) > 120:
        raise ApiError("An event needs a title of up to 120 characters.")
    starts = when(spec.get("starts_at"), "start time")
    ends = when(spec["ends_at"], "end time") if spec.get("ends_at") else None
    if ends and ends <= starts:
        raise ApiError("The event must end after it starts.")
    link = str(spec.get("link") or "").strip()[:300]
    if link and not re.match(r"^https?://|^/meet/", link):
        raise ApiError("The link must start with https:// or be a MYYCHAT meeting link.")
    SpaceEvent.objects.update_or_create(post=post, defaults={"title": title, "starts_at": starts, "ends_at": ends, "place": str(spec.get("place") or "").strip()[:200], "link": link, "reminder_sent": False})


def after_publish(space, post):
    """Fan out a live post: realtime to everybody, notifications to people who want them."""
    from .views import _push_post
    _push_post(space, post, "space.post")
    mentioned = [x["id"] for x in post.mentions]
    notify(space, [i for i in mentioned if i != post.author_id], "mention", f"{space.name}: you were mentioned", post.id, level="mentions")
    unified_mentions(space, post.author, mentioned, f"space-mention:{post.id}")
    rest = [u for u in svc.member_ids(space, exclude=post.author_id) if u not in mentioned]
    ev = getattr(post, "event", None) if SpaceEvent.objects.filter(post=post).exists() else None
    notify(space, rest, "event" if ev else "post", f"{space.name}: " + (f"Event: {ev.title}" if ev else snippet(post)), post.id, level="all")


def publish_post(post):
    space = post.space
    post.status, post.publish_at, post.created_at = SpacePost.PUBLISHED, None, timezone.now()
    post.save(update_fields=["status", "publish_at", "created_at"])
    after_publish(space, post)
    return post


def publish_due(space=None):
    """Called lazily when a space is opened, and by `manage.py publish_due_posts`. Safe to run often."""
    qs = SpacePost.everything.filter(status=SpacePost.SCHEDULED, publish_at__lte=timezone.now())
    if space is not None:
        qs = qs.filter(space=space)
    n = 0
    for p in qs.select_related("space", "author")[:200]:
        claimed = SpacePost.everything.filter(pk=p.pk, status=SpacePost.SCHEDULED).update(status=SpacePost.PUBLISHED)
        if claimed:  # only one worker publishes each post
            p.status = SpacePost.PUBLISHED
            publish_post(p)
            n += 1
    return n


def send_event_reminders():
    """Everybody who said going/maybe hears about an event about an hour ahead."""
    soon = timezone.now() + timedelta(hours=1)
    n = 0
    for ev in SpaceEvent.objects.filter(reminder_sent=False, starts_at__lte=soon, starts_at__gt=timezone.now(), post__status="published").select_related("post__space"):
        if SpaceEvent.objects.filter(pk=ev.pk, reminder_sent=False).update(reminder_sent=True):
            ids = list(ev.rsvps.filter(status__in=("going", "maybe")).values_list("user_id", flat=True))
            notify(ev.post.space, ids, "event_reminder", f"Starting soon: {ev.title}", ev.post_id, level="always")
            n += 1
    return n


def rsvp(space, m, post, status):
    if status not in ("going", "maybe", "no", None):
        raise ApiError("status must be going, maybe or no.")
    ev = SpaceEvent.objects.filter(post=post).first()
    if ev is None:
        raise ApiError("This post is not an event.", 400)
    if status is None:
        SpaceRSVP.objects.filter(event=ev, user=m.user).delete()
    else:
        SpaceRSVP.objects.update_or_create(event=ev, user=m.user, defaults={"status": status})
    return event_payload(ev, m)


def event_payload(ev, m):
    counts = dict(ev.rsvps.values_list("status").annotate(n=Count("id")))
    mine = ev.rsvps.filter(user=m.user).values_list("status", flat=True).first()
    out = {"title": ev.title, "starts_at": iso(ev.starts_at), "ends_at": iso(ev.ends_at), "place": ev.place, "link": ev.link,
           "going": counts.get("going", 0), "maybe": counts.get("maybe", 0), "my_rsvp": mine}
    return out


def enrich(posts, payloads, space, m):
    """Adds topic, status, event, saved and (for admins) view counts to a page of post payloads."""
    ids = [p.id for p in posts]
    if not ids:
        return payloads
    events = {e.post_id: e for e in SpaceEvent.objects.filter(post_id__in=ids)}
    saved = set(SavedPost.objects.filter(user=m.user, post_id__in=ids).values_list("post_id", flat=True))
    views = dict(PostView.objects.filter(post_id__in=ids).values_list("post_id").annotate(n=Count("id"))) if m.is_admin else {}
    for p, out in zip(posts, payloads):
        out["topic_id"] = p.topic_id
        out["status"] = p.status
        out["publish_at"] = iso(p.publish_at)
        out["event"] = event_payload(events[p.id], m) if p.id in events else None
        out["saved"] = p.id in saved
        out["mine"] = p.author_id == m.user_id
        if m.is_admin:
            out["views"] = views.get(p.id, 0)
    return payloads


def can_edit_post(m, post):
    return m.is_admin or (m.role == SpaceMember.EDITOR and post.author_id == m.user_id)


def can_delete_post(m, post):
    return m.can_moderate or can_edit_post(m, post) or (post.author_id == m.user_id)


# ------------------------------------------------------------------ topics
def topic_payload(t):
    return {"id": t.id, "name": t.name, "announce_only": t.announce_only, "members_can_post": t.members_can_post}


def save_topic(space, t, d):
    name = d.get("name", t.name if t else None)
    if not isinstance(name, str) or not name.strip() or len(name.strip()) > 40:
        raise ApiError("A topic name needs 1-40 characters.")
    if t is None:
        if space.topics.count() >= MAX_TOPICS:
            raise ApiError("A space can have at most 20 topics.")
        t = SpaceTopic(space=space, order=space.topics.count())
    if SpaceTopic.objects.filter(space=space, name__iexact=name.strip()).exclude(pk=t.pk).exists():
        raise ApiError("There is already a topic with this name.")
    t.name = name.strip()
    if "announce_only" in d:
        t.announce_only = bool(d["announce_only"])
    if "members_can_post" in d:
        t.members_can_post = bool(d["members_can_post"]) and space.kind == Space.COMMUNITY
    if t.announce_only:
        t.members_can_post = False
    t.save()
    return t


# ------------------------------------------------------------------ joining, approvals, bans
def join_gate(space, user):
    if SpaceBan.objects.filter(space=space, user=user).exists():
        raise ApiError("You cannot join this " + space.kind + ".", 403)


def request_join(space, user, answer):
    jr = JoinRequest.objects.filter(space=space, user=user, status="pending").first()
    if jr is None:
        last = JoinRequest.objects.filter(space=space, user=user, status="denied").order_by("-id").first()
        if last and last.decided_at and last.decided_at > timezone.now() - timedelta(hours=24):
            raise ApiError("Your last request was declined. You can ask again tomorrow.", 429)
        ans = str(answer or "").strip()[:500]
        if space.join_question and not ans:
            raise ApiError("Please answer the question: " + space.join_question)
        jr = JoinRequest.objects.create(space=space, user=user, answer=ans)
        notify(space, [i for i in staff_ids(space)], "join_request", f"{space.name}: {user.name} asked to join", None, level="always")
    return jr


def decide_request(space, actor_m, rid, approve):
    jr = JoinRequest.objects.filter(space=space, pk=rid, status="pending").select_related("user").first()
    if jr is None:
        raise ApiError("Not found.", 404)
    jr.status, jr.decided_by, jr.decided_at = ("approved" if approve else "denied"), actor_m.user, timezone.now()
    jr.save(update_fields=["status", "decided_by", "decided_at"])
    if approve:
        if not SpaceMember.objects.filter(space=space, user=jr.user).exists():
            SpaceMember.objects.create(space=space, user=jr.user, last_read_post_id=space.posts.aggregate(x=Max("id"))["x"] or 0)
        dispatch([(jr.user_id, {"type": "space.updated", "space_id": space.id, "name": space.name, "description": space.description,
                                "is_public": space.is_public, "comments_on": space.comments_on}, False)])
        Notification.objects.create(user=jr.user, space=space, kind="approved", text=f"You can now see {space.name}")
        dispatch([(jr.user_id, {"type": "notification", "space_id": space.id, "kind": "approved", "text": f"You can now see {space.name}", "post_id": None}, False)])
    log(space, actor_m.user, "request_" + jr.status, jr.user.name)
    return jr


def moderate_member(space, actor_m, target_id, action, hours=None, reason=""):
    t = SpaceMember.objects.filter(space=space, user_id=target_id).select_related("user").first()
    if t is None:
        raise ApiError("Not found.", 404)
    if t.role in STAFF_ROLES and not (actor_m.role == SpaceMember.OWNER and t.role != SpaceMember.OWNER):
        raise ApiError("You cannot do that to an admin or moderator.", 403)
    if t.user_id == actor_m.user_id:
        raise ApiError("You cannot do that to yourself.", 400)
    if action == "mute":
        h = hours if isinstance(hours, (int, float)) and not isinstance(hours, bool) and 0 < hours <= 24 * 365 else 24
        t.muted_until = timezone.now() + timedelta(hours=h)
        t.save(update_fields=["muted_until"])
    elif action == "unmute":
        t.muted_until = None
        t.save(update_fields=["muted_until"])
    elif action in ("kick", "ban"):
        if action == "ban":
            SpaceBan.objects.get_or_create(space=space, user=t.user, defaults={"reason": str(reason or "")[:200]})
        t.delete()
        dispatch([(target_id, {"type": "space.removed", "space_id": space.id}, False)])
    else:
        raise ApiError("action must be mute, unmute, kick or ban.")
    log(space, actor_m.user, action, t.user.name, reason or (f"{hours} h" if action == "mute" else ""))


def unban(space, actor_m, user_id):
    n, _ = SpaceBan.objects.filter(space=space, user_id=user_id).delete()
    if not n:
        raise ApiError("Not found.", 404)
    log(space, actor_m.user, "unban", user_id)


# ------------------------------------------------------------------ reports
def report(space, m, post=None, comment=None, reason=""):
    if SpaceReport.objects.filter(space=space, reporter=m.user, post=post, comment=comment, status="open").exists():
        return
    SpaceReport.objects.create(space=space, post=post, comment=comment, reporter=m.user, reason=str(reason or "").strip()[:300])
    notify(space, staff_ids(space), "report", f"{space.name}: a {'comment' if comment else 'post'} was reported", post.id if post else None, level="always")


def report_row(r):
    target = r.comment if r.comment_id else r.post
    return {"id": r.id, "kind": "comment" if r.comment_id else "post", "post_id": r.post_id, "comment_id": r.comment_id,
            "text": (target.text if target else "")[:300], "reason": r.reason, "status": r.status, "created_at": iso(r.created_at),
            "reporter": r.reporter.name}


def resolve_report(space, actor_m, rid, remove):
    """remove=True deletes the reported post or comment (its reports go with it); False dismisses the report."""
    r = SpaceReport.objects.filter(space=space, pk=rid).select_related("post", "comment").first()
    if r is None:
        raise ApiError("Not found.", 404)
    who = r.reporter.name
    if remove:
        if r.comment_id:
            pkit.delete_media(r.comment.media_ids)
            r.comment.delete()
        elif r.post_id:
            pkit.drop_post_extras("space", r.post_id, r.post.media_ids)
            r.post.delete()
    else:
        SpaceReport.objects.filter(space=space, status="open", post_id=r.post_id, comment_id=r.comment_id).update(status="resolved", resolved_by=actor_m.user)
    log(space, actor_m.user, "report_removed" if remove else "report_dismissed", who)


# ------------------------------------------------------------------ saved, search, library
def save_post(user, post, on):
    if on:
        SavedPost.objects.get_or_create(user=user, post=post)
    else:
        SavedPost.objects.filter(user=user, post=post).delete()


def filter_posts(qs, space, m, params):
    """?q= text search, ?mentions=me, ?topic=, ?saved=1, ?type=media|file|event|poll"""
    q = (params.get("q") or "").strip()[:80]
    if q:
        qs = qs.filter(Q(text__icontains=q) | Q(event__title__icontains=q))
    if params.get("mentions") == "me":
        # JSON "contains" is not available on SQLite, so look through the newest posts that have any mention
        cand = SpacePost.objects.filter(space=space).exclude(mentions=[]).order_by("-id").values_list("id", "mentions")[:500]
        qs = qs.filter(id__in=[i for i, ms in cand if any(x.get("id") == m.user_id for x in ms)])
    if params.get("topic"):
        try:
            qs = qs.filter(topic_id=int(params["topic"]))
        except ValueError:
            raise ApiError("Invalid topic.")
    if params.get("saved") == "1":
        qs = qs.filter(saves__user=m.user)
    t = params.get("type")
    if t == "event":
        qs = qs.filter(event__isnull=False)
    elif t == "media":
        qs = qs.exclude(media_ids=[])
    return qs


def library(space, kinds):
    """Photos, videos and files that members can see, newest first."""
    out = []
    for p in space.posts.exclude(media_ids=[]).order_by("-id")[:300]:
        for md in pkit.media_for(p.media_ids):
            if md["kind"] in kinds:
                out.append({**md, "post_id": p.id, "created_at": iso(p.created_at)})
    return out[:200]


# ------------------------------------------------------------------ insights, export, retention
def insights(space):
    now = timezone.now()
    since = now - timedelta(days=30)
    posts = list(space.posts.order_by("-id")[:200])
    ids = [p.id for p in posts]
    views = dict(PostView.objects.filter(post_id__in=ids).values_list("post_id").annotate(n=Count("id")))
    reacts = dict(SpaceReaction.objects.filter(post_id__in=ids).values_list("post_id").annotate(n=Count("id")))
    coms = dict(SpaceComment.objects.filter(post_id__in=ids).values_list("post_id").annotate(n=Count("id")))
    rows = [{"id": p.id, "text": snippet(p), "created_at": iso(p.created_at), "views": views.get(p.id, 0),
             "reactions": reacts.get(p.id, 0), "comments": coms.get(p.id, 0)} for p in posts]
    for r in rows:
        r["score"] = r["views"] + 3 * r["reactions"] + 5 * r["comments"]
    daily = {}
    for d in SpaceMember.objects.filter(space=space, joined_at__gte=since).values_list("joined_at", flat=True):
        k = d.date().isoformat()
        daily[k] = daily.get(k, 0) + 1
    polls = pkit.polls_for("space", ids, None)
    return {
        "members": space.members.count(), "joined_30d": sum(daily.values()), "joins_by_day": daily,
        "posts": len(posts), "views_total": sum(views.values()), "reactions_total": sum(reacts.values()), "comments_total": sum(coms.values()),
        "top_posts": sorted(rows, key=lambda r: -r["score"])[:5],
        "polls": [{"post_id": pid, "question": p["question"], "voters": p["voters"], "options": p["options"]} for pid, p in polls.items()][:10],
        "pending_requests": space.join_requests.filter(status="pending").count(),
        "open_reports": space.reports.filter(status="open").count(),
    }


def export_rows(space):
    out = []
    for p in SpacePost.everything.filter(space=space).select_related("author", "topic").order_by("id"):
        out.append({"id": p.id, "status": p.status, "created_at": iso(p.created_at), "publish_at": iso(p.publish_at),
                    "author": p.author.name if p.author else "", "topic": p.topic.name if p.topic else "", "text": p.text,
                    "media": [m["url"] for m in pkit.media_for(p.media_ids)], "pinned": p.pinned,
                    "comments": [{"name": c.user.name, "text": c.text, "at": iso(c.created_at)} for c in p.comments.select_related("user")]})
    return out


def export_csv(rows):
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["id", "status", "created_at", "author", "topic", "text", "media", "comments"])
    for r in rows:
        w.writerow([r["id"], r["status"], r["created_at"], r["author"], r["topic"], r["text"], " ".join(r["media"]), len(r["comments"])])
    return buf.getvalue()


def purge_old(space=None):
    """Deletes posts older than the space's retention_days (pinned posts are kept)."""
    n = 0
    qs = Space.objects.filter(retention_days__gt=0)
    if space is not None:
        qs = qs.filter(pk=space.pk)
    for s in qs:
        old = SpacePost.objects.filter(space=s, pinned=False, created_at__lt=timezone.now() - timedelta(days=s.retention_days))
        for p in old[:500]:
            for c in p.comments.all():
                pkit.delete_media(c.media_ids)
            pkit.drop_post_extras("space", p.id, p.media_ids)
            p.delete()
            n += 1
    return n


# ------------------------------------------------------------------ settings
def apply_settings(space, d):
    fields = []
    if "category" in d:
        if d["category"] not in CATEGORIES + [""]:
            raise ApiError("Unknown category.")
        space.category = d["category"]; fields.append("category")
    if "join_mode" in d:
        if d["join_mode"] not in ("open", "approval"):
            raise ApiError("join_mode must be open or approval.")
        space.join_mode = d["join_mode"]; fields.append("join_mode")
    for key, limit in (("join_question", 200), ("welcome", 1000), ("rules", 2000)):
        if key in d:
            if not isinstance(d[key], str) or len(d[key]) > limit:
                raise ApiError(f"{key} must be at most {limit} characters.")
            setattr(space, key, d[key].strip()); fields.append(key)
    if "slow_mode_seconds" in d:
        v = d["slow_mode_seconds"]
        if isinstance(v, bool) or not isinstance(v, int) or not 0 <= v <= 3600:
            raise ApiError("slow_mode_seconds must be 0 to 3600.")
        space.slow_mode_seconds = v; fields.append("slow_mode_seconds")
    if "retention_days" in d:
        v = d["retention_days"]
        if isinstance(v, bool) or not isinstance(v, int) or not (v == 0 or 1 <= v <= 3650):
            raise ApiError("retention_days must be 0 (keep forever) or 1 to 3650.")
        space.retention_days = v; fields.append("retention_days")
    if "banned_words" in d:
        w = d["banned_words"]
        if not isinstance(w, list) or len(w) > 100 or any(not isinstance(x, str) or not x.strip() or len(x) > 40 for x in w):
            raise ApiError("banned_words must be a list of up to 100 short words.")
        space.banned_words = sorted({x.strip().lower() for x in w}); fields.append("banned_words")
    if "archived" in d:
        space.archived = bool(d["archived"]); fields.append("archived")
    return fields


def trending_score(space):
    week = timezone.now() - timedelta(days=7)
    return (SpacePost.objects.filter(space=space, created_at__gte=week).count() * 2
            + SpaceReaction.objects.filter(post__space=space, post__created_at__gte=week).count()
            + space.members.count() * 0.1)
