import re

from django.core import mail
from django.core.cache import cache
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from .authentication import make_access_token
from .models import Block, Contact, OTPRequest, User


def solve_captcha(client):
    data = client.get("/api/auth/captcha/").json()
    return {"captcha_id": data["captcha_id"], "captcha_answer": cache.get(f"captcha:{data['captcha_id']}")}


def auth_client(user):
    c = APIClient()
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {make_access_token(user)}")
    return c


class BaseCase(TestCase):
    def setUp(self):
        cache.clear()
        self.client = APIClient()

    def request_otp(self, email, **extra):
        body = {"email": email, **solve_captcha(self.client), **extra}
        return self.client.post("/api/auth/otp/request/", body, format="json")


class ConfigTests(BaseCase):
    def test_config_and_captcha(self):
        r = self.client.get("/api/auth/config/")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["captcha"]["provider"], "builtin")
        r = self.client.get("/api/auth/captcha/")
        self.assertEqual(r.status_code, 200)
        self.assertIn("<svg", r.json()["svg"])


class OTPTests(BaseCase):
    def test_wrong_captcha_sends_no_email(self):
        cap = self.client.get("/api/auth/captcha/").json()
        r = self.client.post(
            "/api/auth/otp/request/",
            {"email": "a@b.com", "captcha_id": cap["captcha_id"], "captcha_answer": "WRONG"},
            format="json",
        )
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.json()["detail"], "Captcha failed")
        self.assertEqual(len(mail.outbox), 0)
        self.assertEqual(OTPRequest.objects.count(), 0)

    def test_captcha_single_use(self):
        c = solve_captcha(self.client)
        body = {"email": "a@b.com", **c}
        self.assertEqual(self.client.post("/api/auth/otp/request/", body, format="json").status_code, 200)
        self.assertEqual(self.client.post("/api/auth/otp/request/", body, format="json").status_code, 400)

    def test_happy_path(self):
        r = self.request_otp("New@Example.com")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(len(mail.outbox), 1)
        code = re.search(r"\b(\d{6})\b", mail.outbox[0].body).group(1)
        r = self.client.post("/api/auth/otp/verify/", {"email": "new@example.com", "otp": code}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        body = r.json()
        self.assertTrue(body["is_new"])
        self.assertEqual(body["user"]["email"], "new@example.com")
        self.assertEqual(body["user"]["limits"]["max_meeting_participants"], 50)
        self.assertIn("refresh_token", r.cookies)
        me = APIClient()
        me.credentials(HTTP_AUTHORIZATION="Bearer " + body["access"])
        self.assertEqual(me.get("/api/me/").json()["email"], "new@example.com")
        # single use
        r = self.client.post("/api/auth/otp/verify/", {"email": "new@example.com", "otp": code}, format="json")
        self.assertEqual(r.status_code, 400)
        # refresh works via cookie
        r = self.client.post("/api/auth/refresh/")
        self.assertEqual(r.status_code, 200)
        self.assertIn("access", r.json())

    def test_attempt_limit(self):
        self.request_otp("a@b.com")
        code = re.search(r"\b(\d{6})\b", mail.outbox[0].body).group(1)
        wrong = "000000" if code != "000000" else "111111"
        for _ in range(4):
            r = self.client.post("/api/auth/otp/verify/", {"email": "a@b.com", "otp": wrong}, format="json")
            self.assertEqual(r.json()["detail"], "Invalid or expired code.")
        r = self.client.post("/api/auth/otp/verify/", {"email": "a@b.com", "otp": wrong}, format="json")
        self.assertEqual(r.json()["detail"], "Too many attempts. Request a new code.")
        # even the right code no longer works
        r = self.client.post("/api/auth/otp/verify/", {"email": "a@b.com", "otp": code}, format="json")
        self.assertEqual(r.status_code, 400)
        self.assertFalse(User.objects.filter(email="a@b.com").exists())

    def test_email_rate_limit(self):
        for _ in range(3):
            self.assertEqual(self.request_otp("a@b.com").status_code, 200)
        r = self.request_otp("a@b.com")
        self.assertEqual(r.status_code, 429)
        self.assertIn("retry_after", r.json())
        self.assertEqual(len(mail.outbox), 3)

    def test_ip_rate_limit(self):
        for i in range(10):
            self.assertEqual(self.request_otp(f"u{i}@b.com").status_code, 200)
        self.assertEqual(self.request_otp("u99@b.com").status_code, 429)

    def test_new_otp_invalidates_old(self):
        self.request_otp("a@b.com")
        old = re.search(r"\b(\d{6})\b", mail.outbox[0].body).group(1)
        self.request_otp("a@b.com")
        new = re.search(r"\b(\d{6})\b", mail.outbox[1].body).group(1)
        if old != new:
            r = self.client.post("/api/auth/otp/verify/", {"email": "a@b.com", "otp": old}, format="json")
            self.assertEqual(r.status_code, 400)

    def test_google_not_configured(self):
        r = self.client.post("/api/auth/google/", {"credential": "x"}, format="json")
        self.assertEqual(r.status_code, 503)


class SearchTests(BaseCase):
    def setUp(self):
        super().setUp()
        self.me = User.objects.create_user("me@x.com", name="Me")
        self.target = User.objects.create_user("target@x.com", name="Target", phone="+923001234567")
        self.c = auth_client(self.me)

    def search(self, **params):
        r = self.c.get("/api/users/search/", params)
        self.assertEqual(r.status_code, 200, r.content)
        return r.json()["results"]

    def test_by_phone_and_email(self):
        res = self.search(phone="+92 300-1234567")
        self.assertEqual([u["id"] for u in res], [self.target.id])
        self.assertNotIn("email", res[0])  # not a contact => no email
        self.assertEqual([u["id"] for u in self.search(email="TARGET@x.com")], [self.target.id])
        self.assertEqual(self.search(email="nobody@x.com"), [])

    def test_exactly_one_param_and_no_partial(self):
        self.assertEqual(self.c.get("/api/users/search/").status_code, 400)
        self.assertEqual(self.c.get("/api/users/search/", {"phone": "+923001234567", "email": "a@b.com"}).status_code, 400)
        self.assertEqual(self.c.get("/api/users/search/", {"email": "target"}).status_code, 400)
        self.assertEqual(self.search(email="targe@x.com"), [])
        self.assertEqual(self.search(phone="+92300123456"), [])

    def test_privacy_nobody(self):
        self.target.privacy = {"find_by_phone": "nobody"}
        self.target.save()
        self.assertEqual(self.search(phone="+923001234567"), [])
        self.assertEqual(len(self.search(email="target@x.com")), 1)

    def test_privacy_contacts(self):
        self.target.privacy = {"find_by_email": "contacts"}
        self.target.save()
        self.assertEqual(self.c.get("/api/users/search/", {"email": "target"}).status_code, 400)
        self.assertEqual(self.search(email="target@x.com"), [])
        Contact.objects.create(owner=self.target, contact=self.me)
        self.assertEqual(len(self.search(email="target@x.com")), 1)

    def test_blocked_and_self(self):
        Block.objects.create(blocker=self.target, blocked=self.me)
        self.assertEqual(self.search(phone="+923001234567"), [])
        self.assertEqual(self.search(email="me@x.com"), [])

    def test_contact_sees_email(self):
        r = self.c.post("/api/contacts/", {"user_id": self.target.id}, format="json")
        self.assertEqual(r.status_code, 201)
        res = self.search(phone="+923001234567")
        self.assertEqual(res[0]["email"], "target@x.com")
        self.assertTrue(res[0]["is_contact"])

    def test_phone_patch_validation(self):
        self.assertEqual(self.c.patch("/api/me/", {"phone": "0300123"}, format="json").status_code, 400)
        r = self.c.patch("/api/me/", {"phone": "+92 311 1111111"}, format="json")
        self.assertEqual(r.json()["phone"], "+923111111111")
        self.assertEqual(self.c.patch("/api/me/", {"phone": "+923001234567"}, format="json").status_code, 400)


class RootTests(TestCase):
    def test_root_and_health_are_public(self):
        c = APIClient()
        self.assertEqual(c.get("/").json()["status"], "ok")
        self.assertEqual(c.get("/api/health/").json(), {"status": "ok"})


class ContactPhoneVisibilityTests(TestCase):
    def test_contact_sees_phone_unless_hidden(self):
        a = User.objects.create(email="a@x.com", name="A")
        b = User.objects.create(email="b@x.com", name="B", phone="+923001234567")
        c = auth_client(a)
        r = c.post("/api/contacts/", {"user_id": b.id}, format="json")
        self.assertEqual(r.status_code, 201)
        self.assertEqual(c.get("/api/contacts/").json()[0]["user"]["phone"], "+923001234567")
        b.privacy = {"find_by_phone": "nobody"}
        b.save()
        self.assertNotIn("phone", c.get("/api/contacts/").json()[0]["user"])
        # strangers never see it
        d = User.objects.create(email="d@x.com", name="D")
        found = auth_client(d).get("/api/users/search/", {"email": "b@x.com"}).json()["results"]
        self.assertNotIn("phone", found[0])
