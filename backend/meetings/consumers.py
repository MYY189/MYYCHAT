"""Meeting WebSocket `/ws/meeting/<code>/`: attendance sessions, hands, host controls, waiting room,
in-meeting chat, whiteboard and WebRTC signal relay."""
import logging

from channels.db import database_sync_to_async as db
from channels.generic.websocket import AsyncJsonWebsocketConsumer

from accounts.serializers import ApiError

from . import services as svc

logger = logging.getLogger(__name__)
SIGNAL_KINDS = {"offer", "answer", "ice"}


class MeetingConsumer(AsyncJsonWebsocketConsumer):
    user = None
    joined = False
    waiting = False
    session_id = None

    async def connect(self):
        user = self.scope.get("user")
        self.code = self.scope["url_route"]["kwargs"]["code"]
        if user is None or not getattr(user, "is_authenticated", False):
            await self.close(code=4401)
            return
        self.user = user
        info = await db(svc.connect_check)(self.code, user)
        if info is None:
            await self.close(code=4403)
            return
        await self.accept()
        await self.channel_layer.group_add(svc.g_user(self.code, user.id), self.channel_name)
        self.user_group_added = True
        if info["admitted"]:
            await self._activate()
        else:
            await self._wait()

    async def _wait(self):
        self.waiting = True
        await self.channel_layer.group_add(svc.g_wait(self.code), self.channel_name)
        await db(svc.wait_incr)(self.code, self.user.id)

        def build():
            meeting = svc.get_meeting(self.code)
            p = svc.get_participant(meeting, self.user)
            return svc.build_state(meeting, p), svc.waiting_events(meeting, self.user)

        state, events = await db(build)()
        await self.send_json(state)
        await svc.adispatch(self.code, events)

    async def _activate(self):
        try:
            self.session_id, state, events = await db(svc.open_session)(self.code, self.user)
        except ApiError as e:
            await self.send_json({"type": "error", "detail": str(e.detail)})
            await self.close(code=4403)
            return
        self.joined = True
        await self.channel_layer.group_add(svc.g_all(self.code), self.channel_name)
        await self.send_json(state)
        await svc.adispatch(self.code, events)

    async def disconnect(self, code):
        if self.user is None:
            return
        for g in (svc.g_user(self.code, self.user.id), svc.g_all(self.code), svc.g_wait(self.code)):
            await self.channel_layer.group_discard(g, self.channel_name)
        if self.waiting:
            await db(svc.wait_decr)(self.code, self.user.id)
        if self.session_id is not None:
            events = await db(svc.close_session)(self.code, self.user.id, self.session_id)
            await svc.adispatch(self.code, events)

    # group handler for {"type": "m.event"}
    async def m_event(self, event):
        if event.get("exclude_user") == getattr(self.user, "id", None):
            return
        payload = event["payload"]
        await self.send_json(payload)
        if event.get("activate") and not self.joined and payload.get("type") == "admitted":
            self.waiting = False
            await db(svc.wait_decr)(self.code, self.user.id)
            await self.channel_layer.group_discard(svc.g_wait(self.code), self.channel_name)
            await self._activate()
        if event.get("close"):
            await self.close(code=event["close"])

    async def receive_json(self, content, **kwargs):
        if not isinstance(content, dict) or not isinstance(content.get("type"), str):
            return await self._error("Invalid frame.")
        kind = content["type"]
        if kind == "heartbeat":
            if self.session_id is not None:
                await db(svc.heartbeat)(self.session_id)
            return
        if not self.joined:
            return await self._error("Waiting for the host to admit you.")
        try:
            if kind == "signal":
                await self._signal(content)
            else:
                events = await db(svc.handle_frame)(self.code, self.user, content)
                await svc.adispatch(self.code, events)
        except ApiError as e:
            await self._error(str(e.detail))
        except Exception:
            logger.exception("meeting ws error")
            await self._error("Internal error.")

    async def _error(self, detail):
        await self.send_json({"type": "error", "detail": detail})

    async def _signal(self, content):
        to = content.get("to_user_id")
        if not isinstance(to, int) or isinstance(to, bool) or content.get("kind") not in SIGNAL_KINDS:
            raise ApiError("Invalid signal.")
        if not await db(svc.signal_target_ok)(self.code, self.user, to):
            raise ApiError("User is not in the meeting.")
        payload = {"type": "signal", "from_user_id": self.user.id, "kind": content["kind"], "data": content.get("data")}
        await svc.adispatch(self.code, [svc.ev("user", payload, uid=to)])
