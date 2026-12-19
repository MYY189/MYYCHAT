from django.test import TestCase

from .models import User
from .tests import auth_client


class PhonePromptTests(TestCase):
    def test_new_account_is_prompted_and_payload_says_so(self):
        u = User.objects.create_user("new@example.com")
        r = auth_client(u).get("/api/me/").json()
        self.assertFalse(r["phone_prompt_done"])
        self.assertIsNone(r["phone"])

    def test_skip_keeps_phone_empty_and_is_remembered(self):
        u = User.objects.create_user("skip@example.com")
        c = auth_client(u)
        r = c.patch("/api/me/", {"phone_prompt_done": True}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.json()["phone_prompt_done"])
        self.assertIsNone(r.json()["phone"])
        self.assertTrue(c.get("/api/me/").json()["phone_prompt_done"])

    def test_adding_a_number_works_and_can_be_combined_with_done(self):
        u = User.objects.create_user("add@example.com")
        r = auth_client(u).patch("/api/me/", {"phone": "+923001234567", "phone_prompt_done": True}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()["phone"], "+923001234567")
        # findable by that number once added (hash column filled)
        u.refresh_from_db()
        self.assertTrue(u.phone_hash)

    def test_bad_or_taken_number_is_refused_and_prompt_stays(self):
        User.objects.create_user("taken@example.com", phone="+923001234567")
        u = User.objects.create_user("x@example.com")
        c = auth_client(u)
        self.assertEqual(c.patch("/api/me/", {"phone": "12345", "phone_prompt_done": True}, format="json").status_code, 400)
        self.assertEqual(c.patch("/api/me/", {"phone": "+923001234567", "phone_prompt_done": True}, format="json").status_code, 400)
        self.assertFalse(c.get("/api/me/").json()["phone_prompt_done"])

    def test_flag_cannot_be_turned_back_off(self):
        u = User.objects.create_user("off@example.com")
        self.assertEqual(auth_client(u).patch("/api/me/", {"phone_prompt_done": False}, format="json").status_code, 400)
