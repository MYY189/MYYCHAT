import uuid

from django.conf import settings
from django.core.files.base import ContentFile
from django.db import transaction
from django.db.models import Count, Max
from django.utils import timezone
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from accounts.models import User
from accounts.serializers import ApiError, contact_ids, is_blocked_between

from . import features, groups, services
from .models import Attachment, Conversation, ConversationMember, Message, Pin


def _data(request):
    return request.data if isinstance(request.data, dict) else {}


def _int(v):
    return v if isinstance(v, int) and not isinstance(v, bool) else None


def _valid_wrapped(entry):
    return (
        isinstance(entry, dict)
        and all(isinstance(entry.get(k), str) and entry.get(k) and len(entry[k]) < 4096 for k in ("nonce", "ciphertext", "sender_public_key"))
    )


def _clean_wrapped(entry):
    return {k: entry[k] for k in ("nonce", "ciphertext", "sender_public_key")}


def convs_qs_refresh(user):
    return Conversation.objects.filter(members__user=user).distinct().order_by("-updated_at", "-id")


class ConversationListView(APIView):
    def get(self, request):
        user = request.user
        contacts = contact_ids(user.id)
        convs = (
            Conversation.objects.filter(members__user=user)
            .distinct()
            .order_by("-updated_at", "-id")
        )
        convs = list(convs)
        # lazy delivery of due scheduled messages (also done by `send_scheduled_messages`)
        ev = groups.deliver_due_scheduled([c.id for c in convs])
        if ev:
            services.dispatch(ev)
            convs = list(convs_qs_refresh(user))
        pin_counts = dict(
            Pin.objects.filter(conversation__in=convs).values_list("conversation_id").annotate(c=Count("id")).values_list("conversation_id", "c")
        )
        return Response([services.serialize_conversation(c, user, contacts=contacts, pin_counts=pin_counts) for c in convs])

    def post(self, request):
        user = request.user
        data = _data(request)
        ctype = data.get("type")
        if ctype == "direct":
            uid = _int(data.get("user_id"))
            if uid is None:
                raise ApiError("user_id is required.", 400)
            if uid == user.id:
                raise ApiError("You cannot chat with yourself.", 400)
            target = User.objects.filter(pk=uid, is_active=True).first()
            if target is None:
                raise ApiError("User not found.", 404)
            if is_blocked_between(user.id, uid):
                raise ApiError("You cannot message this user.", 400)
            conv, created = services.get_or_create_direct(user, target)
            return Response(services.serialize_conversation(conv, user), status=201 if created else 200)
        if ctype == "group":
            return self._create_group(request, user, data)
        raise ApiError("type must be 'direct' or 'group'.", 400)

    def _create_group(self, request, user, data):
        name = data.get("name")
        if not isinstance(name, str) or not name.strip() or len(name.strip()) > 100:
            raise ApiError("Group name must be 1-100 characters.", 400)
        ids = data.get("member_ids")
        if not isinstance(ids, list) or not all(_int(i) is not None for i in ids):
            raise ApiError("member_ids must be a list of user ids.", 400)
        ids = list(dict.fromkeys(i for i in ids if i != user.id))
        if not ids:
            raise ApiError("Add at least one member.", 400)
        if len(ids) + 1 > services.MAX_GROUP_SIZE:
            raise ApiError("Group is too large.", 400)
        users = {u.id: u for u in User.objects.filter(pk__in=ids, is_active=True)}
        if len(users) != len(ids):
            raise ApiError("One or more users do not exist.", 400)
        for i in ids:
            if is_blocked_between(user.id, i):
                raise ApiError("You cannot add one or more of these users.", 400)
        wk = data.get("wrapped_keys")
        if not isinstance(wk, dict):
            raise ApiError("wrapped_keys is required.", 400)
        keys = {}
        for uid in [user.id] + ids:
            entry = wk.get(str(uid))
            if not _valid_wrapped(entry):
                raise ApiError(f"wrapped_keys missing or invalid for user {uid}.", 400)
            keys[uid] = {"1": _clean_wrapped(entry)}
        with transaction.atomic():
            conv = Conversation.objects.create(type=Conversation.GROUP, name=name.strip(), created_by=user)
            ConversationMember.objects.create(conversation=conv, user=user, role="admin", wrapped_keys=keys[user.id])
            for i in ids:
                ConversationMember.objects.create(conversation=conv, user=users[i], wrapped_keys=keys[i])
        services.dispatch(services.conversation_events(conv, only_user_ids=set(ids)))
        return Response(services.serialize_conversation(conv, user), status=201)


class ConversationDetailView(APIView):
    def get(self, request, pk):
        member = services.get_member(request.user, pk)
        return Response(services.serialize_conversation(member.conversation, request.user))

    def patch(self, request, pk):
        user = request.user
        data = _data(request)
        member = services.get_member(user, pk)
        conv = member.conversation
        events = None
        if "name" in data:
            if conv.type != Conversation.GROUP:
                raise ApiError("Only groups have a name.", 400)
            if member.role != "admin":
                raise ApiError("Only admins can rename the group.", 403)
            name = data["name"]
            if not isinstance(name, str) or not name.strip() or len(name.strip()) > 100:
                raise ApiError("Group name must be 1-100 characters.", 400)
            if conv.name != name.strip():
                groups.log(conv, user, "settings_changed", detail="name")
            conv.name = name.strip()
            conv.save(update_fields=["name"])
            events = "all"
        if "announce_only" in data:
            if conv.type != Conversation.GROUP or member.role != "admin":
                raise ApiError("Only group admins can change this.", 403)
            if not isinstance(data["announce_only"], bool):
                raise ApiError("announce_only must be a boolean.", 400)
            if conv.announce_only != data["announce_only"]:
                groups.log(conv, user, "settings_changed", detail=f"announce_only={data['announce_only']}")
            conv.announce_only = data["announce_only"]
            conv.save(update_fields=["announce_only"])
            events = "all"
        if groups.apply_settings(conv, member, data):
            events = "all"
        flags = []
        for f in ("muted", "pinned", "archived"):
            if f in data:
                if not isinstance(data[f], bool):
                    raise ApiError(f"{f} must be a boolean.", 400)
                setattr(member, f, data[f])
                flags.append(f)
        if flags:
            member.save(update_fields=flags)
            events = events or "self"
        if events == "all":
            services.dispatch(services.conversation_events(conv))
        elif events == "self":
            services.dispatch(services.conversation_events(conv, only_user_ids={user.id}))
        return Response(services.serialize_conversation(conv, user))


class MembersView(APIView):
    def post(self, request, pk):
        user = request.user
        data = _data(request)
        member = services.get_member(user, pk)
        conv = member.conversation
        if conv.type != Conversation.GROUP:
            raise ApiError("Cannot add members to a direct chat.", 400)
        if member.role != "admin":
            raise ApiError("Only admins can add members.", 403)
        uid = _int(data.get("user_id"))
        target = User.objects.filter(pk=uid, is_active=True).first() if uid is not None else None
        if target is None:
            raise ApiError("User not found.", 404)
        if conv.members.filter(user=target).exists():
            raise ApiError("Already a member.", 400)
        if is_blocked_between(user.id, target.id):
            raise ApiError("You cannot add this user.", 400)
        if conv.members.count() >= services.MAX_GROUP_SIZE:
            raise ApiError("Group is full.", 400)
        wk = data.get("wrapped_keys")
        entry = wk.get(str(conv.key_version)) if isinstance(wk, dict) else None
        if not _valid_wrapped(entry):
            raise ApiError(f"wrapped_keys['{conv.key_version}'] is required.", 400)
        ConversationMember.objects.create(
            conversation=conv, user=target, wrapped_keys={str(conv.key_version): _clean_wrapped(entry)}
        )
        groups.log(conv, user, "member_added", target_id=target.id)
        events = services.conversation_events(conv)
        services.dispatch(events)
        return Response(services.serialize_conversation(conv, user), status=201)


class MemberDetailView(APIView):
    def patch(self, request, pk, user_id):
        """Role (admin only) and moderation mute (admin/moderator): {"role"} and/or {"muted_until": iso|null}."""
        member = groups.group_member(request.user, pk, staff=True)
        conv = member.conversation
        groups.set_member(request.user, conv, user_id, _data(request))
        services.dispatch(services.conversation_events(conv))
        return Response(services.serialize_conversation(conv, request.user))

    def delete(self, request, pk, user_id):
        user = request.user
        data = _data(request)
        member = services.get_member(user, pk)
        conv = member.conversation
        if conv.type != Conversation.GROUP:
            raise ApiError("Cannot remove members from a direct chat.", 400)
        target = conv.members.filter(user_id=user_id).first()
        if user_id != user.id and member.role not in services.STAFF_ROLES:
            raise ApiError("Only admins and moderators can remove members.", 403)
        if target is None:
            raise ApiError("Member not found.", 404)
        if not groups.can_remove(member, target.role, user_id == user.id):
            raise ApiError("Moderators can only remove regular members.", 403)
        remaining_ids = list(conv.members.exclude(user_id=user_id).values_list("user_id", flat=True))

        new_version, new_keys = None, {}
        if "key_version" in data or "wrapped_keys" in data:
            new_version = data.get("key_version")
            wk = data.get("wrapped_keys")
            if new_version != conv.key_version + 1 or isinstance(new_version, bool):
                raise ApiError(f"key_version must be {conv.key_version + 1}.", 400)
            if not isinstance(wk, dict):
                raise ApiError("wrapped_keys is required for rotation.", 400)
            for rid in remaining_ids:
                if not _valid_wrapped(wk.get(str(rid))):
                    raise ApiError(f"wrapped_keys missing or invalid for user {rid}.", 400)
                new_keys[rid] = _clean_wrapped(wk[str(rid)])

        with transaction.atomic():
            if user_id != user.id:
                groups.log(conv, user, "member_removed", target_id=user_id)
            groups.drop_member_data(user_id, conv.id)
            target.delete()
            if not remaining_ids:
                conv.delete()
                return Response(status=204)
            if not conv.members.filter(role="admin").exists():
                oldest = conv.members.order_by("joined_at", "id").first()
                oldest.role = "admin"
                oldest.save(update_fields=["role"])
            if new_version:
                conv.key_version = new_version
                conv.save(update_fields=["key_version"])
                for m in conv.members.all():
                    keys = dict(m.wrapped_keys or {})
                    keys[str(new_version)] = new_keys[m.user_id]
                    m.wrapped_keys = keys
                    m.save(update_fields=["wrapped_keys"])
        events = services.conversation_events(conv)
        events.append((user_id, {"type": "conversation.removed", "conversation_id": conv.id}, False))
        events += features.on_member_removed(user_id, conv.id)
        services.dispatch(events)
        return Response(status=204)


class MessageListView(APIView):
    def get(self, request, pk):
        member = services.get_member(request.user, pk)
        conv = member.conversation
        ev = groups.deliver_due_scheduled([conv.id])
        if ev:
            services.dispatch(ev)
        try:
            limit = max(1, min(int(request.query_params.get("limit", 50)), 100))
            before = request.query_params.get("before")
            before = int(before) if before not in (None, "") else None
        except ValueError:
            raise ApiError("limit and before must be integers.", 400)
        qs = features.filtered_messages(services.visible_messages(conv, member), request.query_params)
        qs = qs.select_related("attachment")
        if before is not None:
            qs = qs.filter(id__lt=before)
        rows = list(qs.order_by("-id")[: limit + 1])
        has_more = len(rows) > limit
        rows = rows[:limit][::-1]
        return Response({"results": services.serialize_messages(rows, request.user.id), "has_more": has_more})

    def post(self, request, pk):
        msg, events, created = services.create_message(request.user, pk, _data(request))
        services.dispatch(events)
        return Response(msg.ack_payload, status=201)


class ClearChatView(APIView):
    def post(self, request, pk):
        services.clear_chat(request.user, pk)
        return Response(status=204)


class ReadView(APIView):
    def post(self, request, pk):
        events = services.mark_read(request.user, pk, _data(request).get("message_id"))
        services.dispatch(events)
        return Response(status=204)


class MessageDetailView(APIView):
    def delete(self, request, pk):
        events = services.delete_message(request.user, pk)
        services.dispatch(events)
        return Response(status=204)

    def patch(self, request, pk):
        msg, events = services.edit_message(request.user, pk, _data(request))
        services.dispatch(events)
        return Response(services.serialize_message(msg, request.user.id))


class AttachmentView(APIView):
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "upload"

    def post(self, request):
        f = request.FILES.get("file")
        if f is None:
            raise ApiError("file is required.", 400)
        if f.size > settings.MAX_ATTACHMENT_BYTES:
            raise ApiError("File is too large (25MB max).", 400)
        if f.size == 0:
            raise ApiError("File is empty.", 400)
        att = Attachment(uploader=request.user, size=f.size)
        att.file.save(uuid.uuid4().hex + ".bin", ContentFile(f.read()), save=False)
        att.save()
        return Response(
            {"id": att.id, "url": att.file.url, "size": att.size, "mime": Attachment.mime}, status=201
        )


class ConversationImageView(APIView):
    """Group admins set or remove the group photo (avatar) and banner."""
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "upload"

    def _admin(self, request, pk, kind):
        if kind not in ("avatar", "banner"):
            raise ApiError("Unknown image type.", 404)
        member = services.get_member(request.user, pk)
        conv = member.conversation
        if conv.type != Conversation.GROUP:
            raise ApiError("Only groups have a photo.", 400)
        if member.role != "admin":
            raise ApiError("Only group admins can change the photo.", 403)
        return conv

    def post(self, request, pk, kind):
        from accounts.images import read_image, store
        conv = self._admin(request, pk, kind)
        ext, data = read_image(request, 4 * 1024 * 1024 if kind == "banner" else 2 * 1024 * 1024, "Banner" if kind == "banner" else "Photo")
        store(getattr(conv, kind), ext, data)
        conv.save(update_fields=[kind])
        groups.log(conv, request.user, "settings_changed", detail=kind)
        services.dispatch(services.conversation_events(conv))
        return Response(services.serialize_conversation(conv, request.user))

    def delete(self, request, pk, kind):
        conv = self._admin(request, pk, kind)
        f = getattr(conv, kind)
        if f:
            f.delete(save=False)
            conv.save(update_fields=[kind])
            services.dispatch(services.conversation_events(conv))
        return Response(services.serialize_conversation(conv, request.user))
