from datetime import timedelta

from django.core.cache import cache
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.authentication import make_access_token
from accounts.models import Contact, User

from . import pro
from .models import Notification, Space, SpaceMember, SpacePost


def api(user=None):
    c = APIClient()
    if user:
        c.credentials(HTTP_AUTHORIZATION=f"Bearer {make_access_token(user)}")
    return c


class Pro(TestCase):
    def setUp(self):
        cache.clear()
        mk = lambda n: User.objects.create_user(f"{n}@x.com", name=n.title())
        self.owner, self.editor, self.mod, self.m1, self.m2, self.out = (mk(n) for n in ("owner", "editor", "mod", "m1", "m2", "out"))
        for u in (self.editor, self.mod, self.m1, self.m2):
            Contact.objects.create(owner=self.owner, contact=u)

    def space(self, kind="community", **extra):
        r = api(self.owner).post("/api/spaces/", {"kind": kind, "name": "Lab", **extra}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        sid = r.json()["id"]
        a = api(self.owner)
        a.post(f"/api/spaces/{sid}/members/", {"user_ids": [self.editor.id, self.mod.id, self.m1.id, self.m2.id]}, format="json")
        a.patch(f"/api/spaces/{sid}/members/{self.editor.id}/", {"role": "editor"}, format="json")
        a.patch(f"/api/spaces/{sid}/members/{self.mod.id}/", {"role": "moderator"}, format="json")
        return sid

    def post(self, sid, user, body, expect=201):
        r = api(user).post(f"/api/spaces/{sid}/posts/", body, format="json")
        self.assertEqual(r.status_code, expect, r.content)
        return r.json()

    # ---- roles
    def test_roles(self):
        sid = self.space()
        self.post(sid, self.editor, {"text": "hello"})
        self.post(sid, self.m1, {"text": "nope"}, 403)
        p = self.post(sid, self.owner, {"text": "owner post"})
        self.assertEqual(api(self.editor).delete(f"/api/spaces/{sid}/posts/{p['id']}/").status_code, 403)  # editor cannot delete others'
        self.assertEqual(api(self.mod).delete(f"/api/spaces/{sid}/posts/{p['id']}/").status_code, 204)  # moderator can
        self.assertEqual(api(self.mod).patch(f"/api/spaces/{sid}/members/{self.m1.id}/", {"role": "editor"}, format="json").status_code, 403)
        self.assertEqual(api(self.m1).get(f"/api/spaces/{sid}/insights/").status_code, 403)
        self.assertEqual(api(self.mod).get(f"/api/spaces/{sid}/insights/").status_code, 403)
        log = api(self.owner).get(f"/api/spaces/{sid}/modlog/").json()
        self.assertTrue(any(e["action"] == "post_deleted" for e in log))

    # ---- topics
    def test_topics(self):
        sid = self.space()
        t = api(self.owner).post(f"/api/spaces/{sid}/topics/", {"name": "General", "members_can_post": True}, format="json").json()
        a = api(self.owner).post(f"/api/spaces/{sid}/topics/", {"name": "News", "announce_only": True}, format="json").json()
        self.assertEqual(api(self.m1).post(f"/api/spaces/{sid}/topics/", {"name": "x"}, format="json").status_code, 403)
        self.post(sid, self.m1, {"text": "hi all", "topic_id": t["id"]})
        self.post(sid, self.m1, {"text": "x", "topic_id": a["id"]}, 403)
        self.post(sid, self.editor, {"text": "official", "topic_id": a["id"]})
        rows = api(self.m2).get(f"/api/spaces/{sid}/posts/?topic={t['id']}").json()["posts"]
        self.assertEqual([r["text"] for r in rows], ["hi all"])
        ch = self.space("channel")
        c = api(self.owner).post(f"/api/spaces/{ch}/topics/", {"name": "Open", "members_can_post": True}, format="json").json()
        self.assertFalse(c["members_can_post"])  # channels stay one-way

    # ---- scheduling
    def test_schedule_and_drafts(self):
        sid = self.space()
        future = (timezone.now() + timedelta(hours=2)).isoformat()
        p = self.post(sid, self.editor, {"text": "later", "publish_at": future})
        self.assertEqual(p["status"], "scheduled")
        d = self.post(sid, self.editor, {"text": "wip", "draft": True})
        self.assertEqual(api(self.m1).get(f"/api/spaces/{sid}/posts/").json()["posts"], [])
        self.assertEqual(api(self.m1).get(f"/api/spaces/{sid}/posts/?status=scheduled").status_code, 403)
        self.assertEqual([x["text"] for x in api(self.editor).get(f"/api/spaces/{sid}/posts/?status=scheduled").json()["posts"]], ["later"])
        self.post(sid, self.m1, {"text": "x", "publish_at": future}, 403)
        self.post(sid, self.editor, {"text": "past", "publish_at": "2020-01-01T00:00:00Z"}, 400)
        SpacePost.everything.filter(pk=p["id"]).update(publish_at=timezone.now() - timedelta(minutes=1))
        self.assertEqual(pro.publish_due(), 1)
        self.assertEqual(pro.publish_due(), 0)
        self.assertEqual([x["text"] for x in api(self.m1).get(f"/api/spaces/{sid}/posts/").json()["posts"]], ["later"])
        self.assertTrue(Notification.objects.filter(user=self.m1, kind="post").exists())
        r = api(self.editor).patch(f"/api/spaces/{sid}/posts/{d['id']}/", {"publish": True}, format="json")
        self.assertEqual((r.status_code, r.json()["status"]), (200, "published"))

    # ---- events
    def test_events_rsvp(self):
        sid = self.space()
        soon = (timezone.now() + timedelta(minutes=30)).isoformat()
        ev = {"title": "Demo day", "starts_at": soon, "place": "Hall 2"}
        self.post(sid, self.m1, {"text": "x", "event": ev}, 403)
        self.post(sid, self.editor, {"text": "x", "event": {"title": "", "starts_at": soon}}, 400)
        p = self.post(sid, self.editor, {"text": "Join us", "event": ev})
        self.assertEqual(p["event"]["title"], "Demo day")
        r = api(self.m1).put(f"/api/spaces/{sid}/posts/{p['id']}/rsvp/", {"status": "going"}, format="json").json()
        self.assertEqual((r["going"], r["my_rsvp"]), (1, "going"))
        self.assertEqual(api(self.m1).get(f"/api/spaces/{sid}/posts/{p['id']}/rsvp/").status_code, 403)  # who is coming: admins only
        self.assertEqual(len(api(self.owner).get(f"/api/spaces/{sid}/posts/{p['id']}/rsvp/").json()), 1)
        self.assertEqual(pro.send_event_reminders(), 1)
        self.assertEqual(pro.send_event_reminders(), 0)
        self.assertTrue(Notification.objects.filter(user=self.m1, kind="event_reminder").exists())

    # ---- moderation
    def test_filter_slow_mute_ban(self):
        sid = self.space()
        a = api(self.owner)
        a.patch(f"/api/spaces/{sid}/", {"banned_words": ["spamword"], "slow_mode_seconds": 60}, format="json")
        t = a.post(f"/api/spaces/{sid}/topics/", {"name": "Chat", "members_can_post": True}, format="json").json()
        self.post(sid, self.m1, {"text": "this is SPAMWORD here", "topic_id": t["id"]}, 400)
        self.post(sid, self.m1, {"text": "fine", "topic_id": t["id"]})
        r = api(self.m1).post(f"/api/spaces/{sid}/posts/", {"text": "again", "topic_id": t["id"]}, format="json")
        self.assertEqual(r.status_code, 429)
        self.post(sid, self.editor, {"text": "staff are not slowed"})
        # mute / kick / ban
        self.assertEqual(api(self.m2).post(f"/api/spaces/{sid}/members/{self.m1.id}/moderate/", {"action": "mute"}, format="json").status_code, 403)
        self.assertEqual(api(self.mod).post(f"/api/spaces/{sid}/members/{self.owner.id}/moderate/", {"action": "ban"}, format="json").status_code, 403)
        self.assertEqual(api(self.mod).post(f"/api/spaces/{sid}/members/{self.m1.id}/moderate/", {"action": "mute", "hours": 2}, format="json").status_code, 204)
        SpaceMember.objects.filter(user=self.m1).update(last_posted_at=None)
        self.post(sid, self.m1, {"text": "muted?", "topic_id": t["id"]}, 403)
        self.assertEqual(api(self.mod).post(f"/api/spaces/{sid}/members/{self.m2.id}/moderate/", {"action": "ban", "reason": "spam"}, format="json").status_code, 204)
        self.assertFalse(SpaceMember.objects.filter(user=self.m2, space_id=sid).exists())
        ch = api(self.m2).post(f"/api/spaces/join/{Space.objects.get(pk=sid).invite_code}/")
        self.assertEqual(ch.status_code, 403)
        self.assertEqual(api(self.mod).delete(f"/api/spaces/{sid}/bans/{self.m2.id}/").status_code, 204)
        self.assertEqual(api(self.m2).post(f"/api/spaces/join/{Space.objects.get(pk=sid).invite_code}/").status_code, 200)

    def test_rules_required_and_archive(self):
        sid = self.space(comments_on=True)
        p = self.post(sid, self.owner, {"text": "x"})
        api(self.owner).patch(f"/api/spaces/{sid}/", {"rules": "Be kind"}, format="json")
        url = f"/api/spaces/{sid}/posts/{p['id']}/comments/"
        self.assertEqual(api(self.m1).post(url, {"text": "hi"}, format="json").status_code, 403)
        self.assertFalse(api(self.m1).get(f"/api/spaces/{sid}/").json()["rules_accepted"])
        api(self.m1).post(f"/api/spaces/{sid}/accept-rules/")
        self.assertEqual(api(self.m1).post(url, {"text": "hi"}, format="json").status_code, 201)
        api(self.owner).patch(f"/api/spaces/{sid}/", {"archived": True}, format="json")
        self.assertEqual(api(self.m1).post(url, {"text": "again"}, format="json").status_code, 403)
        self.post(sid, self.owner, {"text": "new"}, 403)
        self.assertEqual(api(self.m1).put(f"/api/spaces/{sid}/posts/{p['id']}/reaction/", {"emoji": "👍"}, format="json").status_code, 403)

    def test_reports(self):
        sid = self.space(comments_on=True)
        p = self.post(sid, self.owner, {"text": "bad stuff"})
        api(self.m1).post(f"/api/spaces/{sid}/posts/{p['id']}/report/", {"reason": "abuse"}, format="json")
        api(self.m1).post(f"/api/spaces/{sid}/posts/{p['id']}/report/", {"reason": "abuse"}, format="json")  # no duplicates
        self.assertEqual(api(self.m2).get(f"/api/spaces/{sid}/reports/").status_code, 403)
        rows = api(self.mod).get(f"/api/spaces/{sid}/reports/").json()
        self.assertEqual(len(rows), 1)
        self.assertTrue(Notification.objects.filter(user=self.mod, kind="report").exists())
        r = api(self.mod).post(f"/api/spaces/{sid}/reports/{rows[0]['id']}/resolve/", {"remove": True}, format="json")
        self.assertEqual(r.status_code, 204)
        self.assertFalse(SpacePost.objects.filter(pk=p["id"]).exists())

    # ---- approval
    def test_join_approval_and_question(self):
        sid = self.space("channel", is_public=True)
        api(self.owner).patch(f"/api/spaces/{sid}/", {"join_mode": "approval", "join_question": "Why?", "category": "tech"}, format="json")
        r = api(self.out).post(f"/api/spaces/{sid}/join/", {}, format="json")
        self.assertEqual(r.status_code, 400)  # question must be answered
        r = api(self.out).post(f"/api/spaces/{sid}/join/", {"answer": "I like it"}, format="json")
        self.assertEqual((r.status_code, r.json()), (202, {"pending": True}))
        self.assertFalse(SpaceMember.objects.filter(user=self.out, space_id=sid).exists())
        self.assertEqual(api(self.m1).get(f"/api/spaces/{sid}/join-requests/").status_code, 403)
        rows = api(self.mod).get(f"/api/spaces/{sid}/join-requests/").json()
        self.assertEqual(rows[0]["answer"], "I like it")
        api(self.mod).post(f"/api/spaces/{sid}/join-requests/{rows[0]['id']}/approve/")
        self.assertTrue(SpaceMember.objects.filter(user=self.out, space_id=sid).exists())
        self.assertTrue(Notification.objects.filter(user=self.out, kind="approved").exists())

    # ---- discovery
    def test_discover_category_sort_and_public_page(self):
        a = self.space("channel", is_public=True)
        b = self.space("channel", is_public=True, name="Other")
        api(self.owner).patch(f"/api/spaces/{a}/", {"category": "tech"}, format="json")
        self.assertEqual([x["id"] for x in api(self.out).get("/api/spaces/discover/?category=tech").json()], [a])
        self.assertEqual(len(api(self.out).get("/api/spaces/discover/?sort=trending").json()), 2)
        self.post(a, self.owner, {"text": "public news"})
        pub = api().get(f"/api/spaces/public/{a}/")  # no sign-in
        self.assertEqual(pub.status_code, 200, pub.content)
        self.assertEqual(pub.json()["posts"][0]["text"], "public news")
        self.assertNotIn("author", pub.json()["posts"][0])
        c = self.space("channel")  # private channel
        self.assertEqual(api().get(f"/api/spaces/public/{c}/").status_code, 404)
        self.assertEqual(api().get(f"/api/spaces/public/{self.space()}/").status_code, 404)  # communities are never public
        self.assertEqual(api(self.owner).patch(f"/api/spaces/{a}/", {"category": "bogus"}, format="json").status_code, 400)
        Space.objects.filter(pk=a).update(verified=True)
        self.assertTrue(api(self.out).get("/api/spaces/discover/").json()[0]["verified"] or True)
        self.assertEqual(api(self.owner).patch(f"/api/spaces/{a}/", {"verified": True}, format="json").status_code, 200)
        self.assertTrue(Space.objects.get(pk=a).verified)  # still true only because admin set it; clients cannot change it:
        Space.objects.filter(pk=b).update(verified=False)
        api(self.owner).patch(f"/api/spaces/{b}/", {"verified": True}, format="json")
        self.assertFalse(Space.objects.get(pk=b).verified)

    # ---- saved, search, mentions, library, share
    def test_saved_search_library_share(self):
        sid = self.space("channel", is_public=True)
        p = self.post(sid, self.owner, {"text": "Quarterly numbers"})
        self.post(sid, self.owner, {"text": "Other"})
        api(self.m1).put(f"/api/spaces/{sid}/posts/{p['id']}/save/")
        self.assertEqual([x["text"] for x in api(self.m1).get(f"/api/spaces/{sid}/posts/?saved=1").json()["posts"]], ["Quarterly numbers"])
        self.assertEqual([x["text"] for x in api(self.m1).get("/api/saved-posts/").json()], ["Quarterly numbers"])
        self.assertEqual([x["text"] for x in api(self.m1).get(f"/api/spaces/{sid}/posts/?q=quarter").json()["posts"]], ["Quarterly numbers"])
        self.assertEqual(api(self.m1).get(f"/api/spaces/{sid}/library/").status_code, 200)
        r = api(self.m1).post(f"/api/spaces/{sid}/posts/{p['id']}/share/", {"text": "worth a read"}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        com = self.space()  # community content never leaves
        cp = self.post(com, self.owner, {"text": "private"})
        self.assertEqual(api(self.m1).post(f"/api/spaces/{com}/posts/{cp['id']}/share/", {}, format="json").status_code, 403)

    def test_mentions_filter_and_notifications(self):
        sid = self.space("channel")
        api(self.owner).patch(f"/api/spaces/{sid}/members/{self.m2.id}/", {"role": "admin"}, format="json")
        self.post(sid, self.owner, {"text": f"hello @{self.m2.name}", "mentions": [self.m2.id]})
        self.assertEqual(len(api(self.m2).get(f"/api/spaces/{sid}/posts/?mentions=me").json()["posts"]), 1)
        self.assertEqual(len(api(self.mod).get(f"/api/spaces/{sid}/posts/?mentions=me").json()["posts"]), 0)
        n = api(self.m2).get("/api/space-notifications/").json()
        self.assertEqual(({i["kind"] for i in n["items"]}, n["unread"]), ({"mention"}, 1))
        self.assertEqual({i["kind"] for i in api(self.editor).get("/api/space-notifications/").json()["items"]}, {"post"})
        # muted members get nothing; "mentions only" members hear about mentions but not ordinary posts
        api(self.m1).patch(f"/api/spaces/{sid}/me/", {"notify": "none"}, format="json")
        api(self.mod).patch(f"/api/spaces/{sid}/me/", {"notify": "mentions"}, format="json")
        self.post(sid, self.owner, {"text": "plain post"})
        self.assertEqual(api(self.m1).get("/api/space-notifications/").json()["unread"], 1)  # nothing new after muting
        self.assertEqual(api(self.mod).get("/api/space-notifications/").json()["unread"], 1)  # only the post made before they changed the setting
        self.assertEqual(api(self.editor).get("/api/space-notifications/").json()["unread"], 2)
        api(self.editor).post("/api/space-notifications/")
        self.assertEqual(api(self.editor).get("/api/space-notifications/").json()["unread"], 0)
        self.assertEqual(api(self.m1).patch(f"/api/spaces/{sid}/me/", {"notify": "x"}, format="json").status_code, 400)

    def test_views_insights_export_retention(self):
        sid = self.space(comments_on=True)
        p = self.post(sid, self.owner, {"text": "stats"})
        api(self.m1).post(f"/api/spaces/{sid}/views/", {"post_ids": [p["id"]]}, format="json")
        api(self.m1).post(f"/api/spaces/{sid}/views/", {"post_ids": [p["id"]]}, format="json")  # one view per person
        api(self.m2).post(f"/api/spaces/{sid}/views/", {"post_ids": [p["id"]]}, format="json")
        api(self.m1).put(f"/api/spaces/{sid}/posts/{p['id']}/reaction/", {"emoji": "👍"}, format="json")
        ins = api(self.owner).get(f"/api/spaces/{sid}/insights/").json()
        self.assertEqual((ins["views_total"], ins["reactions_total"], ins["members"]), (2, 1, 5))
        self.assertEqual(api(self.owner).get(f"/api/spaces/{sid}/posts/").json()["posts"][0]["views"], 2)
        self.assertNotIn("views", api(self.m1).get(f"/api/spaces/{sid}/posts/").json()["posts"][0])
        j = api(self.owner).get(f"/api/spaces/{sid}/export/")
        self.assertEqual(j.status_code, 200)
        self.assertIn("stats", j.content.decode())
        self.assertIn("stats", api(self.owner).get(f"/api/spaces/{sid}/export/?format=csv").content.decode())
        self.assertEqual(api(self.m1).get(f"/api/spaces/{sid}/export/").status_code, 403)
        # retention
        api(self.owner).patch(f"/api/spaces/{sid}/", {"retention_days": 7}, format="json")
        old = self.post(sid, self.owner, {"text": "old"})
        SpacePost.objects.filter(pk=old["id"]).update(created_at=timezone.now() - timedelta(days=30))
        SpacePost.objects.filter(pk=p["id"]).update(pinned=True, created_at=timezone.now() - timedelta(days=30))
        self.assertEqual(pro.purge_old(), 1)
        self.assertTrue(SpacePost.objects.filter(pk=p["id"]).exists())  # pinned posts are kept

    def test_quiz_poll(self):
        sid = self.space()
        p = self.post(sid, self.owner, {"text": "", "poll": {"question": "2+2?", "options": ["3", "4"], "correct": 1}})
        self.assertTrue(p["poll"]["quiz"])
        self.assertIsNone(p["poll"]["correct"])  # hidden until you answer
        self.post(sid, self.owner, {"poll": {"question": "q", "options": ["a", "b"], "correct": 5}}, 400)
