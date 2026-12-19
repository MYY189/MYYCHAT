"""Main WebSocket `/ws/`: presence, messaging, typing, read receipts, 1-to-1 call signaling."""
import asyncio
import logging

from channels.db import database_sync_to_async
from django.conf import settings
from channels.generic.websocket import AsyncJsonWebsocketConsumer

from accounts.serializers import ApiError
from accounts.utils import iso

from . import features, presence, services
from .models import ConversationMember

logger = logging.getLogger(__name__)

CALL_TYPES = {
    "call.invite", "call.accept", "call.reject", "call.offer", "call.answer",
    "call.ice", "call.end", "call.media", "call.whiteboard", "call.group",
}
CALL_FIELDS = ("call_id", "video", "sdp", "candidate", "audio", "screen", "action", "stroke", "id", "code", "title", "busy", "reason")


class MainConsumer(AsyncJsonWebsocketConsumer):
    user = None
    group = None
    _reminder_task = None

    async def connect(self):
        user = self.scope.get("user")
        if user is None or not getattr(user, "is_authenticated", False):
            await self.close(code=4401)
            return
        self.user = user
        self.group = f"user_{user.id}"
        await self.channel_layer.group_add(self.group, self.channel_name)
        await self.accept()
        self._reminder_task = asyncio.ensure_future(self._reminder_loop())
        count = await database_sync_to_async(presence.connect)(user.id)
        events = await database_sync_to_async(services.deliver_pending)(user)
        await services.adispatch(events)
        snapshot = await database_sync_to_async(presence.snapshot_for)(user.id)
        for frame in snapshot:
            await self.send_json(frame)
        if count == 1:
            await self._broadcast_presence(True)

    async def disconnect(self, code):
        if self.user is None:
            return
        if self._reminder_task is not None:
            self._reminder_task.cancel()
            self._reminder_task = None
        await self.channel_layer.group_discard(self.group, self.channel_name)
        remaining = await database_sync_to_async(presence.disconnect)(self.user.id)
        if remaining == 0:
            payload, recipients = await database_sync_to_async(presence.mark_offline)(self.user.id)
            if payload:
                await services.adispatch([(uid, payload, False) for uid in recipients])

    async def check_reminders(self):
        """Fire this user's due reminders (exactly once across tabs: atomic UPDATE in the service)."""
        extra = []
        events = await database_sync_to_async(features.fire_due_reminders)(self.user.id, extra)
        await services.adispatch(events + extra)
        await services.adispatch(await database_sync_to_async(self._soon_events)())

    def _soon_events(self):
        """Meetings that start within 15 minutes (notification rows are deduped, so this is cheap to repeat)."""
        from notifications import jobs

        out = []
        jobs.meetings_soon(self.user.id, collect=out)
        return out

    async def _reminder_loop(self):
        while True:
            try:
                await self.check_reminders()
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("reminder check failed")
            await asyncio.sleep(max(0.05, float(settings.REMINDER_POLL_SECONDS)))

    async def _broadcast_presence(self, online):
        def build():
            payload = presence.presence_payload(self.user, online)
            return payload, presence.interested_user_ids(self.user.id)

        payload, recipients = await database_sync_to_async(build)()
        await services.adispatch([(uid, payload, False) for uid in recipients])

    # channel-layer handler for {"type": "ws.event"}
    async def ws_event(self, event):
        if event.get("exclude_channel") == self.channel_name:
            return
        await self.send_json(event["payload"])

    async def receive_json(self, content, **kwargs):
        if not isinstance(content, dict):
            return await self._error("Invalid frame.")
        kind = content.get("type")
        try:
            if kind == "ping":
                await self.send_json({"type": "pong"})
            elif kind == "message.send":
                await self._message_send(content)
            elif kind == "typing":
                await self._typing(content)
            elif kind == "message.read":
                events = await database_sync_to_async(services.mark_read)(
                    self.user, content.get("conversation_id"), content.get("message_id")
                )
                await services.adispatch(events)
            elif kind in CALL_TYPES:
                await self._call(kind, content)
            else:
                await self._error("Unknown frame type.")
        except ApiError as e:
            await self._error(str(e.detail))
        except Exception:
            logger.exception("ws error")
            await self._error("Internal error.")

    async def _error(self, detail):
        await self.send_json({"type": "error", "detail": detail})

    async def _message_send(self, content):
        cid = content.get("conversation_id")
        if not isinstance(cid, int) or isinstance(cid, bool):
            raise ApiError("conversation_id required.")
        msg, events, created = await database_sync_to_async(services.create_message)(self.user, cid, content)
        await self.send_json(
            {"type": "message.ack", "client_id": msg.client_id, "message": msg.ack_payload}
        )
        await services.adispatch(events, origin_channel=self.channel_name)

    async def _typing(self, content):
        cid = content.get("conversation_id")
        if not isinstance(cid, int) or isinstance(cid, bool):
            return

        def ids():
            if not ConversationMember.objects.filter(conversation_id=cid, user_id=self.user.id).exists():
                return []
            return list(
                ConversationMember.objects.filter(conversation_id=cid).exclude(user_id=self.user.id).values_list("user_id", flat=True)
            )

        uids = await database_sync_to_async(ids)()
        payload = {"type": "typing", "conversation_id": cid, "user_id": self.user.id, "is_typing": bool(content.get("is_typing"))}
        await services.adispatch([(u, payload, False) for u in uids])

    async def _call(self, kind, content):
        to = content.get("to_user_id")
        call_id = content.get("call_id")
        if not isinstance(to, int) or isinstance(to, bool) or not isinstance(call_id, str) or not call_id:
            raise ApiError("to_user_id and call_id are required.")
        invite = kind in ("call.invite", "call.group")
        allowed = await database_sync_to_async(services.can_interact)(self.user.id, to)
        if not allowed:
            if invite:
                if kind == "call.invite":
                    await self._log_call(kind, to, call_id, content, unavailable="blocked")
                await self._unavailable(call_id, to, kind, "blocked")
                return
            raise ApiError("You cannot call this user.")
        if kind == "call.group":
            code = content.get("code")
            if not isinstance(code, str) or not await database_sync_to_async(services.is_meeting_member)(self.user.id, code):
                raise ApiError("You can only invite people to a meeting you are in.")
            content = {**content, "title": str(content.get("title") or "")[:100]}
        if invite and not await database_sync_to_async(presence.is_online)(to):
            if kind == "call.invite":
                await self._log_call(kind, to, call_id, content, unavailable="offline")
            await self._unavailable(call_id, to, kind, "offline")
            return
        if kind in ("call.invite", "call.accept", "call.reject", "call.end"):
            await self._log_call(kind, to, call_id, content)
        frame = {k: content[k] for k in CALL_FIELDS if k in content}
        frame.update({"type": kind, "from_user_id": self.user.id, "from_name": self.user.name})
        await services.adispatch([(to, frame, False)])

    async def _log_call(self, kind, to, call_id, content, unavailable=None):
        """Persist 1:1 call metadata (who, when, outcome). Best effort: a logging problem never breaks a call."""
        from notifications import calls

        def work():
            if kind == "call.invite":
                return calls.on_invite(self.user, to, call_id, bool(content.get("video")), unavailable)
            return calls.on_signal(self.user, kind, to, call_id, content)

        try:
            await services.adispatch(await database_sync_to_async(work)())
        except Exception:
            logger.exception("call log failed")

    async def _unavailable(self, call_id, to, kind, reason):
        """Tell the caller the other person cannot be rung: offline (not connected right now) or not allowed."""
        await self.send_json({"type": "call.unavailable", "call_id": call_id, "to_user_id": to,
                              "reason": reason, "group": kind == "call.group"})
