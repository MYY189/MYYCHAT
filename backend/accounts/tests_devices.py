import re

from django.core import mail
from django.core.cache import cache
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from .models import RefreshSession, User
from .tests import solve_captcha


class DeviceLimitTests(TestCase):
    email = "multi@example.com"

    def login(self):
        """Sign in with a fresh client (= a new device) through the real captcha + email-code flow."""
        cache.clear()
        mail.outbox.clear()
        c = APIClient()
        c.defaults["HTTP_USER_AGENT"] = f"Mozilla/5.0 (X11; Linux x86_64) Chrome/120 dev{RefreshSession.objects.count()}"
        r = c.post("/api/auth/otp/request/", {"email": self.email, **solve_captcha(c)}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        code = re.search(r"\b(\d{6})\b", mail.outbox[0].body).group(1)
        r = c.post("/api/auth/otp/verify/", {"email": self.email, "otp": code}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        return c, r.json()

    def live(self):
        return RefreshSession.objects.filter(revoked_at__isnull=True).count()

    def test_three_devices_allowed_and_data_same(self):
        devices = [self.login() for _ in range(3)]
        self.assertEqual(self.live(), 3)
        for c, body in devices:
            self.assertEqual(c.post("/api/auth/refresh/").status_code, 200)
            self.assertNotIn("signed_out_devices", body)
        # one account, one key: every device reads the same public key and backup from the server
        c, body = devices[0]
        c.credentials(HTTP_AUTHORIZATION="Bearer " + body["access"])
        pk = "A" * 43 + "="
        backup = {"salt": "c2FsdA==", "nonce": "bm9uY2U=", "ciphertext": "Y2lwaGVy", "iterations": 310000}
        self.assertEqual(c.put("/api/keys/me/", {"public_key": pk, "backup": backup}, format="json").status_code, 200)
        c3, b3 = devices[2]
        c3.credentials(HTTP_AUTHORIZATION="Bearer " + b3["access"])
        got = c3.get("/api/keys/me/").json()
        self.assertEqual(got["public_key"], pk)
        self.assertEqual(got["backup"], backup)

    def test_fourth_device_signs_out_least_recently_used(self):
        devices = [self.login() for _ in range(3)]
        # device 0 was used most recently
        devices[0][0].post("/api/auth/refresh/")
        c4, body4 = self.login()
        self.assertEqual(self.live(), 3)
        self.assertEqual(len(body4["signed_out_devices"]), 1)
        self.assertEqual(body4["max_devices"], 3)
        self.assertEqual(devices[1][0].post("/api/auth/refresh/").status_code, 401)  # the oldest one lost access
        self.assertEqual(devices[0][0].post("/api/auth/refresh/").status_code, 200)
        self.assertEqual(devices[2][0].post("/api/auth/refresh/").status_code, 200)
        self.assertEqual(c4.post("/api/auth/refresh/").status_code, 200)

    @override_settings(MAX_DEVICES=2)
    def test_limit_is_configurable(self):
        for _ in range(3):
            self.login()
        self.assertEqual(self.live(), 2)

    def test_sessions_list_reports_limit_and_revoke_frees_a_slot(self):
        devices = [self.login() for _ in range(3)]
        c, body = devices[0]
        c.credentials(HTTP_AUTHORIZATION="Bearer " + body["access"])
        r = c.get("/api/auth/sessions/")
        self.assertEqual(r["X-Max-Devices"], "3")
        self.assertEqual(len(r.json()), 3)
        other = [s for s in r.json() if not s["current"]][0]
        self.assertEqual(c.delete(f"/api/auth/sessions/{other['id']}/").status_code, 204)
        _, b = self.login()
        self.assertNotIn("signed_out_devices", b)  # a free slot existed, nobody was signed out
