import base64
from datetime import timedelta

from django.core.cache import cache
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from .models import LinkRequest, RefreshSession, User
from .tests import auth_client


def b64(n, fill=1):
    return base64.b64encode(bytes([fill]) * n).decode()


class LinkTests(TestCase):
    def setUp(self):
        cache.clear()
        self.user = User.objects.create_user("link@example.com")
        self.dev1 = auth_client(self.user)

    def start(self, client=None):
        c = client or APIClient()
        r = c.post("/api/auth/link/start/", {"public_key": b64(32), "device_label": "Test laptop"}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        return c, r.json()

    def approve(self, code, client=None):
        return (client or self.dev1).post(
            f"/api/auth/link/{code}/approve/", {"eph_public": b64(32, 2), "nonce": b64(24, 3), "box": b64(48, 4)}, format="json"
        )

    def test_happy_path_once(self):
        c, s = self.start()
        self.assertEqual(s["expires_in"], 120)
        url = f"/api/auth/link/{s['code']}/?secret={s['poll_secret']}"
        self.assertEqual(c.get(url).json()["status"], "pending")
        pre = self.dev1.get(f"/api/auth/link/{s['code']}/preview/")
        self.assertEqual(pre.status_code, 200)
        self.assertEqual(pre.json()["device_label"], "Test laptop")
        self.assertEqual(self.approve(s["code"]).status_code, 200)
        # the server holds only the opaque box
        self.assertEqual(LinkRequest.objects.get(code=s["code"]).box, b64(48, 4))
        r = c.get(url)
        self.assertEqual(r.status_code, 200, r.content)
        body = r.json()
        self.assertTrue(body["access"])
        self.assertEqual(body["user"]["id"], self.user.id)
        self.assertEqual((body["eph_public"], body["nonce"], body["box"]), (b64(32, 2), b64(24, 3), b64(48, 4)))
        self.assertTrue(r.cookies)  # refresh cookie set like OTP login
        self.assertEqual(RefreshSession.objects.filter(user=self.user, revoked_at__isnull=True).count(), 1)  # the new device session
        # single use: row deleted, second poll fails
        self.assertFalse(LinkRequest.objects.filter(code=s["code"]).exists())
        self.assertEqual(c.get(url).status_code, 404)
        self.assertEqual(self.approve(s["code"]).status_code, 404)

    def test_expired(self):
        c, s = self.start()
        LinkRequest.objects.update(expires_at=timezone.now() - timedelta(seconds=1))
        self.assertEqual(self.approve(s["code"]).status_code, 404)
        self.assertEqual(c.get(f"/api/auth/link/{s['code']}/?secret={s['poll_secret']}").status_code, 404)
        self.assertEqual(self.dev1.get(f"/api/auth/link/{s['code']}/preview/").status_code, 404)

    def test_expired_after_approval_is_not_released(self):
        c, s = self.start()
        self.approve(s["code"])
        LinkRequest.objects.update(expires_at=timezone.now() - timedelta(seconds=1))
        self.assertEqual(c.get(f"/api/auth/link/{s['code']}/?secret={s['poll_secret']}").status_code, 404)

    def test_wrong_secret(self):
        c, s = self.start()
        self.approve(s["code"])
        for bad in ("nope", "", s["poll_secret"][:-1] + "x"):
            self.assertEqual(c.get(f"/api/auth/link/{s['code']}/?secret={bad}").status_code, 404)
        self.assertEqual(c.get(f"/api/auth/link/{s['code']}/").status_code, 404)
        # the real secret still works afterwards
        self.assertEqual(c.get(f"/api/auth/link/{s['code']}/?secret={s['poll_secret']}").status_code, 200)

    def test_approve_twice_rejected(self):
        _, s = self.start()
        self.assertEqual(self.approve(s["code"]).status_code, 200)
        self.assertEqual(self.approve(s["code"]).status_code, 409)

    def test_unauthenticated_approve_rejected(self):
        _, s = self.start()
        r = self.approve(s["code"], APIClient())
        self.assertEqual(r.status_code, 401)
        self.assertEqual(APIClient().get(f"/api/auth/link/{s['code']}/preview/").status_code, 401)
        self.assertIsNone(LinkRequest.objects.get(code=s["code"]).approved_at)

    def test_bad_input(self):
        c = APIClient()
        self.assertEqual(c.post("/api/auth/link/start/", {"public_key": "abc"}, format="json").status_code, 400)
        _, s = self.start()
        r = self.dev1.post(f"/api/auth/link/{s['code']}/approve/", {"eph_public": "x", "nonce": "y", "box": "z"}, format="json")
        self.assertEqual(r.status_code, 400)

    def test_start_is_rate_limited(self):
        with override_settings(LINK_START_LIMIT=(2, 60)):
            self.start()
            self.start()
            r = APIClient().post("/api/auth/link/start/", {"public_key": b64(32)}, format="json")
            self.assertEqual(r.status_code, 429)

    @override_settings(MAX_DEVICES=2)
    def test_device_limit_signs_out_oldest(self):
        for i in range(2):
            RefreshSession.objects.create(
                user=self.user, token_hash=f"h{i}", device=f"old{i}", expires_at=timezone.now() + timedelta(days=1),
                last_used_at=timezone.now() - timedelta(hours=2 - i),
            )
        c, s = self.start()
        self.approve(s["code"])
        r = c.get(f"/api/auth/link/{s['code']}/?secret={s['poll_secret']}")
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertEqual(body["max_devices"], 2)
        self.assertEqual(body["signed_out_devices"], ["old0"])
        live = RefreshSession.objects.filter(user=self.user, revoked_at__isnull=True)
        self.assertEqual(live.count(), 2)
        self.assertFalse(live.filter(device="old0").exists())
