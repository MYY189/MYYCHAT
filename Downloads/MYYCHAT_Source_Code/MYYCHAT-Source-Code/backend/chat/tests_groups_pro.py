"""Groups upgrade: invite links + approval, description/rules, moderator, mute, slow mode,
disappearing messages, scheduled messages, audit log and reports."""
from datetime import timedelta
from io import StringIO

from django.core.cache import cache
from django.core.management import call_command
from django.test import TestCase
from django.utils import timezone

from accounts.models import User

from .models import (
    Conversation, ConversationMember, GroupAuditLog, GroupJoinRequest, Message, MessageReport, ScheduledMessage,
)
from .tests_v2 import api, future, make_group, send

WK = {"nonce": "bg==", "ciphertext": "Yw==", "sender_public_key": "cA=="}


class Base(TestCase):
    def setUp(self):
        cache.clear()
        self.a = User.objects.create_user("a@x.com", name="Alice")
        self.b = User.objects.create_user("b@x.com", name="Bob")
        self.c = User.objects.create_user("c@x.com", name="Carl")
        self.d = User.objects.create_user("d@x.com", name="Dan")
        self.g = make_group(self.a, self.b, self.c)
        self.ca, self.cb, self.cc, self.cd = api(self.a), api(self.b), api(self.c), api(self.d)

    def url(self, tail=""):
        return f"/api/conversations/{self.g.id}/{tail}"

    def role(self, user, role):
        ConversationMember.objects.filter(conversation=self.g, user=user).update(role=role)


class InviteAndJoinTests(Base):
    def test_admin_creates_resets_revokes(self):
        self.assertEqual(self.cb.post(self.url("invite/")).status_code, 403)
        r = self.ca.post(self.url("invite/"))
        self.assertEqual(r.status_code, 201)
        code = r.json()["invite_code"]
        self.assertEqual(self.ca.get(self.url("invite/")).json()["invite_code"], code)
        code2 = self.ca.post(self.url("invite/")).json()["invite_code"]
        self.assertNotEqual(code, code2)
        self.assertEqual(self.cd.get(f"/api/chat/groups/join/{code}/").status_code, 404)
        self.assertEqual(self.ca.delete(self.url("invite/")).status_code, 204)
        self.assertEqual(self.cd.get(f"/api/chat/groups/join/{code2}/").status_code, 404)

    def test_invite_code_visible_only_to_admin(self):
        code = self.ca.post(self.url("invite/")).json()["invite_code"]
        self.assertEqual(self.ca.get(self.url()).json()["invite_code"], code)
        self.assertIsNone(self.cb.get(self.url()).json()["invite_code"])

    def test_preview_and_request_then_approve_with_key(self):
        code = self.ca.post(self.url("invite/")).json()["invite_code"]
        p = self.cd.get(f"/api/chat/groups/join/{code}/").json()
        self.assertEqual((p["name"], p["member_count"], p["join_mode"], p["is_member"]), ("G", 3, "approval", False))
        r = self.cd.post(f"/api/chat/groups/join/{code}/")
        self.assertEqual(r.status_code, 202)
        self.assertEqual(r.json()["status"], "pending")
        self.assertEqual(self.cd.post(f"/api/chat/groups/join/{code}/").status_code, 202)  # idempotent
        self.assertEqual(GroupJoinRequest.objects.count(), 1)
        self.assertFalse(self.g.members.filter(user=self.d).exists())  # no key => not a member yet
        self.assertEqual(self.ca.get(self.url()).json()["pending_requests"], 1)
        self.assertEqual(self.cb.get(self.url()).json()["pending_requests"], 0)
        reqs = self.ca.get(self.url("requests/")).json()
        self.assertEqual(reqs[0]["user"]["id"], self.d.id)
        self.assertEqual(self.cb.get(self.url("requests/")).status_code, 403)
        rid = reqs[0]["id"]
        # approval needs a wrapped key for the current key_version (same rule as adding a member)
        bad = self.ca.post(self.url(f"requests/{rid}/approve/"), {"wrapped_keys": {}}, format="json")
        self.assertEqual(bad.status_code, 400)
        Conversation.objects.filter(pk=self.g.pk).update(welcome_message="Welcome!")
        ok = self.ca.post(self.url(f"requests/{rid}/approve/"), {"wrapped_keys": {"1": WK}}, format="json")
        self.assertEqual(ok.status_code, 200, ok.content)
        self.assertEqual(ok.json()["welcome_message"], "Welcome!")
        m = self.g.members.get(user=self.d)
        self.assertEqual(m.wrapped_keys, {"1": WK})
        self.assertEqual(self.cd.get(f"/api/chat/groups/join/{code}/").json()["is_member"], True)
        self.assertEqual(self.cd.post(f"/api/chat/groups/join/{code}/").json()["status"], "member")
        self.assertTrue(GroupAuditLog.objects.filter(action="request_approved", target=self.d).exists())

    def test_deny_and_cooldown(self):
        code = self.ca.post(self.url("invite/")).json()["invite_code"]
        self.cd.post(f"/api/chat/groups/join/{code}/")
        rid = self.ca.get(self.url("requests/")).json()[0]["id"]
        self.assertEqual(self.ca.post(self.url(f"requests/{rid}/deny/")).json()["status"], "denied")
        self.assertFalse(self.g.members.filter(user=self.d).exists())
        self.assertEqual(self.cd.post(f"/api/chat/groups/join/{code}/").status_code, 403)
        GroupJoinRequest.objects.update(decided_at=timezone.now() - timedelta(hours=2))
        self.assertEqual(self.cd.post(f"/api/chat/groups/join/{code}/").status_code, 202)

    def test_moderator_handles_requests(self):
        self.role(self.b, "moderator")
        code = self.ca.post(self.url("invite/")).json()["invite_code"]
        self.cd.post(f"/api/chat/groups/join/{code}/")
        self.assertEqual(self.cb.get(self.url()).json()["pending_requests"], 1)
        rid = self.cb.get(self.url("requests/")).json()[0]["id"]
        r = self.cb.post(self.url(f"requests/{rid}/approve/"), {"wrapped_keys": {"1": WK}}, format="json")
        self.assertEqual(r.status_code, 200)

    def test_join_mode_validation(self):
        self.assertEqual(self.ca.patch(self.url(), {"join_mode": "open"}, format="json").status_code, 200)
        self.assertEqual(self.ca.patch(self.url(), {"join_mode": "x"}, format="json").status_code, 400)
        self.assertEqual(self.cb.patch(self.url(), {"join_mode": "open"}, format="json").status_code, 403)
        code = self.ca.post(self.url("invite/")).json()["invite_code"]
        self.assertEqual(self.cd.get(f"/api/chat/groups/join/{code}/").json()["join_mode"], "open")

    def test_direct_chat_has_no_invite(self):
        from . import services

        conv, _ = services.get_or_create_direct(self.a, self.b)
        self.assertEqual(self.ca.post(f"/api/conversations/{conv.id}/invite/").status_code, 400)


class SettingsTests(Base):
    def test_description_rules_welcome(self):
        r = self.ca.patch(self.url(), {"description": "About", "rules": "Be kind", "welcome_message": "Hi"}, format="json")
        self.assertEqual(r.status_code, 200)
        j = r.json()
        self.assertEqual((j["description"], j["rules"], j["welcome_message"]), ("About", "Be kind", "Hi"))
        self.assertEqual(self.cb.get(self.url()).json()["rules"], "Be kind")
        self.assertEqual(self.cb.patch(self.url(), {"rules": "x"}, format="json").status_code, 403)
        self.assertEqual(self.ca.patch(self.url(), {"description": "x" * 501}, format="json").status_code, 400)
        self.assertEqual(self.ca.patch(self.url(), {"rules": 5}, format="json").status_code, 400)

    def test_settings_logged(self):
        self.ca.patch(self.url(), {"slow_mode_seconds": 10, "disappear_ttl": 86400}, format="json")
        e = GroupAuditLog.objects.get(action="settings_changed")
        self.assertIn("slow_mode_seconds=10", e.detail)

    def test_validation_of_slow_and_ttl(self):
        for body in ({"slow_mode_seconds": -1}, {"slow_mode_seconds": 10**7}, {"disappear_ttl": 5}, {"disappear_ttl": True}):
            self.assertEqual(self.ca.patch(self.url(), body, format="json").status_code, 400, body)


class ModeratorTests(Base):
    def setUp(self):
        super().setUp()
        self.role(self.b, "moderator")

    def test_roles_only_admin(self):
        self.assertEqual(self.cb.patch(self.url(f"members/{self.c.id}/"), {"role": "moderator"}, format="json").status_code, 403)
        r = self.ca.patch(self.url(f"members/{self.c.id}/"), {"role": "moderator"}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(self.g.members.get(user=self.c).role, "moderator")
        self.assertEqual(self.ca.patch(self.url(f"members/{self.c.id}/"), {"role": "boss"}, format="json").status_code, 400)
        self.assertTrue(GroupAuditLog.objects.filter(action="role_changed").exists())

    def test_last_admin_cannot_demote_self(self):
        r = self.ca.patch(self.url(f"members/{self.a.id}/"), {"role": "member"}, format="json")
        self.assertEqual(r.status_code, 400)

    def test_moderator_cannot_delete_group_or_rename(self):
        self.assertEqual(self.cb.patch(self.url(), {"name": "Hax"}, format="json").status_code, 403)
        self.assertEqual(self.cb.patch(self.url(), {"announce_only": True}, format="json").status_code, 403)

    def test_moderator_mutes_member_not_admin(self):
        until = future(hours=1)
        r = self.cb.patch(self.url(f"members/{self.c.id}/"), {"muted_until": until}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(send(self.c, self.g).status_code, 403)
        self.assertEqual(self.cb.patch(self.url(f"members/{self.a.id}/"), {"muted_until": until}, format="json").status_code, 403)
        self.assertEqual(self.cb.patch(self.url(f"members/{self.b.id}/"), {"muted_until": until}, format="json").status_code, 400)
        self.assertEqual(self.cc.patch(self.url(f"members/{self.b.id}/"), {"muted_until": until}, format="json").status_code, 403)
        self.cb.patch(self.url(f"members/{self.c.id}/"), {"muted_until": None}, format="json")
        self.assertEqual(send(self.c, self.g).status_code, 201)
        actions = list(GroupAuditLog.objects.values_list("action", flat=True))
        self.assertIn("member_muted", actions)
        self.assertIn("member_unmuted", actions)

    def test_mute_expires(self):
        ConversationMember.objects.filter(conversation=self.g, user=self.c).update(muted_until=timezone.now() - timedelta(minutes=1))
        self.assertEqual(send(self.c, self.g).status_code, 201)

    def test_moderator_removes_member_not_admin_or_peer(self):
        self.assertEqual(self.cb.delete(self.url(f"members/{self.a.id}/")).status_code, 403)
        self.assertEqual(self.cc.delete(self.url(f"members/{self.a.id}/")).status_code, 403)
        self.assertEqual(self.cb.delete(self.url(f"members/{self.c.id}/")).status_code, 204)
        self.assertFalse(self.g.members.filter(user=self.c).exists())
        self.assertTrue(GroupAuditLog.objects.filter(action="member_removed", target=self.c, actor=self.b).exists())

    def test_moderator_deletes_others_messages(self):
        m = send(self.c, self.g).json()
        self.assertEqual(api(self.d).delete(f"/api/messages/{m['id']}/").status_code, 404)
        self.assertEqual(self.cb.delete(f"/api/messages/{m['id']}/").status_code, 204)
        self.assertTrue(Message.objects.get(pk=m["id"]).deleted)
        am = send(self.a, self.g).json()
        self.assertEqual(self.cb.delete(f"/api/messages/{am['id']}/").status_code, 403)  # not an admin's
        cm = send(self.c, self.g).json()
        self.assertEqual(self.cc.delete(f"/api/messages/{cm['id']}/").status_code, 204)  # own still fine
        bm = send(self.b, self.g).json()
        self.assertEqual(self.cc.delete(f"/api/messages/{bm['id']}/").status_code, 403)  # plain member cannot
        self.assertEqual(self.ca.delete(f"/api/messages/{bm['id']}/").status_code, 204)  # admin can

    def test_audit_visible_to_admin_only(self):
        self.cb.patch(self.url(f"members/{self.c.id}/"), {"muted_until": future(hours=1)}, format="json")
        r = self.ca.get(self.url("audit/"))
        self.assertEqual(r.status_code, 200)
        row = r.json()["results"][0]
        self.assertEqual((row["action"], row["actor"]["name"], row["target"]["name"]), ("member_muted", "Bob", "Carl"))
        self.assertTrue(row["created_at"])
        self.assertEqual(self.cb.get(self.url("audit/")).status_code, 403)
        self.assertEqual(self.cc.get(self.url("audit/")).status_code, 403)


class SlowModeTests(Base):
    def test_slow_mode_blocks_members_not_admin(self):
        self.ca.patch(self.url(), {"slow_mode_seconds": 60}, format="json")
        self.assertEqual(send(self.b, self.g, client_id="1").status_code, 201)
        r = send(self.b, self.g, client_id="2")
        self.assertEqual(r.status_code, 429)
        self.assertEqual(send(self.b, self.g, client_id="1").status_code, 201)  # retry of the same message is idempotent
        self.assertEqual(send(self.a, self.g, client_id="a1").status_code, 201)
        self.assertEqual(send(self.a, self.g, client_id="a2").status_code, 201)
        Message.objects.filter(sender=self.b).update(created_at=timezone.now() - timedelta(seconds=61))
        self.assertEqual(send(self.b, self.g, client_id="3").status_code, 201)

    def test_off_by_default(self):
        self.assertEqual(send(self.b, self.g, client_id="1").status_code, 201)
        self.assertEqual(send(self.b, self.g, client_id="2").status_code, 201)


class DisappearingTests(Base):
    def test_expires_stamped_hidden_and_purged(self):
        r = self.ca.patch(self.url(), {"disappear_ttl": 86400}, format="json")
        self.assertEqual(r.json()["disappear_ttl"], 86400)
        m = send(self.a, self.g).json()
        self.assertIsNotNone(m["expires_at"])
        msg = Message.objects.get(pk=m["id"])
        self.assertAlmostEqual((msg.expires_at - msg.created_at).total_seconds(), 86400, delta=2)
        self.assertEqual(len(self.cb.get(self.url("messages/")).json()["results"]), 1)
        Message.objects.filter(pk=msg.pk).update(expires_at=timezone.now() - timedelta(seconds=1))
        self.assertEqual(self.cb.get(self.url("messages/")).json()["results"], [])
        self.assertIsNone(self.cb.get(self.url()).json()["last_message"])
        out = StringIO()
        call_command("purge_expired_messages", stdout=out)
        self.assertIn("Purged 1", out.getvalue())
        self.assertFalse(Message.objects.filter(pk=msg.pk).exists())

    def test_ttl_off_keeps_messages_and_old_untouched(self):
        old = send(self.a, self.g).json()
        self.assertIsNone(old["expires_at"])
        self.ca.patch(self.url(), {"disappear_ttl": 604800}, format="json")
        self.ca.patch(self.url(), {"disappear_ttl": 0}, format="json")
        self.assertIsNone(send(self.a, self.g).json()["expires_at"])
        call_command("purge_expired_messages", stdout=StringIO())
        self.assertEqual(Message.objects.count(), 2)


class ScheduledTests(Base):
    def body(self, **kw):
        return {"ciphertext": "Y2lwaGVy", "nonce": "bm9uY2U=", "key_version": 1, "send_at": future(hours=1), **kw}

    def test_create_list_cancel(self):
        r = self.cb.post(self.url("scheduled/"), self.body(), format="json")
        self.assertEqual(r.status_code, 201, r.content)
        sid = r.json()["id"]
        self.assertEqual(r.json()["ciphertext"], "Y2lwaGVy")
        self.assertEqual(len(self.cb.get(self.url("scheduled/")).json()), 1)
        self.assertEqual(self.cc.get(self.url("scheduled/")).json(), [])  # only the sender's
        self.assertEqual(self.cc.delete(f"/api/scheduled/{sid}/").status_code, 404)
        self.assertEqual(self.cb.delete(f"/api/scheduled/{sid}/").status_code, 204)
        self.assertEqual(self.cb.get(self.url("scheduled/")).json(), [])
        self.assertEqual(self.cb.delete(f"/api/scheduled/{sid}/").status_code, 400)

    def test_validation(self):
        for kw in ({"send_at": future(seconds=-60)}, {"send_at": "nope"}, {"send_at": future(days=200)}, {"ciphertext": ""}, {"key_version": 9}):
            self.assertEqual(self.cb.post(self.url("scheduled/"), self.body(**kw), format="json").status_code, 400, kw)
        self.ca.patch(self.url(), {"announce_only": True}, format="json")
        self.assertEqual(self.cb.post(self.url("scheduled/"), self.body(), format="json").status_code, 403)

    def test_not_delivered_early_then_delivered_by_command(self):
        sid = self.cb.post(self.url("scheduled/"), self.body(), format="json").json()["id"]
        call_command("send_scheduled_messages", stdout=StringIO())
        self.assertEqual(Message.objects.count(), 0)
        ScheduledMessage.objects.filter(pk=sid).update(send_at=timezone.now() - timedelta(seconds=1))
        out = StringIO()
        call_command("send_scheduled_messages", stdout=out)
        self.assertIn("Delivered 1", out.getvalue())
        m = Message.objects.get()
        self.assertEqual((m.sender_id, m.ciphertext, m.nonce), (self.b.id, "Y2lwaGVy", "bm9uY2U="))
        call_command("send_scheduled_messages", stdout=StringIO())  # never twice
        self.assertEqual(Message.objects.count(), 1)
        self.assertEqual(self.cb.get(self.url("scheduled/")).json(), [])

    def test_lazy_delivery_on_list_and_messages(self):
        sid = self.cb.post(self.url("scheduled/"), self.body(), format="json").json()["id"]
        ScheduledMessage.objects.filter(pk=sid).update(send_at=timezone.now() - timedelta(seconds=1))
        r = self.cc.get("/api/conversations/")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(Message.objects.count(), 1)
        self.assertEqual(r.json()[0]["last_message"]["sender_id"], self.b.id)

    def test_cancelled_never_sent_and_removed_sender_skipped(self):
        s1 = self.cb.post(self.url("scheduled/"), self.body(), format="json").json()["id"]
        s2 = self.cc.post(self.url("scheduled/"), self.body(), format="json").json()["id"]
        self.cb.delete(f"/api/scheduled/{s1}/")
        self.ca.delete(self.url(f"members/{self.c.id}/"))
        self.assertEqual(ScheduledMessage.objects.get(pk=s2).cancelled_at is not None, True)
        ScheduledMessage.objects.update(send_at=timezone.now() - timedelta(seconds=1))
        call_command("send_scheduled_messages", stdout=StringIO())
        self.assertEqual(Message.objects.count(), 0)

    def test_scheduled_message_respects_ttl_and_ignores_slow_mode(self):
        self.ca.patch(self.url(), {"disappear_ttl": 86400, "slow_mode_seconds": 600}, format="json")
        send(self.b, self.g, client_id="x")
        sid = self.cb.post(self.url("scheduled/"), self.body(), format="json").json()["id"]
        ScheduledMessage.objects.filter(pk=sid).update(send_at=timezone.now() - timedelta(seconds=1))
        call_command("send_scheduled_messages", stdout=StringIO())
        self.assertEqual(Message.objects.count(), 2)
        self.assertIsNotNone(Message.objects.order_by("-id").first().expires_at)


class ReportTests(Base):
    def test_report_flow_no_plaintext(self):
        m = send(self.c, self.g).json()
        r = self.cb.post(f"/api/messages/{m['id']}/report/", {"reason": "spam"}, format="json")
        self.assertEqual(r.status_code, 201)
        self.assertEqual(self.cb.post(f"/api/messages/{m['id']}/report/", {"reason": "spam"}, format="json").status_code, 200)
        self.assertEqual(MessageReport.objects.count(), 1)
        self.assertEqual(self.cb.get(self.url("reports/")).status_code, 403)  # plain member
        rows = self.ca.get(self.url("reports/")).json()
        self.assertEqual(len(rows), 1)
        self.assertEqual(set(rows[0]), {"id", "message_id", "sender_id", "reporter", "reason", "created_at", "resolved"})
        self.assertEqual((rows[0]["message_id"], rows[0]["reason"], rows[0]["reporter"]["name"]), (m["id"], "spam", "Bob"))
        self.role(self.b, "moderator")
        self.assertEqual(len(self.cb.get(self.url("reports/")).json()), 1)
        self.assertEqual(self.ca.post(self.url(f"reports/{rows[0]['id']}/resolve/")).status_code, 204)
        self.assertEqual(self.ca.get(self.url("reports/")).json(), [])

    def test_report_rules(self):
        m = send(self.c, self.g).json()
        self.assertEqual(self.cc.post(f"/api/messages/{m['id']}/report/", {"reason": "x"}, format="json").status_code, 400)
        self.assertEqual(self.cd.post(f"/api/messages/{m['id']}/report/", {"reason": "x"}, format="json").status_code, 404)
        self.assertEqual(self.cb.post(f"/api/messages/{m['id']}/report/", {"reason": ""}, format="json").status_code, 400)
        self.assertEqual(self.cb.post(f"/api/messages/{m['id']}/report/", {"reason": "x" * 201}, format="json").status_code, 400)
        self.assertEqual(self.cb.post(f"/api/messages/{m['id']}/report/", {"reason": "x", "text": "leak"}, format="json").status_code, 201)
        self.assertFalse(any(f.name in ("text", "plaintext") for f in MessageReport._meta.get_fields()))
