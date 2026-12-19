"""V2 features: reactions, threads, pins, bookmarks, polls, announcements, folders, reminders, search."""
from datetime import timedelta

from channels.db import database_sync_to_async
from django.core.cache import cache
from django.test import TestCase, TransactionTestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.authentication import make_access_token
from accounts.models import User

from . import features, services
from .models import Conversation, ConversationMember, Folder, Message, Reminder
from .tests import connect, recv_type


def api(user):
    c = APIClient()
    c.credentials(HTTP_AUTHORIZATION="Bearer " + make_access_token(user))
    return c


def future(**kw):
    return (timezone.now() + timedelta(**kw)).isoformat().replace("+00:00", "Z")


def make_group(admin, *members):
    conv = Conversation.objects.create(type=Conversation.GROUP, name="G", created_by=admin)
    ConversationMember.objects.create(conversation=conv, user=admin, role="admin")
    for m in members:
        ConversationMember.objects.create(conversation=conv, user=m)
    return conv


def send(user, conv, **extra):
    body = {"ciphertext": "Y2lwaGVy", "nonce": "bm9uY2U=", "key_version": 1, **extra}
    return api(user).post(f"/api/conversations/{conv.id}/messages/", body, format="json")


class Base(TestCase):
    def setUp(self):
        cache.clear()
        self.a = User.objects.create_user("a@x.com", name="Alice")
        self.b = User.objects.create_user("b@x.com", name="Bob")
        self.c = User.objects.create_user("c@x.com", name="Carl")
        self.direct, _ = services.get_or_create_direct(self.a, self.b)
        self.group = make_group(self.a, self.b, self.c)
        self.ca, self.cb, self.cc = api(self.a), api(self.b), api(self.c)

    def msg(self, user=None, conv=None, **extra):
        r = send(user or self.a, conv or self.direct, **extra)
        self.assertEqual(r.status_code, 201, r.content)
        return r.json()


class MessageFieldsTests(Base):
    def test_new_fields_everywhere(self):
        m = self.msg()
        for k, v in dict(thread_id=None, reply_count=0, reactions=[], pinned=False, bookmarked=False, poll=None).items():
            self.assertEqual(m[k], v)
        lst = self.ca.get(f"/api/conversations/{self.direct.id}/messages/").json()["results"][0]
        self.assertIn("reactions", lst)
        conv = self.ca.get(f"/api/conversations/{self.direct.id}/").json()
        self.assertEqual((conv["announce_only"], conv["pinned_count"]), (False, 0))
        self.assertIn("pinned", conv["last_message"])

    def test_list_query_count_is_constant(self):
        for i in range(2):
            self.msg()
        url = f"/api/conversations/{self.direct.id}/messages/"
        from django.db import connection
        from django.test.utils import CaptureQueriesContext

        with CaptureQueriesContext(connection) as small:
            self.ca.get(url)
        for i in range(15):
            m = self.msg()
            self.cb.put(f"/api/messages/{m['id']}/reaction/", {"emoji": "👍"}, format="json")
        with CaptureQueriesContext(connection) as big:
            self.ca.get(url)
        self.assertEqual(len(small), len(big))


class ReactionTests(Base):
    def test_set_replace_clear_and_validation(self):
        m = self.msg()
        url = f"/api/messages/{m['id']}/reaction/"
        r = self.cb.put(url, {"emoji": "👍"}, format="json")
        self.assertEqual(r.json(), {"message_id": m["id"], "reactions": [{"emoji": "👍", "user_ids": [self.b.id]}]})
        self.assertEqual(self.cb.put(url, {"emoji": "👍"}, format="json").json()["reactions"][0]["user_ids"], [self.b.id])
        self.ca.put(url, {"emoji": "👍"}, format="json")
        r = self.cb.put(url, {"emoji": "❤️"}, format="json").json()["reactions"]
        self.assertEqual({x["emoji"]: x["user_ids"] for x in r}, {"👍": [self.a.id], "❤️": [self.b.id]})
        self.assertEqual(self.ca.get(f"/api/conversations/{self.direct.id}/messages/").json()["results"][0]["reactions"], r)
        r = self.cb.put(url, {"emoji": None}, format="json").json()["reactions"]
        self.assertEqual(r, [{"emoji": "👍", "user_ids": [self.a.id]}])
        for bad in ["a", "abc123", "", "x" * 17, 5, ["👍"]]:
            self.assertEqual(self.cb.put(url, {"emoji": bad}, format="json").status_code, 400, bad)
        self.assertEqual(self.cb.put(url, {}, format="json").status_code, 400)

    def test_permissions_and_deleted(self):
        m = self.msg()
        url = f"/api/messages/{m['id']}/reaction/"
        self.assertEqual(api(self.c).put(url, {"emoji": "👍"}, format="json").status_code, 404)
        self.ca.put(url, {"emoji": "👍"}, format="json")
        self.assertEqual(self.ca.delete(f"/api/messages/{m['id']}/").status_code, 204)
        self.assertEqual(self.cb.put(url, {"emoji": "😀"}, format="json").status_code, 400)
        row = self.ca.get(f"/api/conversations/{self.direct.id}/messages/").json()["results"][0]
        self.assertEqual((row["deleted"], row["reactions"]), (True, []))


class ThreadTests(Base):
    def test_thread_validity_replycount_endpoint_and_delete(self):
        root = self.msg()
        r1 = self.msg(user=self.b, thread_id=root["id"])
        self.assertEqual(r1["thread_id"], root["id"])
        r2 = self.msg(thread_id=root["id"])
        for bad in [r1["id"], 99999, "x", True, self.msg(conv=self.group)["id"]]:
            resp = send(self.a, self.direct, thread_id=bad)
            self.assertEqual((resp.status_code, resp.json()["detail"]), (400, "Invalid thread."), bad)
        data = self.cb.get(f"/api/messages/{root['id']}/thread/").json()
        self.assertEqual(data["root"]["reply_count"], 2)
        self.assertEqual([m["id"] for m in data["results"]], [r1["id"], r2["id"]])
        self.assertFalse(data["has_more"])
        page = self.cb.get(f"/api/messages/{root['id']}/thread/?limit=1").json()
        self.assertEqual(([m["id"] for m in page["results"]], page["has_more"]), ([r2["id"]], True))
        self.assertEqual(self.cb.get(f"/api/messages/{r1['id']}/thread/").status_code, 404)
        self.assertEqual(api(self.c).get(f"/api/messages/{root['id']}/thread/").status_code, 404)
        # replies stay in the main timeline
        ids = [m["id"] for m in self.ca.get(f"/api/conversations/{self.direct.id}/messages/").json()["results"]]
        self.assertIn(r1["id"], ids)
        # deleting a reply decrements; deleted root can no longer take replies
        self.cb.delete(f"/api/messages/{r1['id']}/")
        self.assertEqual(self.ca.get(f"/api/messages/{root['id']}/thread/").json()["root"]["reply_count"], 1)
        self.ca.delete(f"/api/messages/{root['id']}/")
        self.assertEqual(send(self.a, self.direct, thread_id=root["id"]).status_code, 400)


class PinTests(Base):
    def test_pin_limit_unpin_list_and_delete_cleanup(self):
        msgs = [self.msg() for _ in range(6)]
        for m in msgs[:5]:
            r = self.cb.put(f"/api/messages/{m['id']}/pin/", {"pinned": True}, format="json")
            self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json(), {"message_id": msgs[4]["id"], "pinned": True, "pinned_count": 5})
        r = self.ca.put(f"/api/messages/{msgs[5]['id']}/pin/", {"pinned": True}, format="json")
        self.assertEqual((r.status_code, r.json()["detail"]), (400, "You can pin up to 5 messages."))
        # idempotent re-pin of an already pinned one is fine
        self.assertEqual(self.ca.put(f"/api/messages/{msgs[0]['id']}/pin/", {"pinned": True}, format="json").status_code, 200)
        pins = self.ca.get(f"/api/conversations/{self.direct.id}/pins/").json()
        self.assertEqual([p["message"]["id"] for p in pins], [m["id"] for m in reversed(msgs[:5])])
        self.assertTrue(pins[0]["message"]["pinned"])
        self.assertEqual(pins[0]["pinned_by"], self.b.id)
        self.assertEqual(self.ca.get(f"/api/conversations/{self.direct.id}/").json()["pinned_count"], 5)
        # deleting a pinned message removes the pin
        self.ca.delete(f"/api/messages/{msgs[4]['id']}/")
        self.assertEqual(len(self.ca.get(f"/api/conversations/{self.direct.id}/pins/").json()), 4)
        self.assertEqual(self.ca.put(f"/api/messages/{msgs[4]['id']}/pin/", {"pinned": True}, format="json").status_code, 400)
        r = self.ca.put(f"/api/messages/{msgs[0]['id']}/pin/", {"pinned": False}, format="json")
        self.assertEqual((r.json()["pinned"], r.json()["pinned_count"]), (False, 3))
        self.assertEqual(self.ca.put(f"/api/messages/{msgs[0]['id']}/pin/", {"pinned": "x"}, format="json").status_code, 400)
        self.assertEqual(api(self.c).get(f"/api/conversations/{self.direct.id}/pins/").status_code, 404)
        self.assertEqual(api(self.c).put(f"/api/messages/{msgs[0]['id']}/pin/", {"pinned": True}, format="json").status_code, 404)

    def test_group_member_can_pin(self):
        m = self.msg(conv=self.group)
        self.assertEqual(api(self.c).put(f"/api/messages/{m['id']}/pin/", {"pinned": True}, format="json").status_code, 200)


class BookmarkTests(Base):
    def test_private_and_list(self):
        m1, m2 = self.msg(), self.msg()
        r = self.cb.put(f"/api/messages/{m1['id']}/bookmark/", {"bookmarked": True, "note": "later"}, format="json")
        self.assertEqual(r.json(), {"message_id": m1["id"], "bookmarked": True, "note": "later"})
        self.cb.put(f"/api/messages/{m2['id']}/bookmark/", {"bookmarked": True}, format="json")
        res = self.cb.get("/api/bookmarks/").json()
        self.assertEqual([x["message"]["id"] for x in res["results"]], [m2["id"], m1["id"]])
        self.assertEqual(res["results"][1]["note"], "later")
        self.assertTrue(res["results"][0]["message"]["bookmarked"])
        self.assertEqual(res["results"][0]["conversation_id"], self.direct.id)
        # alice never sees it
        self.assertEqual(self.ca.get("/api/bookmarks/").json(), {"results": [], "has_more": False})
        rows = self.ca.get(f"/api/conversations/{self.direct.id}/messages/").json()["results"]
        self.assertFalse(any(x["bookmarked"] for x in rows))
        rows = self.cb.get(f"/api/conversations/{self.direct.id}/messages/").json()["results"]
        self.assertTrue(all(x["bookmarked"] for x in rows))
        page = self.cb.get(f"/api/bookmarks/?limit=1").json()
        self.assertTrue(page["has_more"])
        page2 = self.cb.get(f"/api/bookmarks/?limit=1&before={page['results'][0]['id']}").json()
        self.assertEqual(page2["results"][0]["message"]["id"], m1["id"])
        # validation / permissions
        self.assertEqual(self.cb.put(f"/api/messages/{m1['id']}/bookmark/", {"bookmarked": True, "note": "x" * 201}, format="json").status_code, 400)
        self.assertEqual(api(self.c).put(f"/api/messages/{m1['id']}/bookmark/", {"bookmarked": True}, format="json").status_code, 404)
        # deleted for everyone => omitted
        self.ca.delete(f"/api/messages/{m2['id']}/")
        self.assertEqual(len(self.cb.get("/api/bookmarks/").json()["results"]), 1)
        r = self.cb.put(f"/api/messages/{m1['id']}/bookmark/", {"bookmarked": False}, format="json")
        self.assertEqual((r.json()["bookmarked"], r.json()["note"]), (False, None))
        self.assertEqual(self.cb.get("/api/bookmarks/").json()["results"], [])


class PollTests(Base):
    def poll(self, user=None, conv=None, **p):
        spec = {"option_count": 3, "multiple": False, "closes_at": None, **p}
        return send(user or self.a, conv or self.group, msg_type="poll", poll=spec)

    def test_create_validation(self):
        m = self.poll().json()
        self.assertEqual(m["type"], "poll")
        self.assertEqual(m["poll"], {"option_count": 3, "multiple": False, "closes_at": None, "closed_at": None,
                                     "votes": {"0": [], "1": [], "2": []}, "my_votes": []})
        self.assertEqual(self.poll(option_count=1).status_code, 400)
        self.assertEqual(self.poll(option_count=13).status_code, 400)
        self.assertEqual(self.poll(option_count="3").status_code, 400)
        self.assertEqual(self.poll(closes_at=future(days=31)).status_code, 400)
        self.assertEqual(self.poll(closes_at=(timezone.now() - timedelta(hours=1)).isoformat()).status_code, 400)
        self.assertEqual(self.poll(closes_at="junk").status_code, 400)
        self.assertEqual(self.poll(closes_at=future(days=2)).status_code, 201)
        self.assertEqual(send(self.a, self.group, msg_type="poll").status_code, 400)
        self.assertEqual(send(self.a, self.group, msg_type="text", poll={"option_count": 2}).status_code, 400)

    def test_vote_single_multiple_clear_close(self):
        m = self.poll().json()
        url = f"/api/messages/{m['id']}/vote/"
        r = self.cb.put(url, {"options": [1]}, format="json").json()
        self.assertEqual((r["votes"]["1"], r["my_votes"]), ([self.b.id], [1]))
        self.assertEqual(self.cb.put(url, {"options": [2]}, format="json").json()["votes"], {"0": [], "1": [], "2": [self.b.id]})
        self.assertEqual(api(self.c).put(url, {"options": [2]}, format="json").json()["votes"]["2"], [self.b.id, self.c.id])
        for bad in ([0, 1], [3], [-1], [1, 1], ["a"], "1", [True]):
            self.assertEqual(self.cb.put(url, {"options": bad}, format="json").status_code, 400, bad)
        self.assertEqual(self.cb.put(url, {"options": []}, format="json").json()["my_votes"], [])
        row = self.ca.get(f"/api/conversations/{self.group.id}/messages/").json()["results"][0]
        self.assertEqual(row["poll"]["votes"]["2"], [self.c.id])
        mine = self.cc.get(f"/api/conversations/{self.group.id}/messages/").json()["results"][0]["poll"]["my_votes"]
        self.assertEqual(mine, [2])
        # non-members
        d = User.objects.create_user("d@x.com")
        self.assertEqual(api(d).put(url, {"options": [0]}, format="json").status_code, 404)
        # close: creator only, idempotent, then voting rejected
        self.assertEqual(self.cb.post(f"/api/messages/{m['id']}/poll/close/").status_code, 403)
        closed = self.ca.post(f"/api/messages/{m['id']}/poll/close/").json()
        self.assertIsNotNone(closed["closed_at"])
        again = self.ca.post(f"/api/messages/{m['id']}/poll/close/").json()
        self.assertEqual(again["closed_at"], closed["closed_at"])
        r = self.cb.put(url, {"options": [0]}, format="json")
        self.assertEqual((r.status_code, r.json()["detail"]), (400, "This poll is closed."))

    def test_multiple_choice_and_expired(self):
        m = self.poll(multiple=True).json()
        r = self.cb.put(f"/api/messages/{m['id']}/vote/", {"options": [0, 2]}, format="json")
        self.assertEqual(r.json()["my_votes"], [0, 2])
        from .models import Poll
        Poll.objects.filter(message_id=m["id"]).update(closes_at=timezone.now() - timedelta(seconds=1))
        self.assertEqual(self.cb.put(f"/api/messages/{m['id']}/vote/", {"options": [1]}, format="json").status_code, 400)
        text = self.msg(conv=self.group)
        self.assertEqual(self.cb.put(f"/api/messages/{text['id']}/vote/", {"options": [0]}, format="json").status_code, 404)

    def test_delete_hides_poll(self):
        m = self.poll().json()
        self.cb.put(f"/api/messages/{m['id']}/vote/", {"options": [0]}, format="json")
        self.ca.delete(f"/api/messages/{m['id']}/")
        row = self.cb.get(f"/api/conversations/{self.group.id}/messages/").json()["results"][0]
        self.assertEqual((row["deleted"], row["poll"]), (True, None))


class AnnouncementTests(Base):
    def test_admin_only_and_direct(self):
        r = send(self.b, self.group, msg_type="announcement")
        self.assertEqual((r.status_code, r.json()["detail"]), (403, "Only admins can post announcements."))
        r = send(self.a, self.direct, msg_type="announcement")
        self.assertEqual((r.status_code, r.json()["detail"]), (400, "Announcements are for groups."))
        ann = send(self.a, self.group, msg_type="announcement").json()
        self.assertEqual(ann["type"], "announcement")
        self.msg(conv=self.group)
        res = self.cb.get(f"/api/conversations/{self.group.id}/announcements/").json()
        self.assertEqual(([m["id"] for m in res["results"]], res["has_more"]), ([ann["id"]], False))
        ann2 = send(self.a, self.group, msg_type="announcement").json()
        res = self.cb.get(f"/api/conversations/{self.group.id}/announcements/?limit=1").json()
        self.assertEqual(([m["id"] for m in res["results"]], res["has_more"]), ([ann2["id"]], True))
        self.assertEqual(api(User.objects.create_user("e@x.com")).get(f"/api/conversations/{self.group.id}/announcements/").status_code, 404)

    def test_announce_only(self):
        url = f"/api/conversations/{self.group.id}/"
        self.assertEqual(self.cb.patch(url, {"announce_only": True}, format="json").status_code, 403)
        self.assertEqual(self.ca.patch(f"/api/conversations/{self.direct.id}/", {"announce_only": True}, format="json").status_code, 403)
        self.assertEqual(self.ca.patch(url, {"announce_only": "yes"}, format="json").status_code, 400)
        self.assertTrue(self.ca.patch(url, {"announce_only": True}, format="json").json()["announce_only"])
        r = send(self.b, self.group)
        self.assertEqual((r.status_code, r.json()["detail"]), (403, "Only admins can send messages in this group."))
        self.assertEqual(send(self.a, self.group).status_code, 201)
        self.assertFalse(self.ca.patch(url, {"announce_only": False}, format="json").json()["announce_only"])
        self.assertEqual(send(self.b, self.group).status_code, 201)


class FolderTests(Base):
    def test_crud_uniqueness_membership(self):
        r = self.cb.post("/api/folders/", {"name": " Work ", "conversation_ids": [self.direct.id, self.group.id]}, format="json")
        self.assertEqual(r.status_code, 201)
        f = r.json()
        self.assertEqual((f["name"], f["conversation_ids"]), ("Work", sorted([self.direct.id, self.group.id])))
        self.assertEqual(self.cb.post("/api/folders/", {"name": "work"}, format="json").status_code, 400)
        self.assertEqual(self.ca.post("/api/folders/", {"name": "work"}, format="json").status_code, 201)  # per user
        for bad in ["", "   ", "x" * 31, None, 5]:
            self.assertEqual(self.cb.post("/api/folders/", {"name": bad}, format="json").status_code, 400, bad)
        other = make_group(self.a, self.c)
        self.assertEqual(self.cb.post("/api/folders/", {"name": "N", "conversation_ids": [other.id]}, format="json").status_code, 400)
        f2 = self.cb.post("/api/folders/", {"name": "Fun", "conversation_ids": []}, format="json").json()
        r = self.cb.patch(f"/api/folders/{f2['id']}/", {"name": "Fun2", "order": 5, "conversation_ids": [self.group.id]}, format="json")
        self.assertEqual((r.json()["name"], r.json()["order"], r.json()["conversation_ids"]), ("Fun2", 5, [self.group.id]))
        self.assertEqual(self.cb.patch(f"/api/folders/{f2['id']}/", {"name": "WORK"}, format="json").status_code, 400)
        self.assertEqual(self.cb.patch(f"/api/folders/{f2['id']}/", {"name": "Fun2"}, format="json").status_code, 200)
        self.assertEqual(self.cb.patch(f"/api/folders/{f2['id']}/", {"conversation_ids": [other.id]}, format="json").status_code, 400)
        self.assertEqual([x["name"] for x in self.cb.get("/api/folders/").json()], ["Work", "Fun2"])
        # private
        self.assertEqual(self.ca.patch(f"/api/folders/{f['id']}/", {"name": "hax"}, format="json").status_code, 404)
        self.assertEqual(self.ca.delete(f"/api/folders/{f['id']}/").status_code, 404)
        self.assertEqual(self.cb.delete(f"/api/folders/{f['id']}/").status_code, 204)
        self.assertTrue(Conversation.objects.filter(pk=self.direct.id).exists())

    def test_max_20(self):
        for i in range(20):
            self.assertEqual(self.cb.post("/api/folders/", {"name": f"f{i}"}, format="json").status_code, 201)
        self.assertEqual(self.cb.post("/api/folders/", {"name": "one more"}, format="json").status_code, 400)

    def test_cleanup_on_leave_and_removal(self):
        f = self.cb.post("/api/folders/", {"name": "W", "conversation_ids": [self.group.id, self.direct.id]}, format="json").json()
        m = self.msg(conv=self.group)
        rem = self.cb.post("/api/reminders/", {"message_id": m["id"], "remind_at": future(hours=1)}, format="json").json()
        keep = self.msg()
        self.cb.post("/api/reminders/", {"message_id": keep["id"], "remind_at": future(hours=1)}, format="json")
        self.assertEqual(self.cb.delete(f"/api/conversations/{self.group.id}/members/{self.b.id}/").status_code, 204)
        self.assertEqual(self.cb.get("/api/folders/").json()[0]["conversation_ids"], [self.direct.id])
        self.assertEqual([r["message_id"] for r in self.cb.get("/api/reminders/").json()], [keep["id"]])
        # removal by admin
        self.cc.post("/api/folders/", {"name": "W", "conversation_ids": [self.group.id]}, format="json")
        self.assertEqual(self.ca.delete(f"/api/conversations/{self.group.id}/members/{self.c.id}/").status_code, 204)
        self.assertEqual(self.cc.get("/api/folders/").json()[0]["conversation_ids"], [])
        self.assertEqual(rem["id"] > 0, True)


class ReminderTests(Base):
    def test_create_validate_list_snooze_delete(self):
        m = self.msg()
        post = lambda c, **b: c.post("/api/reminders/", {"message_id": m["id"], **b}, format="json")
        r = post(self.cb, remind_at=future(hours=2), note="call back")
        self.assertEqual(r.status_code, 201)
        rem = r.json()
        self.assertEqual((rem["message_id"], rem["conversation_id"], rem["note"], rem["fired_at"]), (m["id"], self.direct.id, "call back", None))
        self.assertEqual(post(self.cb, remind_at=future(hours=1)).status_code, 201)
        self.assertEqual(post(self.cb, remind_at=future(seconds=2)).status_code, 400)
        self.assertEqual(post(self.cb, remind_at=future(days=366)).status_code, 400)
        self.assertEqual(post(self.cb, remind_at="nope").status_code, 400)
        self.assertEqual(post(self.cb).status_code, 400)
        self.assertEqual(post(self.cb, remind_at=future(hours=1), note="x" * 141).status_code, 400)
        self.assertEqual(post(api(self.c), remind_at=future(hours=1)).status_code, 404)
        self.assertEqual(self.cb.post("/api/reminders/", {"remind_at": future(hours=1)}, format="json").status_code, 400)
        lst = self.cb.get("/api/reminders/").json()
        self.assertEqual([x["note"] for x in lst], ["", "call back"])  # ordered by remind_at
        self.assertEqual(self.ca.get("/api/reminders/").json(), [])
        # snooze clears fired_at; other users can't touch it
        Reminder.objects.filter(pk=rem["id"]).update(fired_at=timezone.now())
        self.assertEqual(len(self.cb.get("/api/reminders/").json()), 1)
        self.assertEqual(len(self.cb.get("/api/reminders/?status=all").json()), 2)
        self.assertEqual(self.ca.post(f"/api/reminders/{rem['id']}/snooze/", {"remind_at": future(hours=3)}, format="json").status_code, 404)
        self.assertEqual(self.cb.post(f"/api/reminders/{rem['id']}/snooze/", {"remind_at": future(seconds=1)}, format="json").status_code, 400)
        s = self.cb.post(f"/api/reminders/{rem['id']}/snooze/", {"remind_at": future(hours=3)}, format="json").json()
        self.assertIsNone(s["fired_at"])
        self.assertEqual(self.ca.delete(f"/api/reminders/{rem['id']}/").status_code, 404)
        self.assertEqual(self.cb.delete(f"/api/reminders/{rem['id']}/").status_code, 204)
        self.assertEqual(self.cb.get("/api/reminders/?status=bogus").status_code, 400)

    def test_limit_and_deleted(self):
        m = self.msg()
        for i in range(100):
            Reminder.objects.create(user=self.b, message_id=m["id"], conversation=self.direct, remind_at=timezone.now() + timedelta(hours=1))
        r = self.cb.post("/api/reminders/", {"message_id": m["id"], "remind_at": future(hours=1)}, format="json")
        self.assertEqual(r.status_code, 400)
        Reminder.objects.filter(user=self.b).delete()
        self.ca.delete(f"/api/messages/{m['id']}/")
        self.assertEqual(self.cb.post("/api/reminders/", {"message_id": m["id"], "remind_at": future(hours=1)}, format="json").status_code, 400)

    def test_fire_due_exactly_once(self):
        m = self.msg()
        due = Reminder.objects.create(user=self.b, message_id=m["id"], conversation=self.direct, remind_at=timezone.now() - timedelta(seconds=1))
        Reminder.objects.create(user=self.b, message_id=m["id"], conversation=self.direct, remind_at=timezone.now() + timedelta(hours=1))
        Reminder.objects.create(user=self.a, message_id=m["id"], conversation=self.direct, remind_at=timezone.now() - timedelta(seconds=1))
        ev = features.fire_due_reminders(self.b.id)
        self.assertEqual([(e[0], e[1]["type"], e[1]["reminder"]["id"]) for e in ev], [(self.b.id, "reminder.due", due.id)])
        self.assertIsNotNone(ev[0][1]["reminder"]["fired_at"])
        self.assertEqual(features.fire_due_reminders(self.b.id), [])


class SearchTests(Base):
    def test_filters(self):
        t = self.msg()
        img = self.msg(user=self.b, msg_type="image")
        poll = send(self.a, self.group, msg_type="poll", poll={"option_count": 2}).json()
        gtext = self.msg(user=self.b, conv=self.group)
        res = self.ca.get("/api/search/messages/").json()
        self.assertEqual([m["id"] for m in res["results"]], [gtext["id"], poll["id"], img["id"], t["id"]])
        q = lambda s, c=None: [m["id"] for m in (c or self.ca).get("/api/search/messages/?" + s).json()["results"]]
        self.assertEqual(q("types=image"), [img["id"]])
        self.assertEqual(q("types=poll,image"), [poll["id"], img["id"]])
        self.assertEqual(q(f"sender={self.b.id}"), [gtext["id"], img["id"]])
        self.assertEqual(q(f"conversation_id={self.direct.id}"), [img["id"], t["id"]])
        self.assertEqual(q(f"before={poll['id']}"), [img["id"], t["id"]])
        self.assertEqual(q("from=" + future(hours=1)), [])
        self.assertEqual(q("to=" + future(hours=1)), [gtext["id"], poll["id"], img["id"], t["id"]])
        self.assertEqual(q("from=2000-01-01&to=2001-01-01"), [])
        two = self.ca.get("/api/search/messages/?limit=2").json()
        self.assertEqual((len(two["results"]), two["has_more"]), (2, True))
        for bad in ["types=bogus", "sender=x", "from=zz", "limit=x", "conversation_id=x"]:
            self.assertEqual(self.ca.get("/api/search/messages/?" + bad).status_code, 400, bad)
        # scoping: carl is only in the group; deleted excluded
        self.assertEqual(q("", self.cc), [gtext["id"], poll["id"]])
        self.assertEqual(self.cc.get(f"/api/search/messages/?conversation_id={self.direct.id}").status_code, 404)
        self.cb.delete(f"/api/messages/{gtext['id']}/")
        self.assertNotIn(gtext["id"], q(""))
        self.assertEqual(self.ca.get("/api/search/messages/?limit=500").status_code, 200)

    def test_group_history_starts_at_join(self):
        old = self.msg(conv=self.group)
        late = User.objects.create_user("late@x.com")
        ConversationMember.objects.create(conversation=self.group, user=late)
        new = self.msg(conv=self.group)
        self.assertEqual([m["id"] for m in api(late).get("/api/search/messages/").json()["results"]], [new["id"]])
        # also available as filters on the conversation list
        url = f"/api/conversations/{self.direct.id}/messages/"
        self.msg(msg_type="image")
        self.assertEqual([m["type"] for m in self.ca.get(url + "?types=image").json()["results"]], ["image"])


class V2WSTests(TransactionTestCase):
    def setUp(self):
        cache.clear()
        self.a = User.objects.create_user("a@x.com", name="Alice")
        self.b = User.objects.create_user("b@x.com", name="Bob")
        self.c = User.objects.create_user("c@x.com", name="Carl")
        self.conv, _ = services.get_or_create_direct(self.a, self.b)
        self.group = make_group(self.a, self.b, self.c)

    async def test_reaction_pin_thread_poll_broadcasts(self):
        ca, _, _ = await connect(self.a)
        cb, _, _ = await connect(self.b)
        base = {"type": "message.send", "conversation_id": self.conv.id, "ciphertext": "x", "nonce": "n"}
        await ca.send_json_to({**base, "client_id": "r"})
        root = (await recv_type(ca, "message.ack"))["message"]
        await recv_type(cb, "message.new")
        # reply in a thread -> ack/new carry thread_id, then thread.updated
        await cb.send_json_to({**base, "client_id": "t", "thread_id": root["id"]})
        ack = await recv_type(cb, "message.ack")
        self.assertEqual(ack["message"]["thread_id"], root["id"])
        tu = await recv_type(ca, "thread.updated")
        self.assertEqual((tu["root_id"], tu["reply_count"], tu["conversation_id"]), (root["id"], 1, self.conv.id))
        # invalid thread -> error frame
        await cb.send_json_to({**base, "client_id": "t2", "thread_id": 999999})
        self.assertEqual((await recv_type(cb, "error"))["detail"], "Invalid thread.")
        # reaction / pin over REST broadcast over ws
        client = api(self.b)
        await database_sync_to_async(client.put)(f"/api/messages/{root['id']}/reaction/", {"emoji": "🔥"}, format="json")
        ru = await recv_type(ca, "reaction.updated")
        self.assertEqual(ru["reactions"], [{"emoji": "🔥", "user_ids": [self.b.id]}])
        await database_sync_to_async(client.put)(f"/api/messages/{root['id']}/pin/", {"pinned": True}, format="json")
        pu = await recv_type(ca, "pin.updated")
        self.assertEqual((pu["message_id"], pu["pinned"], pu["pinned_by"], pu["pinned_count"]), (root["id"], True, self.b.id, 1))
        # deleting the reply -> thread.updated; deleting the pinned root -> pin.updated(false)
        await database_sync_to_async(client.delete)(f"/api/messages/{ack['message']['id']}/")
        tu = await recv_type(ca, "thread.updated")
        self.assertEqual(tu["reply_count"], 0)
        await database_sync_to_async(api(self.a).delete)(f"/api/messages/{root['id']}/")
        pu = await recv_type(cb, "pin.updated")  # b's own earlier pin=true frame
        if pu["pinned"]:
            pu = await recv_type(cb, "pin.updated")
        self.assertEqual((pu["pinned"], pu["pinned_count"]), (False, 0))
        await ca.disconnect()
        await cb.disconnect()

    async def test_poll_over_ws_and_vote_broadcast_and_permissions(self):
        ca, _, _ = await connect(self.a)
        cb, _, _ = await connect(self.b)
        await ca.send_json_to({"type": "message.send", "conversation_id": self.group.id, "msg_type": "poll", "ciphertext": "x",
                               "nonce": "n", "client_id": "p", "poll": {"option_count": 2, "multiple": False, "closes_at": None}})
        ack = (await recv_type(ca, "message.ack"))["message"]
        self.assertEqual(ack["poll"]["option_count"], 2)
        new = (await recv_type(cb, "message.new"))["message"]
        self.assertEqual((new["type"], new["poll"]["votes"], new["bookmarked"]), ("poll", {"0": [], "1": []}, False))
        await database_sync_to_async(api(self.b).put)(f"/api/messages/{ack['id']}/vote/", {"options": [1]}, format="json")
        pu = await recv_type(ca, "poll.updated")
        self.assertEqual((pu["poll"]["votes"]["1"], pu["poll"]["my_votes"]), ([self.b.id], []))
        # non-admin announcement / announce_only -> ws error frames
        await cb.send_json_to({"type": "message.send", "conversation_id": self.group.id, "msg_type": "announcement", "ciphertext": "x", "nonce": "n"})
        self.assertEqual((await recv_type(cb, "error"))["detail"], "Only admins can post announcements.")
        await database_sync_to_async(api(self.a).patch)(f"/api/conversations/{self.group.id}/", {"announce_only": True}, format="json")
        cu = await recv_type(cb, "conversation.updated")
        self.assertTrue(cu["conversation"]["announce_only"])
        await cb.send_json_to({"type": "message.send", "conversation_id": self.group.id, "ciphertext": "x", "nonce": "n"})
        self.assertEqual((await recv_type(cb, "error"))["detail"], "Only admins can send messages in this group.")
        await ca.send_json_to({"type": "message.send", "conversation_id": self.group.id, "msg_type": "announcement", "ciphertext": "x", "nonce": "n"})
        self.assertEqual((await recv_type(ca, "message.ack"))["message"]["type"], "announcement")
        await ca.disconnect()
        await cb.disconnect()

    async def test_bookmark_and_folder_and_reminder_updates_go_to_user_only(self):
        b1, _, _ = await connect(self.b)
        b2, _, _ = await connect(self.b)
        ca, _, _ = await connect(self.a)
        m = await database_sync_to_async(lambda: send(self.a, self.conv))()
        mid = m.json()["id"]
        client = api(self.b)
        await database_sync_to_async(client.put)(f"/api/messages/{mid}/bookmark/", {"bookmarked": True}, format="json")
        bu = await recv_type(b2, "bookmark.updated")
        self.assertEqual((bu["message_id"], bu["conversation_id"], bu["bookmarked"]), (mid, self.conv.id, True))
        await database_sync_to_async(client.post)("/api/folders/", {"name": "F", "conversation_ids": [self.conv.id]}, format="json")
        fu = await recv_type(b2, "folders.updated")
        self.assertEqual(fu["folders"][0]["conversation_ids"], [self.conv.id])
        r = await database_sync_to_async(client.post)("/api/reminders/", {"message_id": mid, "remind_at": future(hours=1)}, format="json")
        ru = await recv_type(b2, "reminder.updated")
        self.assertEqual((ru["reminder"]["id"], ru["deleted_id"]), (r.json()["id"], None))
        await database_sync_to_async(client.delete)(f"/api/reminders/{r.json()['id']}/")
        ru = await recv_type(b2, "reminder.updated")
        self.assertEqual((ru["reminder"], ru["deleted_id"]), (None, r.json()["id"]))
        # alice never receives bob's private frames
        await ca.send_json_to({"type": "ping"})
        seen = []
        while True:
            f = await ca.receive_json_from(timeout=3)
            seen.append(f["type"])
            if f["type"] == "pong":
                break
        self.assertFalse({"bookmark.updated", "folders.updated", "reminder.updated"} & set(seen))
        for c in (b1, b2, ca):
            await c.disconnect()

    async def test_due_reminder_delivery_on_connect_and_once_across_tabs(self):
        m = await database_sync_to_async(lambda: send(self.a, self.conv).json())()
        mk = lambda secs: database_sync_to_async(Reminder.objects.create)(
            user=self.b, message_id=m["id"], conversation=self.conv, remind_at=timezone.now() + timedelta(seconds=secs))
        past = await mk(-5)
        b1, _, _ = await connect(self.b)
        due = await recv_type(b1, "reminder.due")
        self.assertEqual(due["reminder"]["id"], past.id)
        self.assertIsNotNone(due["reminder"]["fired_at"])
        # second tab connecting later does not re-fire it
        b2, _, _ = await connect(self.b)
        await b2.send_json_to({"type": "ping"})
        types = []
        while True:
            f = await b2.receive_json_from(timeout=3)
            types.append(f["type"])
            if f["type"] == "pong":
                break
        self.assertNotIn("reminder.due", types)
        # periodic loop picks up newly due reminders; both tabs get the group frame once, DB fires once
        with override_settings(REMINDER_POLL_SECONDS=0.1):
            b3, _, _ = await connect(self.b)
            soon = await mk(-1)
            for tab in (b1, b3):
                f = await recv_type(tab, "reminder.due", limit=40)
                self.assertEqual(f["reminder"]["id"], soon.id)
            await b3.disconnect()
        fired = await database_sync_to_async(lambda: list(Reminder.objects.filter(user=self.b, fired_at__isnull=False).count() for _ in [0]))()
        self.assertEqual(fired, [2])
        await b1.disconnect()
        await b2.disconnect()


class ClearChatTests(Base):
    def test_clear_hides_history_for_caller_only(self):
        self.msg(self.a)
        self.msg(self.b)
        r = self.ca.post(f"/api/conversations/{self.direct.id}/clear/")
        self.assertEqual(r.status_code, 204)
        mine = self.ca.get(f"/api/conversations/{self.direct.id}/messages/").json()["results"]
        theirs = self.cb.get(f"/api/conversations/{self.direct.id}/messages/").json()["results"]
        self.assertEqual((len(mine), len(theirs)), (0, 2))
        self.assertIsNone(self.ca.get(f"/api/conversations/{self.direct.id}/").json()["last_message"])
        self.msg(self.b)
        self.assertEqual(len(self.ca.get(f"/api/conversations/{self.direct.id}/messages/").json()["results"]), 1)

    def test_non_member_cannot_clear(self):
        self.assertEqual(api(self.c).post(f"/api/conversations/{self.direct.id}/clear/").status_code, 404)
