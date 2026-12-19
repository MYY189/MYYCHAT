from django.core.cache import cache
from django.test import TestCase
from rest_framework.test import APIClient

from accounts.authentication import make_access_token
from accounts.models import Block, Contact, User

from .models import SocialPost


def api(user):
    c = APIClient()
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {make_access_token(user)}")
    return c


class Base(TestCase):
    def setUp(self):
        cache.clear()
        self.a = User.objects.create_user("amy@x.com", name="Amy")
        self.b = User.objects.create_user("ben@x.com", name="Ben")
        self.c = User.objects.create_user("cat@x.com", name="Cat")
        self.d = User.objects.create_user("dan@x.com", name="Dan")
        self.h = {}
        for u in (self.a, self.b, self.c, self.d):
            self.h[u.id] = api(u).get("/api/social/me/").json()["handle"]

    def post(self, u, text="hello", **kw):
        r = api(u).post("/api/social/posts/", {"text": text, **kw}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        return r.json()

    def follow(self, u, target):
        return api(u).put(f"/api/social/follow/{target.id}/").json()["relationship"]


class ProfileTests(Base):
    def test_handle_is_made_from_email_and_is_unique(self):
        self.assertEqual(self.h[self.a.id], "amy")
        e = User.objects.create_user("amy@other.com", name="Amy2")
        h = api(e).get("/api/social/me/").json()["handle"]
        self.assertNotEqual(h, "amy")

    def test_change_handle_and_privacy(self):
        r = api(self.a).patch("/api/social/me/", {"handle": "@Amy_W", "is_private": True}, format="json").json()
        self.assertEqual((r["handle"], r["is_private"]), ("amy_w", True))
        self.assertEqual(api(self.b).patch("/api/social/me/", {"handle": "amy_w"}, format="json").status_code, 409)
        self.assertEqual(api(self.b).patch("/api/social/me/", {"handle": "a!"}, format="json").status_code, 400)
        self.assertEqual(api(self.b).patch("/api/social/me/", {"is_private": "yes"}, format="json").status_code, 400)


class PostTests(Base):
    def test_validation(self):
        self.assertEqual(api(self.a).post("/api/social/posts/", {"text": "  "}, format="json").status_code, 400)
        self.assertEqual(api(self.a).post("/api/social/posts/", {"text": "x" * 501}, format="json").status_code, 400)

    def test_public_post_shows_in_for_you_and_in_following_only_if_followed(self):
        self.post(self.a, "public hello")
        texts = lambda u, tab: [p["text"] for p in api(u).get(f"/api/social/feed/?tab={tab}").json()["posts"]]
        self.assertIn("public hello", texts(self.b, "foryou"))
        self.assertNotIn("public hello", texts(self.b, "following"))
        self.follow(self.b, self.a)
        self.assertIn("public hello", texts(self.b, "following"))

    def test_replies_like_and_delete(self):
        p = self.post(self.a, "root")
        r = self.post(self.b, "reply", parent_id=p["id"])
        t = api(self.c).get(f"/api/social/posts/{p['id']}/").json()
        self.assertEqual([x["text"] for x in t["replies"]], ["reply"])
        self.assertEqual(t["post"]["reply_count"], 1)
        self.assertEqual(api(self.c).put(f"/api/social/posts/{p['id']}/like/").json()["like_count"], 1)
        self.assertTrue(api(self.c).get(f"/api/social/posts/{p['id']}/").json()["post"]["liked"])
        self.assertEqual(api(self.c).delete(f"/api/social/posts/{p['id']}/like/").json()["like_count"], 0)
        # replies are not in the main feed
        feed = [x["id"] for x in api(self.c).get("/api/social/feed/").json()["posts"]]
        self.assertIn(p["id"], feed)
        self.assertNotIn(r["id"], feed)
        # only the author can delete
        self.assertEqual(api(self.b).delete(f"/api/social/posts/{p['id']}/").status_code, 404)
        self.assertEqual(api(self.a).delete(f"/api/social/posts/{p['id']}/").status_code, 204)
        self.assertFalse(SocialPost.objects.filter(pk=r["id"]).exists())  # replies go with it

    def test_pagination(self):
        for i in range(25):
            self.post(self.a, f"n{i}")
        r = api(self.b).get("/api/social/feed/").json()
        self.assertEqual(len(r["posts"]), 20)
        r2 = api(self.b).get(f"/api/social/feed/?before={r['next']}").json()
        self.assertEqual(len(r2["posts"]), 5)
        self.assertIsNone(r2["next"])


class PrivateAccountTests(Base):
    def setUp(self):
        super().setUp()
        api(self.a).patch("/api/social/me/", {"is_private": True}, format="json")
        self.secret = self.post(self.a, "secret post")

    def test_stranger_cannot_see_posts_anywhere(self):
        b = api(self.b)
        self.assertNotIn("secret post", [p["text"] for p in b.get("/api/social/feed/").json()["posts"]])
        self.assertEqual(b.get(f"/api/social/posts/{self.secret['id']}/").status_code, 404)
        self.assertEqual(b.put(f"/api/social/posts/{self.secret['id']}/like/").status_code, 404)
        self.assertEqual(b.post("/api/social/posts/", {"text": "hi", "parent_id": self.secret["id"]}, format="json").status_code, 404)
        prof = b.get(f"/api/social/people/{self.h[self.a.id]}/").json()
        self.assertFalse(prof["can_view"])
        self.assertIsNone(prof["posts"])
        self.assertEqual(b.get(f"/api/social/people/{self.h[self.a.id]}/posts/").json()["posts"], [])
        self.assertEqual(b.get(f"/api/social/people/{self.h[self.a.id]}/followers/").status_code, 403)

    def test_follow_creates_request_until_approved(self):
        self.assertEqual(self.follow(self.b, self.a), "requested")
        self.assertEqual(api(self.b).get(f"/api/social/people/{self.h[self.a.id]}/").json()["relationship"], "requested")
        self.assertEqual(api(self.b).get(f"/api/social/posts/{self.secret['id']}/").status_code, 404)
        self.assertEqual(api(self.a).get("/api/social/me/").json()["pending_requests"], 1)
        self.assertEqual([x["id"] for x in api(self.a).get("/api/social/requests/").json()], [self.b.id])
        self.assertEqual(api(self.a).post(f"/api/social/requests/{self.b.id}/", {"accept": True}, format="json").status_code, 204)
        self.assertEqual(api(self.b).get(f"/api/social/posts/{self.secret['id']}/").status_code, 200)
        self.assertIn("secret post", [p["text"] for p in api(self.b).get("/api/social/feed/?tab=following").json()["posts"]])

    def test_decline_and_cancel(self):
        self.follow(self.b, self.a)
        api(self.a).post(f"/api/social/requests/{self.b.id}/", {"accept": False}, format="json")
        self.assertEqual(api(self.b).get(f"/api/social/people/{self.h[self.a.id]}/").json()["relationship"], "none")
        self.follow(self.c, self.a)
        api(self.c).delete(f"/api/social/follow/{self.a.id}/")
        self.assertEqual(api(self.a).get("/api/social/requests/").json(), [])

    def test_removing_a_follower_hides_posts_again(self):
        self.follow(self.b, self.a)
        api(self.a).post(f"/api/social/requests/{self.b.id}/", {"accept": True}, format="json")
        api(self.a).delete(f"/api/social/followers/{self.b.id}/")
        self.assertEqual(api(self.b).get(f"/api/social/posts/{self.secret['id']}/").status_code, 404)

    def test_going_public_approves_pending_requests(self):
        self.follow(self.b, self.a)
        api(self.a).patch("/api/social/me/", {"is_private": False}, format="json")
        self.assertEqual(api(self.b).get(f"/api/social/people/{self.h[self.a.id]}/").json()["relationship"], "following")

    def test_private_replies_hidden_from_non_followers(self):
        pub = self.post(self.b, "public root")
        self.post(self.a, "private reply", parent_id=pub["id"])
        self.assertEqual(api(self.c).get(f"/api/social/posts/{pub['id']}/").json()["replies"], [])
        self.assertEqual(len(api(self.a).get(f"/api/social/posts/{pub['id']}/").json()["replies"]), 1)

    def test_owner_always_sees_own(self):
        self.assertEqual(api(self.a).get(f"/api/social/posts/{self.secret['id']}/").status_code, 200)

    def test_no_follow_request_cannot_be_forged_for_a_public_account(self):
        self.assertEqual(api(self.a).post(f"/api/social/requests/{self.b.id}/", {"accept": True}, format="json").status_code, 404)


class PeopleTests(Base):
    def test_cannot_follow_self_and_block_rules(self):
        self.assertEqual(api(self.a).put(f"/api/social/follow/{self.a.id}/").status_code, 400)
        Block.objects.create(blocker=self.a, blocked=self.b)
        self.assertEqual(api(self.b).put(f"/api/social/follow/{self.a.id}/").status_code, 403)
        self.post(self.a, "from a")
        self.assertNotIn("from a", [p["text"] for p in api(self.b).get("/api/social/feed/").json()["posts"]])
        self.assertEqual(api(self.b).get(f"/api/social/people/{self.h[self.a.id]}/").json()["can_view"], False)

    def test_followers_lists_and_counts(self):
        self.follow(self.b, self.a)
        self.follow(self.c, self.a)
        prof = api(self.d).get(f"/api/social/people/{self.h[self.a.id]}/").json()
        self.assertEqual(prof["followers"], 2)
        names = {x["name"] for x in api(self.d).get(f"/api/social/people/{self.h[self.a.id]}/followers/").json()}
        self.assertEqual(names, {"Ben", "Cat"})
        self.assertEqual([x["name"] for x in api(self.b).get(f"/api/social/people/{self.h[self.b.id]}/following/").json()], ["Amy"])

    def test_suggestions_prefer_friends_of_people_you_follow(self):
        self.follow(self.a, self.b)          # Amy follows Ben
        self.follow(self.b, self.c)          # Ben follows Cat  -> Cat is suggested to Amy
        api(self.a).patch("/api/social/me/", {"is_private": False}, format="json")
        s = api(self.a).get("/api/social/suggestions/").json()
        ids = [x["id"] for x in s]
        self.assertEqual(ids[0], self.c.id)
        self.assertIn("Followed by 1 person you follow", s[0]["reason"])
        self.assertNotIn(self.b.id, ids)     # already followed
        self.assertNotIn(self.a.id, ids)     # not yourself

    def test_suggestions_skip_private_blocked_and_people_without_a_profile(self):
        api(self.c).patch("/api/social/me/", {"is_private": True}, format="json")
        Block.objects.create(blocker=self.a, blocked=self.d)
        stranger = User.objects.create_user("zed@x.com", name="Zed")  # never opened the feed
        Contact.objects.create(owner=self.a, contact=stranger)
        ids = [x["id"] for x in api(self.a).get("/api/social/suggestions/").json()]
        self.assertNotIn(self.c.id, ids)
        self.assertNotIn(self.d.id, ids)
        self.assertNotIn(stranger.id, ids)
        self.assertIn(self.b.id, ids)

    def test_requested_people_are_not_suggested_again(self):
        api(self.c).patch("/api/social/me/", {"is_private": True}, format="json")
        self.follow(self.a, self.c)
        self.assertNotIn(self.c.id, [x["id"] for x in api(self.a).get("/api/social/suggestions/").json()])

    def test_search(self):
        r = api(self.a).get("/api/social/search/?q=be").json()
        self.assertEqual([x["name"] for x in r], ["Ben"])
        self.assertEqual(api(self.a).get("/api/social/search/?q=b").json(), [])
        stranger = User.objects.create_user("zed@x.com", name="Bez")
        self.assertEqual([x["name"] for x in api(self.a).get("/api/social/search/?q=be").json()], ["Ben"])  # no profile, not listed

    def test_requires_login(self):
        self.assertEqual(APIClient().get("/api/social/feed/").status_code, 401)


class BannerTests(TestCase):
    def setUp(self):
        cache.clear()
        self.u = User.objects.create_user("bn@x.com", name="Bn")
        self.v = User.objects.create_user("bv@x.com", name="Bv")

    def test_banner_styles_validated_and_public(self):
        c = api(self.u)
        for bad in ("preset:12", "color:red", "javascript:1", "color:#12345"):
            self.assertEqual(c.patch("/api/social/me/", {"banner": bad}, format="json").status_code, 400, bad)
        self.assertEqual(c.patch("/api/social/me/", {"banner": "color:#336699"}, format="json").json()["banner"]["style"], "color:#336699")
        h = c.get("/api/social/me/").json()["handle"]
        self.assertEqual(api(self.v).get(f"/api/social/people/{h}/").json()["banner"]["style"], "color:#336699")
        self.assertEqual(c.patch("/api/social/me/", {"banner": "preset:3"}, format="json").json()["banner"]["style"], "preset:3")

    def test_banner_image_must_be_own_image(self):
        from django.core.files.uploadedfile import SimpleUploadedFile
        png = b"\x89PNG\r\n\x1a\n" + b"\0" * 64
        r = api(self.u).post("/api/posts/media/", {"file": SimpleUploadedFile("b.png", png, "image/png")}, format="multipart")
        self.assertEqual(r.status_code, 201, r.content)
        mid = r.json()["id"]
        self.assertEqual(api(self.v).patch("/api/social/me/", {"banner_media": mid}, format="json").status_code, 400)  # not theirs
        ok = api(self.u).patch("/api/social/me/", {"banner_media": mid}, format="json")
        self.assertEqual(ok.status_code, 200, ok.content)
        self.assertTrue(ok.json()["banner"]["image"])
        self.assertIsNone(api(self.u).patch("/api/social/me/", {"banner_media": None}, format="json").json()["banner"]["image"])


class PostCodeTests(TestCase):
    def test_every_post_gets_a_unique_code(self):
        from social.models import SocialPost
        from accounts.models import User
        u = User.objects.create_user(email="code@example.com")
        codes = {SocialPost.objects.create(author=u, text=str(i)).code for i in range(30)}
        self.assertEqual(len(codes), 30)
        self.assertTrue(all(c.startswith("T-") and len(c) == 10 for c in codes))


class PostByCodeTests(Base):
    def test_open_by_code_and_privacy_still_applies(self):
        p = self.post(self.a, "hello")
        code = api(self.a).get(f"/api/social/posts/{p['id']}/").json()["post"]["code"]
        r = api(self.b).get(f"/api/social/posts/{code.lower()}/")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["post"]["id"], p["id"])
        self.assertEqual(api(self.b).get("/api/social/posts/T-NOPE0000/").status_code, 404)
        # a code never deletes
        self.assertEqual(api(self.a).delete(f"/api/social/posts/{code}/").status_code, 404)
        self.assertEqual(api(self.a).delete(f"/api/social/posts/{p['id']}/").status_code, 204)
