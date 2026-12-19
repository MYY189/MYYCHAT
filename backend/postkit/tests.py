import io
import tempfile

from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.authentication import make_access_token
from accounts.models import Block, Contact, User
from social.models import SocialPost

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 40
TMP = tempfile.mkdtemp()


def api(user):
    c = APIClient()
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {make_access_token(user)}")
    return c


def up(user, name="a.png", data=PNG):
    r = api(user).post("/api/posts/media/", {"file": SimpleUploadedFile(name, data)}, format="multipart")
    return r


@override_settings(MEDIA_ROOT=TMP)
class Base(TestCase):
    def setUp(self):
        cache.clear()
        self.owner = User.objects.create_user("owner@x.com", name="Owner")
        self.adm = User.objects.create_user("adm@x.com", name="Second Admin")
        self.m1 = User.objects.create_user("m1@x.com", name="Member One")
        self.m2 = User.objects.create_user("m2@x.com", name="Member Two")
        self.out = User.objects.create_user("out@x.com", name="Outsider")
        for u in (self.adm, self.m1, self.m2):
            Contact.objects.create(owner=self.owner, contact=u)

    def space(self, kind="community"):
        sid = api(self.owner).post("/api/spaces/", {"kind": kind, "name": "Lab"}, format="json").json()["id"]
        api(self.owner).post(f"/api/spaces/{sid}/members/", {"user_ids": [self.adm.id, self.m1.id, self.m2.id]}, format="json")
        api(self.owner).patch(f"/api/spaces/{sid}/members/{self.adm.id}/", {"role": "admin"}, format="json")
        return sid


class UploadTests(Base):
    def test_kinds_and_safe_names(self):
        r = up(self.owner).json()
        self.assertEqual((r["kind"], r["mime"], r["name"]), ("image", "image/jpeg" if False else "image/png", "a.png"))
        self.assertTrue(r["url"].endswith(".png"))
        self.assertEqual(up(self.owner, "v.mp4", b"x" * 20).json()["kind"], "video")
        self.assertEqual(up(self.owner, "d.pdf", b"%PDF-1.4 x").json()["kind"], "file")
        self.assertEqual(up(self.owner, "s.mp3", b"ID3xx").json()["kind"], "audio")

    def test_dangerous_or_fake_files_are_refused(self):
        for name in ("x.html", "x.svg", "x.js", "x.exe", "noext"):
            self.assertEqual(up(self.owner, name, b"<script>").status_code, 400, name)
        self.assertEqual(up(self.owner, "fake.png", b"<html>").status_code, 400)
        self.assertEqual(up(self.owner, "fake.pdf", b"not a pdf").status_code, 400)
        self.assertEqual(up(self.owner, "e.png", b"").status_code, 400)
        self.assertEqual(APIClient().post("/api/posts/media/", {"file": SimpleUploadedFile("a.png", PNG)}, format="multipart").status_code, 401)


class SpacePostTests(Base):
    def post(self, sid, **d):
        return api(self.owner).post(f"/api/spaces/{sid}/posts/", d, format="json")

    def test_photo_video_document_in_a_channel_post(self):
        sid = self.space("channel")
        ids = [up(self.owner).json()["id"], up(self.owner, "v.mp4", b"x" * 9).json()["id"], up(self.owner, "d.pdf", b"%PDF-1 x").json()["id"]]
        r = self.post(sid, text="", media=ids)
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual([m["kind"] for m in r.json()["media"]], ["image", "video", "file"])
        feed = api(self.m1).get(f"/api/spaces/{sid}/posts/").json()["posts"]
        self.assertEqual(len(feed[0]["media"]), 3)
        # files cannot be reused or taken from someone else
        self.assertEqual(self.post(sid, text="again", media=ids[:1]).status_code, 400)
        mine = up(self.m1).json()["id"]
        self.assertEqual(self.post(sid, text="steal", media=[mine]).status_code, 400)
        self.assertEqual(self.post(sid, text="").status_code, 400)
        self.assertEqual(self.post(sid, text="x", media=list(range(1000, 1007))).status_code, 400)

    def test_poll_voting_hides_voters_and_respects_membership(self):
        sid = self.space("channel")
        r = self.post(sid, text="Lunch?", poll={"question": "Where?", "options": ["Pizza", "Sushi"]}).json()
        pid = r["poll"]["id"]
        self.assertEqual(r["poll"]["options"], [{"text": "Pizza", "votes": 0}, {"text": "Sushi", "votes": 0}])
        v = lambda u, o: api(u).post(f"/api/posts/polls/{pid}/vote/", {"options": o}, format="json")
        self.assertEqual(v(self.m1, [0]).json()["my_votes"], [0])
        self.assertEqual(v(self.m2, [0]).json()["options"][0]["votes"], 2)
        self.assertEqual(v(self.m1, [1]).json()["options"][0]["votes"], 1)  # changed vote
        self.assertEqual(v(self.m1, [0, 1]).status_code, 400)  # single choice
        self.assertEqual(v(self.m1, [5]).status_code, 400)
        self.assertEqual(v(self.m1, []).json()["my_votes"], [])  # withdrawn
        self.assertEqual(v(self.out, [0]).status_code, 404)  # not a member
        shown = api(self.m2).get(f"/api/spaces/{sid}/posts/").json()["posts"][0]["poll"]
        self.assertEqual((shown["my_votes"], shown["voters"]), ([0], 1))
        self.assertNotIn("user", str(shown).lower().replace("voters", ""))

    def test_multiple_choice_and_closed_poll(self):
        sid = self.space("channel")
        r = self.post(sid, text="", poll={"question": "Pick", "options": ["a", "b", "c"], "multiple": True}).json()
        self.assertEqual(api(self.m1).post(f"/api/posts/polls/{r['poll']['id']}/vote/", {"options": [0, 2]}, format="json").json()["my_votes"], [0, 2])
        self.assertEqual(self.post(sid, text="", poll={"question": "Q", "options": ["a"]}).status_code, 400)
        self.assertEqual(self.post(sid, text="", poll={"question": "Q", "options": ["a", "A"]}).status_code, 400)
        self.assertEqual(self.post(sid, text="", poll={"question": "Q", "options": ["a", "b"], "closes_at": "2000-01-01T00:00:00Z"}).status_code, 400)
        p = self.post(sid, text="", poll={"question": "Soon", "options": ["a", "b"], "closes_at": (timezone.now() + timezone.timedelta(hours=1)).isoformat()}).json()
        from postkit.models import Poll
        Poll.objects.filter(pk=p["poll"]["id"]).update(closes_at=timezone.now() - timezone.timedelta(minutes=1))
        self.assertEqual(api(self.m1).post(f"/api/posts/polls/{p['poll']['id']}/vote/", {"options": [0]}, format="json").status_code, 400)
        self.assertTrue(api(self.m1).get(f"/api/spaces/{sid}/posts/").json()["posts"][-1]["poll"]["closed"])

    def test_mentions_only_admins_and_commenters_never_hidden_members(self):
        sid = self.space("community")
        # tagging a plain member is dropped, so member names are never confirmed to others
        r = self.post(sid, text="Hi @Member One and @Second Admin", mentions=[{"id": self.m1.id}, {"id": self.adm.id}]).json()
        self.assertEqual(r["mentions"], [{"id": self.adm.id, "name": "Second Admin"}])
        # list for members: admins only until someone comments
        names = lambda u, q="": [x["name"] for x in api(u).get(f"/api/spaces/{sid}/mentionables/{q}").json()]
        self.assertEqual(sorted(names(self.m2)), ["Owner", "Second Admin"])
        pid = r["id"]
        api(self.m1).post(f"/api/spaces/{sid}/posts/{pid}/comments/", {"text": "first!"}, format="json")
        self.assertEqual(sorted(names(self.m2, f"?post={pid}")), ["Member One", "Owner", "Second Admin"])
        c = api(self.m2).post(f"/api/spaces/{sid}/posts/{pid}/comments/", {"text": "thanks @Member One", "mentions": [{"id": self.m1.id}, {"id": self.out.id}]}, format="json").json()
        self.assertEqual(c["mentions"], [{"id": self.m1.id, "name": "Member One"}])
        self.assertEqual(api(self.out).get(f"/api/spaces/{sid}/mentionables/").status_code, 404)

    def test_mention_must_really_be_in_the_text_and_name_comes_from_server(self):
        sid = self.space("channel")
        r = self.post(sid, text="no tag here", mentions=[{"id": self.adm.id, "name": "Fake"}]).json()
        self.assertEqual(r["mentions"], [])

    def test_comment_with_one_file(self):
        sid = self.space("community")
        pid = self.post(sid, text="hello").json()["id"]
        f = up(self.m1).json()["id"]
        c = api(self.m1).post(f"/api/spaces/{sid}/posts/{pid}/comments/", {"text": "", "media": [f]}, format="json")
        self.assertEqual(c.status_code, 201, c.content)
        self.assertEqual(c.json()["media"][0]["kind"], "image")
        two = [up(self.m1).json()["id"], up(self.m1).json()["id"]]
        self.assertEqual(api(self.m1).post(f"/api/spaces/{sid}/posts/{pid}/comments/", {"media": two}, format="json").status_code, 400)

    def test_deleting_a_post_removes_files_and_poll(self):
        from postkit.models import Media, Poll
        sid = self.space("channel")
        f = up(self.owner).json()["id"]
        r = self.post(sid, text="x", media=[f], poll={"question": "Q", "options": ["a", "b"]}).json()
        api(self.owner).delete(f"/api/spaces/{sid}/posts/{r['id']}/")
        self.assertFalse(Media.objects.filter(pk=f).exists())
        self.assertFalse(Poll.objects.filter(ref_id=r["id"]).exists())


class FeedExtrasTests(Base):
    def setUp(self):
        super().setUp()
        for u in (self.owner, self.m1, self.m2, self.out):
            api(u).get("/api/social/me/")

    def test_media_poll_and_mentions_in_a_feed_post(self):
        f = up(self.owner, "v.mp4", b"x" * 12).json()["id"]
        r = api(self.owner).post("/api/social/posts/", {"text": "Watch @Member One", "media": [f], "mentions": [{"id": self.m1.id}],
                                                          "poll": {"question": "Good?", "options": ["Yes", "No"]}}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        p = r.json()
        self.assertEqual((p["media"][0]["kind"], p["mentions"][0]["id"], p["poll"]["question"]), ("video", self.m1.id, "Good?"))
        # the mentioned person finds it in the Mentions tab, others do not
        tab = lambda u: [x["id"] for x in api(u).get("/api/social/feed/?tab=mentions").json()["posts"]]
        self.assertEqual(tab(self.m1), [p["id"]])
        self.assertEqual(tab(self.m2), [])
        v = api(self.m2).post(f"/api/posts/polls/{p['poll']['id']}/vote/", {"options": [1]}, format="json").json()
        self.assertEqual(v["options"][1]["votes"], 1)
        self.assertEqual(api(self.m2).get("/api/social/feed/").json()["posts"][0]["poll"]["my_votes"], [1])

    def test_private_account_poll_cannot_be_voted_by_strangers(self):
        api(self.owner).patch("/api/social/me/", {"is_private": True}, format="json")
        p = api(self.owner).post("/api/social/posts/", {"text": "", "poll": {"question": "Q", "options": ["a", "b"]}}, format="json").json()
        self.assertEqual(api(self.m2).post(f"/api/posts/polls/{p['poll']['id']}/vote/", {"options": [0]}, format="json").status_code, 404)

    def test_replies_can_have_files_but_not_polls(self):
        root = api(self.owner).post("/api/social/posts/", {"text": "root"}, format="json").json()
        f = up(self.m1).json()["id"]
        ok = api(self.m1).post("/api/social/posts/", {"text": "", "parent_id": root["id"], "media": [f]}, format="json")
        self.assertEqual(ok.status_code, 201, ok.content)
        bad = api(self.m1).post("/api/social/posts/", {"text": "x", "parent_id": root["id"], "poll": {"question": "Q", "options": ["a", "b"]}}, format="json")
        self.assertEqual(bad.status_code, 400)

    def test_mentions_skip_blocked_and_people_without_a_feed_profile(self):
        Block.objects.create(blocker=self.m1, blocked=self.owner)
        ghost = User.objects.create_user("ghost@x.com", name="Ghost")
        r = api(self.owner).post("/api/social/posts/", {"text": "@Member One @Ghost @Member Two", "mentions": [{"id": self.m1.id}, {"id": ghost.id}, {"id": self.m2.id}]}, format="json").json()
        self.assertEqual([m["name"] for m in r["mentions"]], ["Member Two"])

    def test_mention_suggestions_prefer_people_you_follow(self):
        api(self.owner).put(f"/api/social/follow/{self.m2.id}/")
        names = [x["name"] for x in api(self.owner).get("/api/social/mentionables/").json()]
        self.assertEqual(names[0], "Member Two")
        self.assertNotIn("Owner", names)
        self.assertEqual([x["name"] for x in api(self.owner).get("/api/social/mentionables/?q=out").json()], ["Outsider"])

    def test_deleting_a_post_cleans_up_replies_media_and_polls(self):
        from postkit.models import Media
        root = api(self.owner).post("/api/social/posts/", {"text": "root", "poll": {"question": "Q", "options": ["a", "b"]}}, format="json").json()
        f = up(self.m1).json()["id"]
        api(self.m1).post("/api/social/posts/", {"text": "r", "parent_id": root["id"], "media": [f]}, format="json")
        api(self.owner).delete(f"/api/social/posts/{root['id']}/")
        self.assertFalse(Media.objects.filter(pk=f).exists())
        self.assertFalse(SocialPost.objects.exists())
