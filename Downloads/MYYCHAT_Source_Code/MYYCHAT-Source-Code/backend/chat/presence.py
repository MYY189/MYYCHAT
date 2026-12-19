"""Multi-tab aware presence. A per-user connection counter lives in the cache
(shared across processes when REDIS_URL is set)."""
from django.db.models import Q
from django.utils import timezone

from accounts.models import Block, Contact, User
from accounts.utils import counter_decr, counter_get, counter_incr, iso

from .models import ConversationMember

PRESENCE_TTL = 3600


def _key(uid):
    return f"presence:{uid}"


def is_online(uid) -> bool:
    return counter_get(_key(uid)) > 0


def connect(uid) -> int:
    return counter_incr(_key(uid), PRESENCE_TTL)


def disconnect(uid) -> int:
    return counter_decr(_key(uid))


def interested_user_ids(uid) -> set:
    """Users who should see `uid`'s presence: contacts (either direction) and conversation partners."""
    ids = set(Contact.objects.filter(owner_id=uid).values_list("contact_id", flat=True))
    ids |= set(Contact.objects.filter(contact_id=uid).values_list("owner_id", flat=True))
    conv_ids = ConversationMember.objects.filter(user_id=uid).values_list("conversation_id", flat=True)
    ids |= set(ConversationMember.objects.filter(conversation_id__in=conv_ids).values_list("user_id", flat=True))
    ids.discard(uid)
    if ids:
        blocked = Block.objects.filter(Q(blocker_id=uid, blocked_id__in=ids) | Q(blocked_id=uid, blocker_id__in=ids))
        for b in blocked:
            ids.discard(b.blocked_id if b.blocker_id == uid else b.blocker_id)
    return ids


def presence_payload(user, online):
    show = user.get_privacy().get("show_last_seen", True)
    ts = timezone.now() if online else user.last_seen
    return {"type": "presence", "user_id": user.id, "online": online, "last_seen": iso(ts) if show and ts else None}


def mark_offline(uid):
    """Update last_seen; return (payload, recipients)."""
    now = timezone.now()
    User.objects.filter(pk=uid).update(last_seen=now)
    user = User.objects.filter(pk=uid).first()
    if user is None:
        return None, set()
    return presence_payload(user, False), interested_user_ids(uid)


def snapshot_for(uid):
    """presence frames for currently-online users interested in `uid` (sent to a fresh socket)."""
    out = []
    ids = [i for i in interested_user_ids(uid) if is_online(i)]
    for u in User.objects.filter(pk__in=ids):
        out.append(presence_payload(u, True))
    return out
