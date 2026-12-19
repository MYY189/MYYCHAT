from datetime import timedelta

from channels.db import database_sync_to_async
from django.core.cache import cache
from django.core.management import call_command
from django.test import TestCase, TransactionTestCase
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.authentication import make_access_token
from accounts.models import Block, Contact, User
from chat import features, services as chat_services
from chat.models import Message, Reminder
from chat.tests import connect, recv_type
from meetings.models import Meeting, MeetingParticipant

from . import calls, jobs
from .models import CallLog, CallSeen, Notification
from .services import notify


def api(user):
    c = APIClient()
    c.credentials(HTTP_AUTHORIZATION="Bearer " + make_access_token(user))
    return c


class Base(TestCase):
    def setUp(self):
        cache.clear()
        self.a = User.objects.create_user("amy@x.com", name="Amy")
        self.b = User.objects.create_user("ben@x.com", name="Ben")
        self.c = User.objects.create_user("cat@x.com", name="Cat")
        for u in (self.a, self.b, self.c):
            api(u).get("/api/social/me/")  # makes the social profile (needed to be mentioned)


class NotifyTests(Base):
    def test_skips_self(self):
        self.assertIsNone(notify(self.a, "mention", "hi", actor=self.a))
        self.assertEqual(Notification.objects.count(), 0)

    def test_dedupes_by_user_kind_and_ref(self):
        self.assertIsNotNone(notify(self.a, "reply", "x", ref="r:1", actor=self.b))
        self.assertIsNone(notify(self.a, "reply", "x again", ref="r:1", actor=self.b))
        self.assertIsNotNone(notify(self.a, "mention", "other kind", ref="r:1", actor=self.b))
        self.assertIsNotNone(notify(self.c, "reply", "other user", ref="r:1", actor=self.b))
        self.assertEqual(Notification.objects.count(), 3)

    def test_respects_blocks_both_ways(self):
        Block.objects.create(blocker=self.a, blocked=self.b)
        self.assertIsNone(notify(self.a, "mention", "x", actor=self.b))
        self.assertIsNone(notify(self.b, "mention", "x", actor=self.a))
        self.assertEqual(Notification.objects.count(), 0)

    def test_unknown_kind_and_long_text_are_safe(self):
        self.assertIsNone(notify(self.a, "bogus", "x"))
        n = notify(self.a, "task", "t" * 500, "b" * 500)
        self.assertLessEqual(len(n.title), 160)
        self.assertLessEqual(len(n.body), 240)

    def test_collect_defers_push(self):
        out = []
        n = notify(self.a, "task", "x", collect=out)
        self.assertEqual(out[0][0], self.a.id)
        self.assertEqual(out[0][1]["type"], "notification.new")
        self.assertEqual(out[0][1]["notification"]["id"], n.id)
        self.assertEqual(out[0][1]["unread"], 1)


class SourceTests(Base):
    def post(self, u, text, **kw):
        r = api(u).post("/api/social/posts/", {"text": text, **kw}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        return r.json()

    def test_feed_mention(self):
        p = self.post(self.a, "hello @Ben", mentions=[{"id": self.b.id}])
        n = Notification.objects.get(user=self.b)
        self.assertEqual((n.kind, n.actor_id, n.link), ("mention", self.a.id, f"/feed/post/{p['id']}"))
        self.assertFalse(Notification.objects.filter(user=self.a).exists())

    def test_self_mention_and_blocked_mention_skipped(self):
        self.post(self.a, "me @Amy", mentions=[{"id": self.a.id}])
        Block.objects.create(blocker=self.c, blocked=self.a)
        self.post(self.a, "hey @Cat", mentions=[{"id": self.c.id}])
        self.assertEqual(Notification.objects.count(), 0)

    def test_reply_to_post_and_to_reply(self):
        p = self.post(self.a, "root")
        r = self.post(self.b, "answer", parent_id=p["id"])
        n = Notification.objects.get(user=self.a)
        self.assertEqual((n.kind, n.title), ("reply", "Ben replied to your post"))
        self.post(self.c, "re-answer", parent_id=r["id"])
        n2 = Notification.objects.get(user=self.b)
        self.assertEqual(n2.title, "Cat replied to your reply")
        self.post(self.a, "own reply", parent_id=p["id"])  # own thread: no self notification
        self.assertEqual(Notification.objects.filter(user=self.a).count(), 1)

    def test_reply_that_also_mentions_notifies_once(self):
        p = self.post(self.a, "root")
        self.post(self.b, "ok @Amy", parent_id=p["id"], mentions=[{"id": self.a.id}])
        self.assertEqual(list(Notification.objects.filter(user=self.a).values_list("kind", flat=True)), ["mention"])

    def test_private_account_does_not_leak_to_non_followers(self):
        api(self.a).patch("/api/social/me/", {"is_private": True}, format="json")
        self.post(self.a, "secret @Ben", mentions=[{"id": self.b.id}])
        self.assertEqual(Notification.objects.filter(user=self.b).count(), 0)

    def test_space_mention_and_comment(self):
        for u in (self.b, self.c):
            Contact.objects.create(owner=self.a, contact=u)
        sp = api(self.a).post("/api/spaces/", {"kind": "community", "name": "Lab"}, format="json").json()
        api(self.a).post(f"/api/spaces/{sp['id']}/members/", {"user_ids": [self.b.id, self.c.id]}, format="json")
        post = api(self.a).post(f"/api/spaces/{sp['id']}/posts/", {"text": "hello"}, format="json")
        self.assertEqual(post.status_code, 201, post.content)
        url = f"/api/spaces/{sp['id']}/posts/{post.json()['id']}/comments/"
        r = api(self.b).post(url, {"text": "hi @Amy", "mentions": [{"id": self.a.id}]}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        n = Notification.objects.get(user=self.a, kind="mention")
        self.assertEqual((n.link, n.actor_id), (f"/spaces/{sp['id']}", self.b.id))
        r = api(self.c).post(url, {"text": "nice"}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(Notification.objects.get(user=self.a, kind="reply").title, "Cat commented on your post")
        # the old spaces notification still exists
        from spaces.models import Notification as SpaceNote
        self.assertTrue(SpaceNote.objects.filter(user=self.a).exists())

    def test_reminder_creates_task_notification_once(self):
        conv, _ = chat_services.get_or_create_direct(self.a, self.b)
        msg = Message.objects.create(conversation=conv, sender=self.b, ciphertext="x", nonce="y", key_version=1)
        r = Reminder.objects.create(user=self.a, message=msg, conversation=conv, remind_at=timezone.now() - timedelta(seconds=1), note="call dentist")
        out = []
        features.fire_due_reminders(self.a.id, out)
        features.fire_due_reminders(self.a.id, out)
        n = Notification.objects.get(user=self.a)
        self.assertEqual((n.kind, n.title, n.body, n.link, n.ref), ("task", "Reminder due", "call dentist", f"/chats/{conv.id}", f"reminder:{r.id}"))
        self.assertEqual(len(out), 1)

    def test_meeting_soon_job(self):
        soon = Meeting.objects.create(title="Standup", host=self.a, scheduled_at=timezone.now() + timedelta(minutes=10))
        MeetingParticipant.objects.create(meeting=soon, user=self.a, role="host")
        MeetingParticipant.objects.create(meeting=soon, user=self.b)
        far = Meeting.objects.create(title="Later", host=self.a, scheduled_at=timezone.now() + timedelta(hours=2))
        MeetingParticipant.objects.create(meeting=far, user=self.a, role="host")
        # an invited person who has not joined is told too
        api(self.a).post(f"/api/meetings/{soon.code}/invite/", {"user_ids": [self.b.id]}, format="json")
        Contact.objects.create(owner=self.a, contact=self.c)
        api(self.a).post(f"/api/meetings/{soon.code}/invite/", {"user_ids": [self.c.id]}, format="json")
        self.assertEqual(jobs.meetings_soon(), 3)
        self.assertEqual(jobs.meetings_soon(), 0)  # deduped
        self.assertEqual(Notification.objects.filter(kind="task", title="Meeting starts soon").count(), 3)
        self.assertFalse(Notification.objects.filter(link=f"/meet/{far.code}", kind="task").exists())
        call_command("notification_jobs")


class InviteTests(Base):
    def setUp(self):
        super().setUp()
        r = api(self.a).post("/api/meetings/", {"title": "Planning"}, format="json")
        self.code = r.json()["code"]
        Contact.objects.create(owner=self.a, contact=self.b)

    def invite(self, u, ids):
        return api(u).post(f"/api/meetings/{self.code}/invite/", {"user_ids": ids}, format="json")

    def test_host_invites_contact(self):
        r = self.invite(self.a, [self.b.id, self.a.id])
        self.assertEqual(r.json(), {"invited": 1, "skipped": 0})
        n = Notification.objects.get(user=self.b)
        self.assertEqual((n.kind, n.title, n.link), ("invite", "Amy invited you to Planning", f"/meet/{self.code}"))
        self.assertEqual(self.invite(self.a, [self.b.id]).json()["invited"], 0)  # no duplicate

    def test_non_contacts_are_skipped_but_co_participants_allowed(self):
        self.assertEqual(self.invite(self.a, [self.c.id]).json(), {"invited": 0, "skipped": 1})
        MeetingParticipant.objects.create(meeting=Meeting.objects.get(code=self.code), user=self.c)
        self.assertEqual(self.invite(self.a, [self.c.id]).json()["invited"], 1)

    def test_only_host_or_cohost(self):
        self.assertEqual(self.invite(self.b, [self.c.id]).status_code, 403)
        MeetingParticipant.objects.create(meeting=Meeting.objects.get(code=self.code), user=self.b, role="cohost")
        Contact.objects.create(owner=self.b, contact=self.c)
        self.assertEqual(self.invite(self.b, [self.c.id]).status_code, 200)

    def test_validation_and_limits(self):
        self.assertEqual(self.invite(self.a, []).status_code, 400)
        self.assertEqual(self.invite(self.a, ["x"]).status_code, 400)
        self.assertEqual(self.invite(self.a, list(range(1000, 1051))).status_code, 400)
        self.assertEqual(api(self.a).post("/api/meetings/nope-nope-nop/invite/", {"user_ids": [1]}, format="json").status_code, 404)

    def test_blocked_not_invited(self):
        Block.objects.create(blocker=self.b, blocked=self.a)
        self.assertEqual(self.invite(self.a, [self.b.id]).json()["invited"], 0)


class EndpointTests(Base):
    def setUp(self):
        super().setUp()
        self.n1 = notify(self.a, "mention", "one", actor=self.b)
        self.n2 = notify(self.a, "reply", "two", actor=self.b)
        self.nb = notify(self.b, "task", "bens")

    def test_list_filter_and_isolation(self):
        r = api(self.a).get("/api/notifications/").json()
        self.assertEqual([x["title"] for x in r["results"]], ["two", "one"])
        self.assertEqual(r["unread"], 2)
        self.assertEqual(len(api(self.a).get("/api/notifications/?kind=reply").json()["results"]), 1)
        self.assertEqual(api(self.a).get("/api/notifications/?kind=nope").status_code, 400)
        self.assertEqual(api(self.a).get(f"/api/notifications/?before={self.n2.id}").json()["results"][0]["title"], "one")
        self.assertEqual([x["title"] for x in api(self.b).get("/api/notifications/").json()["results"]], ["bens"])
        self.assertEqual(api(self.c).get("/api/notifications/").json()["results"], [])
        self.assertEqual(api(self.a).get("/api/notifications/").status_code, 200)
        self.assertEqual(APIClient().get("/api/notifications/").status_code, 401)

    def test_unread_count_read_and_mark_all(self):
        self.assertEqual(api(self.a).get("/api/notifications/unread-count/").json(), {"count": 2})
        r = api(self.a).post("/api/notifications/read/", {"ids": [self.n1.id]}, format="json")
        self.assertEqual(r.json(), {"unread": 1})
        # A cannot mark B's
        api(self.a).post("/api/notifications/read/", {"ids": [self.nb.id]}, format="json")
        self.assertEqual(api(self.b).get("/api/notifications/unread-count/").json(), {"count": 1})
        self.assertEqual(api(self.a).post("/api/notifications/read/", {"all": True}, format="json").json(), {"unread": 0})
        self.assertEqual(api(self.b).get("/api/notifications/unread-count/").json(), {"count": 1})
        self.assertEqual(api(self.a).post("/api/notifications/read/", {}, format="json").status_code, 400)

    def test_delete_single_and_clear(self):
        self.assertEqual(api(self.a).delete(f"/api/notifications/{self.nb.id}/").status_code, 404)
        self.assertTrue(Notification.objects.filter(pk=self.nb.id).exists())
        self.assertEqual(api(self.a).delete(f"/api/notifications/{self.n1.id}/").status_code, 200)
        api(self.a).delete("/api/notifications/")
        self.assertEqual(Notification.objects.filter(user=self.a).count(), 0)
        self.assertEqual(Notification.objects.filter(user=self.b).count(), 1)


class SpecEndpointTests(Base):
    def test_read_one_read_all_unread_filter_paging_cleanup(self):
        rows = [notify(self.a, "mention", f"m{i}", actor=self.b, ref=f"r{i}") for i in range(35)]
        r = api(self.a).get("/api/notifications/").json()
        self.assertEqual((len(r["results"]), r["unread_count"], r["unread_by_kind"]), (30, 35, {"mention": 35}))
        r2 = api(self.a).get(f"/api/notifications/?before={r['next_before']}").json()
        self.assertEqual(len(r2["results"]), 5)
        self.assertIsNone(r2["next_before"])
        self.assertEqual(api(self.a).post(f"/api/notifications/{rows[0].id}/read/").json(), {"unread": 34})
        self.assertEqual(api(self.b).post(f"/api/notifications/{rows[1].id}/read/").status_code, 404)
        self.assertEqual(len(api(self.a).get("/api/notifications/?unread=1&kind=mention").json()["results"]), 30)
        self.assertEqual(api(self.a).post("/api/notifications/read-all/").json(), {"unread": 0})
        self.assertEqual(api(self.a).get("/api/notifications/?unread=1").json()["results"], [])
        Notification.objects.filter(pk=rows[2].id).update(created_at=timezone.now() - timedelta(days=61))
        call_command("notification_jobs")
        self.assertFalse(Notification.objects.filter(pk=rows[2].id).exists())
        self.assertEqual(Notification.objects.filter(user=self.a).count(), 34)


class CallLogTests(Base):
    def invite(self, cid="c1", video=False, **kw):
        return calls.on_invite(self.a, self.b.id, cid, video, **kw)

    def status(self, cid="c1"):
        return CallLog.objects.get(call_id=cid).status

    def test_answered_with_duration(self):
        self.invite(video=True)
        calls.on_signal(self.b, "call.accept", self.a.id, "c1", {})
        calls.on_signal(self.a, "call.end", self.b.id, "c1", {})
        log = CallLog.objects.get()
        self.assertEqual((log.status, log.kind), ("answered", "video"))
        self.assertIsNotNone(log.ended_at)
        d = calls.serialize(log, self.b.id)
        self.assertEqual((d["direction"], d["missed"], d["peer"]["id"]), ("incoming", False, self.a.id))
        self.assertEqual(calls.serialize(log, self.a.id)["direction"], "outgoing")

    def test_declined_and_busy(self):
        self.invite("d")
        calls.on_signal(self.b, "call.reject", self.a.id, "d", {})
        self.assertEqual(self.status("d"), "declined")
        self.invite("b")
        calls.on_signal(self.b, "call.reject", self.a.id, "b", {"busy": True})
        self.assertEqual(self.status("b"), "busy")
        self.assertEqual(Notification.objects.count(), 0)
        self.assertEqual(calls.missed_count(self.b.id), 0)

    def test_cancelled_and_timeout_are_missed_for_callee(self):
        self.invite("x")
        calls.on_signal(self.a, "call.end", self.b.id, "x", {})
        self.assertEqual(self.status("x"), "cancelled")
        self.invite("y")
        calls.on_signal(self.a, "call.end", self.b.id, "y", {"reason": "timeout"})
        self.assertEqual(self.status("y"), "missed")
        self.assertEqual(calls.missed_count(self.b.id), 2)
        self.assertEqual(Notification.objects.filter(user=self.b, kind="missed_call").count(), 2)
        n = Notification.objects.filter(user=self.b).first()
        self.assertEqual((n.title, n.link, n.actor_id), ("Missed voice call from Amy", "/calls", self.a.id))
        self.assertEqual(calls.missed_count(self.a.id), 0)  # the caller has no missed call

    def test_outsider_cannot_change_a_call(self):
        self.invite()
        calls.on_signal(self.c, "call.end", self.a.id, "c1", {})
        calls.on_signal(self.a, "call.accept", self.b.id, "c1", {})  # the caller cannot accept their own call
        self.assertEqual(self.status(), "ringing")

    def test_offline_logs_missed_and_blocked_logs_nothing(self):
        self.invite("off", unavailable="offline")
        self.assertEqual(self.status("off"), "missed")
        self.invite("blk", unavailable="blocked")
        self.assertFalse(CallLog.objects.filter(call_id="blk").exists())

    def test_stale_ringing_becomes_missed(self):
        self.invite()
        CallLog.objects.update(started_at=timezone.now() - timedelta(seconds=300))
        r = api(self.b).get("/api/calls/missed-count/")
        self.assertEqual(r.json(), {"count": 1})
        self.assertEqual(self.status(), "missed")

    def test_missed_count_resets_when_seen(self):
        self.invite("m1")
        calls.on_signal(self.a, "call.end", self.b.id, "m1", {})
        self.assertEqual(api(self.b).get("/api/calls/missed-count/").json(), {"count": 1})
        api(self.b).post("/api/calls/seen/")
        self.assertEqual(api(self.b).get("/api/calls/missed-count/").json(), {"count": 0})
        self.assertTrue(CallSeen.objects.filter(user=self.b).exists())
        self.invite("m2")
        calls.on_signal(self.a, "call.end", self.b.id, "m2", {})
        self.assertEqual(api(self.b).get("/api/calls/missed-count/").json(), {"count": 1})

    def test_list_filter_isolation_delete_and_clear(self):
        self.invite("1")
        calls.on_signal(self.b, "call.accept", self.a.id, "1", {})
        calls.on_signal(self.a, "call.end", self.b.id, "1", {})
        self.invite("2")
        calls.on_signal(self.a, "call.end", self.b.id, "2", {})
        lst = api(self.b).get("/api/calls/").json()
        self.assertEqual(len(lst["results"]), 2)
        self.assertEqual(lst["missed_count"], 1)
        self.assertEqual(len(api(self.b).get("/api/calls/?status=missed").json()["results"]), 1)
        self.assertEqual(len(api(self.a).get("/api/calls/?status=missed").json()["results"]), 0)  # caller side has none
        self.assertEqual(api(self.c).get("/api/calls/").json()["results"], [])
        first = lst["results"][0]["id"]
        self.assertEqual(api(self.c).delete(f"/api/calls/{first}/").status_code, 404)
        self.assertEqual(api(self.b).delete(f"/api/calls/{first}/").status_code, 204)
        self.assertEqual(len(api(self.b).get("/api/calls/").json()["results"]), 1)
        self.assertEqual(len(api(self.a).get("/api/calls/").json()["results"]), 2)  # A still has it
        self.assertEqual(api(self.b).post("/api/calls/clear/").status_code, 200)
        self.assertEqual(api(self.b).get("/api/calls/").json()["results"], [])
        self.assertEqual(api(self.b).get("/api/calls/missed-count/").json(), {"count": 0})
        self.assertEqual(len(api(self.a).get("/api/calls/").json()["results"]), 2)
        api(self.a).post("/api/calls/clear/")
        self.assertEqual(CallLog.objects.count(), 0)


class CallSocketTests(TransactionTestCase):
    async def test_signalling_writes_log_and_pushes_notification(self):
        a = await database_sync_to_async(User.objects.create_user)("a@x.com", name="Alice")
        b = await database_sync_to_async(User.objects.create_user)("b@x.com", name="Bob")
        await database_sync_to_async(Contact.objects.create)(owner=a, contact=b)
        ca, _, _ = await connect(a)
        cb, _, _ = await connect(b)
        await ca.send_json_to({"type": "call.invite", "to_user_id": b.id, "call_id": "k1", "video": True})
        await recv_type(cb, "call.invite")
        await ca.send_json_to({"type": "call.end", "to_user_id": b.id, "call_id": "k1"})
        frame = await recv_type(cb, "notification.new")
        self.assertEqual(frame["notification"]["kind"], "missed_call")
        self.assertEqual(frame["unread"], 1)
        log = await recv_type(cb, "call.log")
        self.assertTrue(log["call"]["missed"])
        self.assertEqual(log["missed_count"], 1)
        # answered call: accept then end
        await ca.send_json_to({"type": "call.invite", "to_user_id": b.id, "call_id": "k2", "video": False})
        await recv_type(cb, "call.invite")
        await cb.send_json_to({"type": "call.accept", "to_user_id": a.id, "call_id": "k2"})
        await recv_type(ca, "call.accept")
        await cb.send_json_to({"type": "call.end", "to_user_id": a.id, "call_id": "k2"})
        await recv_type(ca, "call.end")
        row = await database_sync_to_async(CallLog.objects.get)(call_id="k2")
        self.assertEqual(row.status, "answered")
        self.assertIsNotNone(row.ended_at)
        # busy reject
        await ca.send_json_to({"type": "call.invite", "to_user_id": b.id, "call_id": "k3", "video": False})
        await recv_type(cb, "call.invite")
        await cb.send_json_to({"type": "call.reject", "to_user_id": a.id, "call_id": "k3", "busy": True})
        await recv_type(ca, "call.reject")
        row = await database_sync_to_async(CallLog.objects.get)(call_id="k3")
        self.assertEqual(row.status, "busy")
        await ca.disconnect()
        await cb.disconnect()
