from django.core.cache import cache
from django.test import TestCase
from rest_framework.test import APIClient

from accounts.authentication import make_access_token
from accounts.models import Contact, User

from .models import Space, SpaceMember


def api(user):
    c = APIClient()
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {make_access_token(user)}")
    return c


class Base(TestCase):
    def setUp(self):
        cache.clear()
        self.owner = User.objects.create_user("owner@x.com", name="Owner", phone="+923001111111")
        self.admin2 = User.objects.create_user("admin2@x.com", name="Second Admin")
        self.m1 = User.objects.create_user("m1@x.com", name="Member One", phone="+923002222222")
        self.m2 = User.objects.create_user("m2@x.com", name="Member Two")
        self.out = User.objects.create_user("out@x.com", name="Outsider")
        for u in (self.admin2, self.m1, self.m2):
            Contact.objects.create(owner=self.owner, contact=u)

    def make(self, kind="community", **extra):
        r = api(self.owner).post("/api/spaces/", {"kind": kind, "name": "Lab", "description": "d", **extra}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        return r.json()

    def fill(self, sid):
        r = api(self.owner).post(f"/api/spaces/{sid}/members/", {"user_ids": [self.admin2.id, self.m1.id, self.m2.id]}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(len(r.json()["added"]), 3)
        r = api(self.owner).patch(f"/api/spaces/{sid}/members/{self.admin2.id}/", {"role": "admin"}, format="json")
        self.assertEqual(r.status_code, 200, r.content)


class PrivacyTests(Base):
    def test_members_never_see_who_else_is_in(self):
        sp = self.make()
        self.fill(sp["id"])
        c = api(self.m1)
        self.assertEqual(c.get(f"/api/spaces/{sp['id']}/members/").status_code, 403)
        info = c.get(f"/api/spaces/{sp['id']}/").json()
        self.assertEqual(info["member_count"], 4)  # only a count
        self.assertEqual(info["my_role"], "member")
        self.assertNotIn("invite_code", info)
        self.assertNotIn("owner@x.com", c.get(f"/api/spaces/{sp['id']}/").content.decode())
        self.assertEqual(c.post(f"/api/spaces/{sp['id']}/members/", {"user_ids": [self.out.id]}, format="json").status_code, 403)
        self.assertEqual(c.delete(f"/api/spaces/{sp['id']}/members/{self.m2.id}/").status_code, 403)

    def test_every_admin_sees_and_manages_the_roster_with_contact_details(self):
        sp = self.make()
        self.fill(sp["id"])
        for u in (self.owner, self.admin2):
            rows = api(u).get(f"/api/spaces/{sp['id']}/members/").json()
            self.assertEqual({r["email"] for r in rows}, {"owner@x.com", "admin2@x.com", "m1@x.com", "m2@x.com"})
            self.assertEqual({r["role"] for r in rows}, {"owner", "admin", "member"})
        rows = {r["email"]: r for r in api(self.admin2).get(f"/api/spaces/{sp['id']}/members/").json()}
        self.assertEqual(rows["m1@x.com"]["phone"], "+923002222222")
        self.assertNotIn("phone", rows["m2@x.com"])  # no phone on file
        # second admin can remove a member
        self.assertEqual(api(self.admin2).delete(f"/api/spaces/{sp['id']}/members/{self.m2.id}/").status_code, 204)
        self.assertEqual(api(self.m2).get(f"/api/spaces/{sp['id']}/").status_code, 404)

    def test_a_hidden_phone_stays_hidden_from_admins(self):
        sp = self.make()
        self.fill(sp["id"])
        self.m1.privacy = {"find_by_phone": "nobody"}
        self.m1.save()
        rows = {r["email"]: r for r in api(self.owner).get(f"/api/spaces/{sp['id']}/members/").json()}
        self.assertNotIn("phone", rows["m1@x.com"])

    def test_outsiders_cannot_tell_a_private_space_exists(self):
        sp = self.make()
        c = api(self.out)
        for url in ("", "posts/", "members/", "read/"):
            r = c.get(f"/api/spaces/{sp['id']}/{url}") if url != "read/" else c.post(f"/api/spaces/{sp['id']}/read/")
            self.assertEqual(r.status_code, 404, url)
        self.assertEqual(c.post(f"/api/spaces/{sp['id']}/join/").status_code, 404)  # not public
        self.assertEqual(c.get("/api/spaces/discover/?q=Lab").json(), [])  # communities are never listed

    def test_only_contacts_can_be_added_by_an_admin(self):
        sp = self.make()
        r = api(self.owner).post(f"/api/spaces/{sp['id']}/members/", {"user_ids": [self.out.id]}, format="json")
        self.assertEqual(r.json()["added"], [])
        self.assertEqual(SpaceMember.objects.filter(space_id=sp["id"]).count(), 1)


class AdminTests(Base):
    def test_multiple_admins_can_post_members_cannot(self):
        sp = self.make()
        self.fill(sp["id"])
        for u in (self.owner, self.admin2):
            self.assertEqual(api(u).post(f"/api/spaces/{sp['id']}/posts/", {"text": f"from {u.name}"}, format="json").status_code, 201)
        r = api(self.m1).post(f"/api/spaces/{sp['id']}/posts/", {"text": "nope"}, format="json")
        self.assertEqual(r.status_code, 403)
        posts = api(self.m1).get(f"/api/spaces/{sp['id']}/posts/").json()["posts"]
        self.assertEqual([p["text"] for p in posts], ["from Owner", "from Second Admin"])
        self.assertEqual(posts[0]["author"], "Owner")  # communities show which admin wrote it

    def test_owner_rules(self):
        sp = self.make()
        self.fill(sp["id"])
        # admin cannot demote or remove the owner or another admin; owner can
        self.assertEqual(api(self.admin2).patch(f"/api/spaces/{sp['id']}/members/{self.owner.id}/", {"role": "member"}, format="json").status_code, 403)
        self.assertEqual(api(self.admin2).delete(f"/api/spaces/{sp['id']}/members/{self.owner.id}/").status_code, 403)
        api(self.owner).patch(f"/api/spaces/{sp['id']}/members/{self.m1.id}/", {"role": "admin"}, format="json")
        self.assertEqual(api(self.admin2).delete(f"/api/spaces/{sp['id']}/members/{self.m1.id}/").status_code, 403)
        self.assertEqual(api(self.owner).patch(f"/api/spaces/{sp['id']}/members/{self.m1.id}/", {"role": "member"}, format="json").status_code, 200)
        # only the owner deletes it
        self.assertEqual(api(self.admin2).delete(f"/api/spaces/{sp['id']}/").status_code, 403)
        # promoted member gets admin powers
        api(self.owner).patch(f"/api/spaces/{sp['id']}/members/{self.m1.id}/", {"role": "admin"}, format="json")
        self.assertEqual(api(self.m1).post(f"/api/spaces/{sp['id']}/posts/", {"text": "now admin"}, format="json").status_code, 201)

    def test_owner_leaving_hands_over_to_an_admin(self):
        sp = self.make()
        self.assertEqual(api(self.owner).post(f"/api/spaces/{sp['id']}/leave/").status_code, 400)  # nobody to take over
        self.fill(sp["id"])
        self.assertEqual(api(self.owner).post(f"/api/spaces/{sp['id']}/leave/").status_code, 204)
        self.assertEqual(SpaceMember.objects.get(space_id=sp["id"], user=self.admin2).role, "owner")

    def test_edit_pin_delete_posts(self):
        sp = self.make()
        self.fill(sp["id"])
        a = api(self.admin2)
        p1 = a.post(f"/api/spaces/{sp['id']}/posts/", {"text": "one"}, format="json").json()
        p2 = a.post(f"/api/spaces/{sp['id']}/posts/", {"text": "two"}, format="json").json()
        r = a.patch(f"/api/spaces/{sp['id']}/posts/{p1['id']}/", {"text": "one edited", "pinned": True}, format="json").json()
        self.assertTrue(r["pinned"] and r["edited_at"])
        a.patch(f"/api/spaces/{sp['id']}/posts/{p2['id']}/", {"pinned": True}, format="json")
        listing = api(self.m1).get(f"/api/spaces/{sp['id']}/posts/").json()
        self.assertEqual(listing["pinned"]["id"], p2["id"])  # only one pinned at a time
        self.assertEqual(api(self.m1).patch(f"/api/spaces/{sp['id']}/posts/{p1['id']}/", {"text": "x"}, format="json").status_code, 403)
        self.assertEqual(a.delete(f"/api/spaces/{sp['id']}/posts/{p1['id']}/").status_code, 204)
        self.assertEqual(len(api(self.m1).get(f"/api/spaces/{sp['id']}/posts/").json()["posts"]), 1)


class ChannelTests(Base):
    def test_public_channel_discovery_join_and_hidden_followers(self):
        sp = self.make("channel", is_public=True, name="Campus News")
        found = api(self.out).get("/api/spaces/discover/?q=campus").json()
        self.assertEqual([f["name"] for f in found], ["Campus News"])
        self.assertNotIn("invite_code", found[0])
        r = api(self.out).post(f"/api/spaces/{sp['id']}/join/")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["my_role"], "member")
        # followers are not visible to other followers, only a count
        api(self.m1).post(f"/api/spaces/{sp['id']}/join/")
        info = api(self.m1).get(f"/api/spaces/{sp['id']}/").json()
        self.assertEqual(info["member_count"], 3)
        self.assertEqual(api(self.m1).get(f"/api/spaces/{sp['id']}/members/").status_code, 403)
        # channel posts hide the author from followers but not from admins
        api(self.owner).post(f"/api/spaces/{sp['id']}/posts/", {"text": "Exam moved"}, format="json")
        self.assertIsNone(api(self.m1).get(f"/api/spaces/{sp['id']}/posts/").json()["posts"][0]["author"])
        self.assertEqual(api(self.owner).get(f"/api/spaces/{sp['id']}/posts/").json()["posts"][0]["author"], "Owner")

    def test_private_channel_needs_the_invite_and_reset_kills_old_link(self):
        sp = self.make("channel")
        self.assertEqual(api(self.out).get("/api/spaces/discover/").json(), [])
        self.assertEqual(api(self.out).post(f"/api/spaces/{sp['id']}/join/").status_code, 404)
        code = sp["invite_code"]
        prev = api(self.out).get(f"/api/spaces/join/{code}/").json()
        self.assertEqual((prev["name"], prev["member_count"]), ("Lab", 1))
        self.assertNotIn("members", prev)
        self.assertEqual(api(self.out).post(f"/api/spaces/join/{code}/").status_code, 200)
        new = api(self.owner).post(f"/api/spaces/{sp['id']}/invite/reset/").json()["invite_code"]
        self.assertNotEqual(new, code)
        self.assertEqual(api(self.m1).get(f"/api/spaces/join/{code}/").status_code, 404)
        self.assertEqual(api(self.m1).get(f"/api/spaces/{sp['id']}/").status_code, 404)

    def test_follower_can_leave_and_nobody_comments_in_channels(self):
        sp = self.make("channel", is_public=True)
        api(self.m1).post(f"/api/spaces/{sp['id']}/join/")
        p = api(self.owner).post(f"/api/spaces/{sp['id']}/posts/", {"text": "hello"}, format="json").json()
        self.assertEqual(api(self.m1).post(f"/api/spaces/{sp['id']}/posts/{p['id']}/comments/", {"text": "hi"}, format="json").status_code, 403)
        self.assertEqual(api(self.m1).post(f"/api/spaces/{sp['id']}/leave/").status_code, 204)
        self.assertEqual(api(self.owner).get(f"/api/spaces/{sp['id']}/").json()["member_count"], 1)


class InteractionTests(Base):
    def test_reactions_show_counts_never_people(self):
        sp = self.make()
        self.fill(sp["id"])
        p = api(self.owner).post(f"/api/spaces/{sp['id']}/posts/", {"text": "vote"}, format="json").json()
        r = api(self.m1).put(f"/api/spaces/{sp['id']}/posts/{p['id']}/reaction/", {"emoji": "👍"}, format="json")
        self.assertEqual(r.json(), {"reactions": {"👍": 1}, "my_reaction": "👍"})
        api(self.m2).put(f"/api/spaces/{sp['id']}/posts/{p['id']}/reaction/", {"emoji": "👍"}, format="json")
        api(self.m2).put(f"/api/spaces/{sp['id']}/posts/{p['id']}/reaction/", {"emoji": "❤️"}, format="json")  # replaces
        post = api(self.m1).get(f"/api/spaces/{sp['id']}/posts/").json()["posts"][0]
        self.assertEqual(post["reactions"], {"👍": 1, "❤️": 1})
        self.assertEqual(post["my_reaction"], "👍")
        self.assertNotIn("m2@x.com", str(post))
        self.assertEqual(api(self.m1).put(f"/api/spaces/{sp['id']}/posts/{p['id']}/reaction/", {"emoji": "💣"}, format="json").status_code, 400)
        api(self.m1).put(f"/api/spaces/{sp['id']}/posts/{p['id']}/reaction/", {"emoji": None}, format="json")
        self.assertEqual(api(self.m1).get(f"/api/spaces/{sp['id']}/posts/").json()["posts"][0]["reactions"], {"❤️": 1})

    def test_community_comments_names_only_and_admin_moderation(self):
        sp = self.make()
        self.fill(sp["id"])
        p = api(self.owner).post(f"/api/spaces/{sp['id']}/posts/", {"text": "q?"}, format="json").json()
        c = api(self.m1).post(f"/api/spaces/{sp['id']}/posts/{p['id']}/comments/", {"text": "answer"}, format="json")
        self.assertEqual(c.status_code, 201)
        body = c.json()
        self.assertEqual(body["name"], "Member One")
        self.assertNotIn("m1@x.com", str(body))
        self.assertNotIn("+9230", str(body))
        self.assertEqual(api(self.m2).delete(f"/api/spaces/{sp['id']}/comments/{body['id']}/").status_code, 403)
        listing = api(self.m2).get(f"/api/spaces/{sp['id']}/posts/{p['id']}/comments/").json()
        self.assertEqual([x["text"] for x in listing], ["answer"])
        self.assertEqual(api(self.m2).get(f"/api/spaces/{sp['id']}/posts/").json()["posts"][0]["comments"], 1)
        self.assertEqual(api(self.admin2).delete(f"/api/spaces/{sp['id']}/comments/{body['id']}/").status_code, 204)
        # admins can switch comments off
        api(self.owner).patch(f"/api/spaces/{sp['id']}/", {"comments_on": False}, format="json")
        self.assertEqual(api(self.m1).post(f"/api/spaces/{sp['id']}/posts/{p['id']}/comments/", {"text": "late"}, format="json").status_code, 403)

    def test_unread_counts_and_read(self):
        sp = self.make()
        self.fill(sp["id"])
        for i in range(3):
            api(self.owner).post(f"/api/spaces/{sp['id']}/posts/", {"text": f"p{i}"}, format="json")
        lst = api(self.m1).get("/api/spaces/").json()
        self.assertEqual((lst[0]["unread"], lst[0]["last_post"]["text"]), (3, "p2"))
        self.assertEqual(api(self.owner).get("/api/spaces/").json()[0]["unread"], 0)  # the author has read their own
        api(self.m1).post(f"/api/spaces/{sp['id']}/read/")
        self.assertEqual(api(self.m1).get("/api/spaces/").json()[0]["unread"], 0)

    def test_validation_and_limits(self):
        c = api(self.owner)
        self.assertEqual(c.post("/api/spaces/", {"kind": "group", "name": "x"}, format="json").status_code, 400)
        self.assertEqual(c.post("/api/spaces/", {"kind": "channel", "name": "  "}, format="json").status_code, 400)
        sp = self.make("channel")
        self.assertEqual(c.post(f"/api/spaces/{sp['id']}/posts/", {"text": "   "}, format="json").status_code, 400)
        long = c.post(f"/api/spaces/{sp['id']}/posts/", {"text": "x" * 9000}, format="json").json()
        self.assertEqual(len(long["text"]), 4000)
        self.assertFalse(Space.objects.get(pk=sp["id"]).is_public)
        # communities cannot be public
        cm = c.post("/api/spaces/", {"kind": "community", "name": "C", "is_public": True}, format="json").json()
        self.assertFalse(cm["is_public"])


class AccountDeletionTests(Base):
    def test_owner_deleting_account_hands_over_or_removes(self):
        sp = self.make()
        self.fill(sp["id"])
        solo = self.make("channel")
        self.assertEqual(api(self.owner).delete("/api/me/").status_code, 204)
        self.assertEqual(SpaceMember.objects.get(space_id=sp["id"], user=self.admin2).role, "owner")
        self.assertFalse(Space.objects.filter(pk=solo["id"]).exists())
