from django.conf import settings
"""Plain-dict serializers shared by REST views and WebSocket consumers."""
from django.db.models import Q
from rest_framework.exceptions import APIException

from .models import Block, Contact
from .utils import iso


class ApiError(APIException):
    """Raise anywhere to produce `{"detail": msg}` with the given status."""

    status_code = 400

    def __init__(self, detail, status=400, **extra):
        super().__init__(detail)
        self.status_code = status
        self.extra = extra


def contact_ids(user_id) -> set:
    return set(Contact.objects.filter(owner_id=user_id).values_list("contact_id", flat=True))


def is_blocked_between(a_id, b_id) -> bool:
    return Block.objects.filter(
        Q(blocker_id=a_id, blocked_id=b_id) | Q(blocker_id=b_id, blocked_id=a_id)
    ).exists()


def user_public(user, viewer_id=None, contacts=None, include_email=False):
    """<UserPublic>. `contacts` = precomputed set of the viewer's contact ids."""
    if contacts is None:
        contacts = contact_ids(viewer_id) if viewer_id else set()
    is_contact = user.id in contacts
    data = {
        "id": user.id,
        "name": user.name,
        "avatar_url": user.avatar_url,
        "about": user.about,
        "is_contact": is_contact,
    }
    if is_contact or include_email:
        data["email"] = user.email
    # Contacts also see the phone number, unless the user chose to hide it from everyone.
    if is_contact and user.phone and user.get_privacy().get("find_by_phone") != "nobody":
        data["phone"] = user.phone
    return data


def me_payload(user):
    return {
        "id": user.id,
        "email": user.email,
        "name": user.name,
        "phone": user.phone,
        "phone_prompt_done": user.phone_prompt_done,
        "name_prompt_done": user.name_prompt_done,
        "phone_verified": user.phone_verified_at is not None,
        "phone_required": settings.PHONE_VERIFICATION_REQUIRED,
        "about": user.about,
        "avatar_url": user.avatar_url,
        "privacy": user.get_privacy(),
        "plan": user.effective_plan,
        "limits": user.limits,
        "created_at": iso(user.created_at),
    }
