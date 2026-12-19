import tempfile

from django.test import override_settings

from spaces.tests_images import png

from .tests_v2 import Base, api, make_group


@override_settings(MEDIA_ROOT=tempfile.mkdtemp())
class GroupImageTests(Base):
    def test_group_admin_sets_photo_and_banner_members_cannot(self):
        g = make_group(self.a, self.b)
        for kind in ("avatar", "banner"):
            r = api(self.a).post(f"/api/conversations/{g.id}/image/{kind}/", {"file": png()}, format="multipart")
            self.assertEqual(r.status_code, 200, r.content)
            self.assertTrue(r.json()[f"{kind}_url"].startswith("/media/"))
        seen = api(self.b).get(f"/api/conversations/{g.id}/").json()
        self.assertTrue(seen["avatar_url"] and seen["banner_url"])
        r = api(self.b).post(f"/api/conversations/{g.id}/image/avatar/", {"file": png()}, format="multipart")
        self.assertEqual(r.status_code, 403)
        r = api(self.a).delete(f"/api/conversations/{g.id}/image/avatar/")
        self.assertEqual(r.status_code, 200)
        self.assertIsNone(r.json()["avatar_url"])

    def test_direct_chats_have_no_photo(self):
        from .models import Conversation
        d = Conversation.objects.filter(type=Conversation.DIRECT, members__user=self.a).first() or self.direct
        r = api(self.a).post(f"/api/conversations/{d.id}/image/avatar/", {"file": png()}, format="multipart")
        self.assertEqual(r.status_code, 400)
