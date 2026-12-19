import base64
import tempfile

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings

from .tests import Base, api

PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==")


def png(name="a.png"):
    return SimpleUploadedFile(name, PNG, content_type="image/png")


@override_settings(MEDIA_ROOT=tempfile.mkdtemp())
class SpaceImageTests(Base):
    def test_admin_sets_and_removes_avatar_and_banner(self):
        sp = self.make()
        self.fill(sp["id"])
        for kind in ("avatar", "banner"):
            r = api(self.owner).post(f"/api/spaces/{sp['id']}/image/{kind}/", {"file": png()}, format="multipart")
            self.assertEqual(r.status_code, 200, r.content)
            self.assertTrue(r.json()[f"{kind}_url"].startswith("/media/"), r.json())
        r = api(self.m1).get(f"/api/spaces/{sp['id']}/")
        self.assertTrue(r.json()["avatar_url"] and r.json()["banner_url"])  # members can see them
        r = api(self.owner).delete(f"/api/spaces/{sp['id']}/image/banner/")
        self.assertEqual(r.status_code, 200)
        self.assertIsNone(r.json()["banner_url"])

    def test_members_cannot_change_images(self):
        sp = self.make()
        self.fill(sp["id"])
        r = api(self.m1).post(f"/api/spaces/{sp['id']}/image/avatar/", {"file": png()}, format="multipart")
        self.assertEqual(r.status_code, 403)
        r = api(self.m1).delete(f"/api/spaces/{sp['id']}/image/avatar/")
        self.assertEqual(r.status_code, 403)

    def test_rejects_non_images(self):
        sp = self.make()
        bad = SimpleUploadedFile("x.png", b"<html>not an image</html>", content_type="image/png")
        r = api(self.owner).post(f"/api/spaces/{sp['id']}/image/avatar/", {"file": bad}, format="multipart")
        self.assertEqual(r.status_code, 400)
        r = api(self.owner).post(f"/api/spaces/{sp['id']}/image/logo/", {"file": png()}, format="multipart")
        self.assertEqual(r.status_code, 404)
