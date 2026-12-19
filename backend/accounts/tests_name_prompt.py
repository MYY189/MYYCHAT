from django.core.management import call_command
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.test import TestCase, TransactionTestCase

from .models import User
from .tests import auth_client


class NamePromptTests(TestCase):
    def test_new_user_default_false_with_derived_name(self):
        u = User.objects.create_user("zainab.k@example.com")
        r = auth_client(u).get("/api/me/").json()
        self.assertFalse(r["name_prompt_done"])
        self.assertEqual(r["name"], "zainab.k")

    def test_save_name_and_done(self):
        u = User.objects.create_user("a@example.com")
        c = auth_client(u)
        r = c.patch("/api/me/", {"name": "  Zainab   Khan ", "name_prompt_done": True}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()["name"], "Zainab Khan")
        self.assertTrue(c.get("/api/me/").json()["name_prompt_done"])

    def test_validation(self):
        u = User.objects.create_user("b@example.com")
        c = auth_client(u)
        for bad in ["", "   ", "x" * 61, "\x00\x07", 5, None]:
            r = c.patch("/api/me/", {"name": bad, "name_prompt_done": True}, format="json")
            self.assertEqual(r.status_code, 400, bad)
        u.refresh_from_db()
        self.assertFalse(u.name_prompt_done)
        self.assertEqual(u.name, "b")

    def test_control_characters_stripped(self):
        u = User.objects.create_user("c@example.com")
        r = auth_client(u).patch("/api/me/", {"name": "Za\x00in\x1bab\nKhan", "name_prompt_done": True}, format="json")
        self.assertEqual(r.json()["name"], "Zainab Khan")

    def test_cannot_be_unset(self):
        u = User.objects.create_user("d@example.com")
        c = auth_client(u)
        c.patch("/api/me/", {"name_prompt_done": True}, format="json")
        for v in (False, None, "true", 0):
            self.assertEqual(c.patch("/api/me/", {"name_prompt_done": v}, format="json").status_code, 400)
        self.assertTrue(c.get("/api/me/").json()["name_prompt_done"])

    def test_settings_edit_still_allows_100(self):
        u = User.objects.create_user("e@example.com")
        self.assertEqual(auth_client(u).patch("/api/me/", {"name": "y" * 100}, format="json").status_code, 200)


class NamePromptMigrationTests(TransactionTestCase):
    def test_existing_accounts_marked_done(self):
        ex = MigrationExecutor(connection)
        ex.migrate([("accounts", "0005_linkrequest")])
        old = ex.loader.project_state([("accounts", "0005_linkrequest")]).apps
        old.get_model("accounts", "User").objects.create(email="old@example.com", name="Old")
        ex = MigrationExecutor(connection)
        ex.migrate([("accounts", "0006_user_name_prompt_done")])
        self.assertTrue(User.objects.get(email="old@example.com").name_prompt_done)
        self.assertFalse(User.objects.create_user("fresh@example.com").name_prompt_done)
