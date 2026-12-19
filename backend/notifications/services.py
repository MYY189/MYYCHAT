"""notify(): the one way to create a unified notification.

Rules: never notify yourself, never across a block (either direction), never twice for the same (user, kind, ref).
Texts are built from names and titles only; never pass message plaintext (chats are end-to-end encrypted)."""
from django.db import IntegrityError, transaction
from django.db.models import Q
from django.utils import timezone

from accounts.models import Block
from accounts.utils import iso

from .models import Notification

KINDS = {k for k, _ in Notification.KINDS}
PAGE = 30


def blocked(a_id, b_id):
    return Block.objects.filter(Q(blocker_id=a_id, blocked_id=b_id) | Q(blocker_id=b_id, blocked_id=a_id)).exists()


def clip(text, n):
    t = " ".join(str(text or "").split())
    return t if len(t) <= n else t[: n - 1].rstrip() + "…"


def unread_count(user_id):
    return Notification.objects.filter(user_id=user_id, read_at__isnull=True).count()


def serialize(n):
    actor = n.actor
    return {
        "id": n.id, "kind": n.kind, "title": n.title, "body": n.body, "link": n.link, "ref": n.ref,
        "actor": {"id": actor.id, "name": actor.name, "avatar_url": actor.avatar_url} if actor else None,
        "created_at": iso(n.created_at), "read_at": iso(n.read_at),
    }


def push_event(n):
    return (n.user_id, {"type": "notification.new", "notification": serialize(n), "unread": unread_count(n.user_id)}, False)


def notify(user, kind, title, body="", link="", ref="", actor=None, collect=None):
    """Create (and push live) one notification. Returns the row, or None when skipped.
    `collect`: pass a list to receive the websocket event instead of sending it now (for async callers)."""
    user_id = getattr(user, "id", user)
    actor_id = getattr(actor, "id", actor)
    if kind not in KINDS or not user_id:
        return None
    if actor_id and (actor_id == user_id or blocked(actor_id, user_id)):
        return None
    ref = str(ref or "")[:100]
    if ref and Notification.objects.filter(user_id=user_id, kind=kind, ref=ref).exists():
        return None
    try:
        with transaction.atomic():
            n = Notification.objects.create(
                user_id=user_id, kind=kind, title=clip(title, 160), body=clip(body, 240),
                link=str(link or "")[:200], ref=ref, actor_id=actor_id or None,
            )
    except IntegrityError:
        return None
    ev = push_event(n)
    if collect is not None:
        collect.append(ev)
    else:
        from chat.services import dispatch

        dispatch([ev])
    return n


def list_for(user, kind=None, before=None, limit=PAGE, unread=False):
    qs = Notification.objects.filter(user=user).select_related("actor")
    if kind:
        qs = qs.filter(kind=kind)
    if unread:
        qs = qs.filter(read_at__isnull=True)
    if before:
        qs = qs.filter(id__lt=before)
    rows = list(qs.order_by("-id")[:limit])
    return rows, (rows[-1].id if len(rows) == limit else None)


def counts(user_id):
    """Unread per kind, for the filter chips."""
    from django.db.models import Count

    return dict(Notification.objects.filter(user_id=user_id, read_at__isnull=True).values_list("kind").annotate(n=Count("id")))


RETENTION_DAYS = 60


def cleanup(days=RETENTION_DAYS):
    from datetime import timedelta

    return Notification.objects.filter(created_at__lt=timezone.now() - timedelta(days=days)).delete()[0]


def mark_read(user, ids=None, everything=False):
    qs = Notification.objects.filter(user=user, read_at__isnull=True)
    if not everything:
        qs = qs.filter(id__in=ids or [])
    qs.update(read_at=timezone.now())
    return unread_count(user.id)
