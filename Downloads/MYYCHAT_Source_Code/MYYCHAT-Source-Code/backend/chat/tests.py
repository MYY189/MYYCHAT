from channels.db import database_sync_to_async
from channels.routing import URLRouter
from channels.testing import WebsocketCommunicator
from django.core.cache import cache
from django.test import TransactionTestCase

from accounts.authentication import make_access_token
from accounts.models import Contact, User
from accounts.ws_auth import TokenAuthMiddleware

from . import services
from .routing import websocket_urlpatterns

app = TokenAuthMiddleware(URLRouter(websocket_urlpatterns))


async def connect(user, token=None):
    comm = WebsocketCommunicator(app, f"/ws/?token={token or make_access_token(user)}")
    ok, code = await comm.connect()
    return comm, ok, code


async def recv_type(comm, kind, limit=15):
    for _ in range(limit):
        frame = await comm.receive_json_from(timeout=3)
        if frame.get("type") == kind:
            return frame
    raise AssertionError(f"no {kind} frame")


class WSTests(TransactionTestCase):
    def setUp(self):
        cache.clear()
        self.a = User.objects.create_user("a@x.com", name="Alice")
        self.b = User.objects.create_user("b@x.com", name="Bob")
        self.conv, _ = services.get_or_create_direct(self.a, self.b)

    async def test_bad_token_rejected(self):
        comm, ok, code = await connect(None, token="garbage")
        self.assertFalse(ok)
        self.assertEqual(code, 4401)

    async def test_ping(self):
        comm, ok, _ = await connect(self.a)
        self.assertTrue(ok)
        await comm.send_json_to({"type": "ping"})
        await recv_type(comm, "pong")
        await comm.disconnect()

    async def test_message_send_ack_new(self):
        ca, ok, _ = await connect(self.a)
        cb, ok2, _ = await connect(self.b)
        self.assertTrue(ok and ok2)
        await ca.send_json_to({
            "type": "message.send", "conversation_id": self.conv.id, "msg_type": "text",
            "ciphertext": "Y2lwaGVy", "nonce": "bm9uY2U=", "key_version": 1, "client_id": "c-1",
        })
        ack = await recv_type(ca, "message.ack")
        self.assertEqual(ack["client_id"], "c-1")
        self.assertEqual(ack["message"]["sender_id"], self.a.id)
        new_b = await recv_type(cb, "message.new")
        self.assertEqual(new_b["message"]["id"], ack["message"]["id"])
        self.assertEqual(new_b["message"]["ciphertext"], "Y2lwaGVy")
        # sender also gets message.new (other tabs) -- but not on the originating socket
        status = await recv_type(ca, "message.status")
        self.assertEqual(status["user_id"], self.b.id)  # b is online => delivered
        self.assertEqual(status["last_delivered_message_id"], ack["message"]["id"])
        # idempotent resend by client_id
        await ca.send_json_to({
            "type": "message.send", "conversation_id": self.conv.id, "ciphertext": "Y2lwaGVy", "nonce": "bm9uY2U=",
            "key_version": 1, "client_id": "c-1",
        })
        ack2 = await recv_type(ca, "message.ack")
        self.assertEqual(ack2["message"]["id"], ack["message"]["id"])
        # read receipt
        await cb.send_json_to({"type": "message.read", "conversation_id": self.conv.id, "message_id": ack["message"]["id"]})
        st = await recv_type(ca, "message.status")
        self.assertEqual(st["last_read_message_id"], ack["message"]["id"])
        await ca.disconnect()
        await cb.disconnect()

    async def test_second_tab_gets_message_new(self):
        a1, _, _ = await connect(self.a)
        a2, _, _ = await connect(self.a)
        await a1.send_json_to({
            "type": "message.send", "conversation_id": self.conv.id, "ciphertext": "x", "nonce": "n", "client_id": "z"})
        await recv_type(a1, "message.ack")
        new = await recv_type(a2, "message.new")
        self.assertEqual(new["message"]["client_id"], "z")
        await a1.disconnect()
        await a2.disconnect()

    async def test_delivered_on_connect(self):
        ca, _, _ = await connect(self.a)
        await ca.send_json_to({
            "type": "message.send", "conversation_id": self.conv.id, "ciphertext": "x", "nonce": "n", "client_id": "q"})
        ack = await recv_type(ca, "message.ack")
        cb, _, _ = await connect(self.b)
        st = await recv_type(ca, "message.status")
        self.assertEqual(st["last_delivered_message_id"], ack["message"]["id"])
        await ca.disconnect()
        await cb.disconnect()

    async def test_non_member_cannot_send(self):
        c = await database_sync_to_async(User.objects.create_user)("c@x.com")
        cc, _, _ = await connect(c)
        await cc.send_json_to({
            "type": "message.send", "conversation_id": self.conv.id, "ciphertext": "x", "nonce": "n"})
        err = await recv_type(cc, "error")
        self.assertTrue(err["detail"])
        await cc.disconnect()

    async def test_typing_and_presence(self):
        cb, _, _ = await connect(self.b)
        ca, _, _ = await connect(self.a)
        pres = await recv_type(cb, "presence")
        self.assertEqual((pres["user_id"], pres["online"]), (self.a.id, True))
        await ca.send_json_to({"type": "typing", "conversation_id": self.conv.id, "is_typing": True})
        t = await recv_type(cb, "typing")
        self.assertTrue(t["is_typing"])
        await ca.disconnect()
        off = await recv_type(cb, "presence")
        self.assertFalse(off["online"])
        await cb.disconnect()

    async def test_call_relay_and_unavailable(self):
        # B offline: invite => unavailable
        ca, _, _ = await connect(self.a)
        await ca.send_json_to({"type": "call.invite", "to_user_id": self.b.id, "call_id": "k1", "video": True})
        un = await recv_type(ca, "call.unavailable")
        self.assertEqual(un["call_id"], "k1")
        cb, _, _ = await connect(self.b)
        await ca.send_json_to({"type": "call.invite", "to_user_id": self.b.id, "call_id": "k2", "video": True})
        inv = await recv_type(cb, "call.invite")
        self.assertEqual((inv["from_user_id"], inv["from_name"], inv["video"]), (self.a.id, "Alice", True))
        await cb.send_json_to({"type": "call.accept", "to_user_id": self.a.id, "call_id": "k2"})
        await recv_type(ca, "call.accept")
        await ca.disconnect()
        await cb.disconnect()

    async def test_offline_reply_says_who_and_why(self):
        ca, _, _ = await connect(self.a)
        await ca.send_json_to({"type": "call.invite", "to_user_id": self.b.id, "call_id": "k9", "video": False})
        un = await recv_type(ca, "call.unavailable")
        self.assertEqual((un["to_user_id"], un["reason"], un["group"]), (self.b.id, "offline", False))
        await ca.disconnect()

    async def test_group_call_invite(self):
        from meetings import services as msvc

        def mk():
            m = msvc.create_meeting(self.a, {"title": "Quick call"})
            msvc.join_meeting(self.a, m.code)
            return m

        m = await database_sync_to_async(mk)()
        ca, _, _ = await connect(self.a)
        # invitee offline => unavailable (group), nothing delivered
        await ca.send_json_to({"type": "call.group", "to_user_id": self.b.id, "call_id": "g1", "code": m.code, "title": "Quick call"})
        un = await recv_type(ca, "call.unavailable")
        self.assertEqual((un["group"], un["reason"], un["to_user_id"]), (True, "offline", self.b.id))
        cb, _, _ = await connect(self.b)
        await ca.send_json_to({"type": "call.group", "to_user_id": self.b.id, "call_id": "g2", "code": m.code, "title": "Quick call"})
        inv = await recv_type(cb, "call.group")
        self.assertEqual((inv["code"], inv["title"], inv["from_user_id"], inv["from_name"]), (m.code, "Quick call", self.a.id, "Alice"))
        # a person who is not in the meeting cannot invite others to it
        await cb.send_json_to({"type": "call.group", "to_user_id": self.a.id, "call_id": "g3", "code": m.code})
        self.assertIn("meeting you are in", (await recv_type(cb, "error"))["detail"])
        await cb.send_json_to({"type": "call.group", "to_user_id": self.a.id, "call_id": "g4", "code": "zzz-zzzz-zzz"})
        await recv_type(cb, "error")
        await ca.disconnect()
        await cb.disconnect()

    async def test_call_denied_when_unrelated_or_blocked(self):
        c = await database_sync_to_async(User.objects.create_user)("c@x.com", name="Carl")
        cc, _, _ = await connect(c)
        cb, _, _ = await connect(self.b)
        await cc.send_json_to({"type": "call.invite", "to_user_id": self.b.id, "call_id": "k"})
        await recv_type(cc, "call.unavailable")
        # contacts may call
        await database_sync_to_async(Contact.objects.create)(owner=c, contact=self.b)
        await cc.send_json_to({"type": "call.invite", "to_user_id": self.b.id, "call_id": "k3"})
        await recv_type(cb, "call.invite")
        # block => no relay
        from accounts.models import Block
        await database_sync_to_async(Block.objects.create)(blocker=self.b, blocked=c)
        await cc.send_json_to({"type": "call.offer", "to_user_id": self.b.id, "call_id": "k3", "sdp": "s"})
        await recv_type(cc, "error")
        await cc.disconnect()
        await cb.disconnect()
