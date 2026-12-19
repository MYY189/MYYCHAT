from django.test import TestCase
from rest_framework.test import APIClient

from accounts.authentication import make_access_token
from accounts.models import User

from .models import Note


def client_for(user):
    c = APIClient()
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {make_access_token(user)}")
    return c


class NoteCrudTests(TestCase):
    def setUp(self):
        self.a = User.objects.create(email="a@example.com", name="A")
        self.b = User.objects.create(email="b@example.com", name="B")
        self.ca, self.cb = client_for(self.a), client_for(self.b)

    def make(self, c=None, text="Y2lwaGVy", pinned=False):
        return (c or self.ca).post("/api/notes/", {"ciphertext": text, "nonce": "bm9uY2U=", "pinned": pinned}, format="json")

    def test_requires_auth(self):
        self.assertEqual(APIClient().get("/api/notes/").status_code, 401)

    def test_create_and_read(self):
        r = self.make()
        self.assertEqual(r.status_code, 201)
        self.assertEqual(self.ca.get(f"/api/notes/{r.json()['id']}/").json()["ciphertext"], "Y2lwaGVy")
        self.assertEqual(len(self.ca.get("/api/notes/").json()), 1)

    def test_validation(self):
        self.assertEqual(self.ca.post("/api/notes/", {"ciphertext": "x"}, format="json").status_code, 400)
        self.assertEqual(self.ca.post("/api/notes/", {"ciphertext": "", "nonce": "n"}, format="json").status_code, 400)
        self.assertEqual(self.ca.post("/api/notes/", {"ciphertext": "x" * 130_000, "nonce": "n"}, format="json").status_code, 400)
        self.assertEqual(self.ca.post("/api/notes/", {"ciphertext": "x", "nonce": "n", "pinned": "yes"}, format="json").status_code, 400)

    def test_update_and_pin(self):
        nid = self.make().json()["id"]
        r = self.ca.patch(f"/api/notes/{nid}/", {"ciphertext": "bmV3", "nonce": "bjI="}, format="json")
        self.assertEqual(r.json()["ciphertext"], "bmV3")
        self.assertEqual(self.ca.patch(f"/api/notes/{nid}/", {"pinned": True}, format="json").json()["pinned"], True)
        self.assertEqual(self.ca.patch(f"/api/notes/{nid}/", {"ciphertext": "x"}, format="json").status_code, 400)
        self.assertEqual(self.ca.patch(f"/api/notes/{nid}/", {}, format="json").status_code, 400)

    def test_pinned_listed_first(self):
        first = self.make().json()["id"]
        second = self.make(pinned=True).json()["id"]
        self.make()
        ids = [n["id"] for n in self.ca.get("/api/notes/").json()]
        self.assertEqual(ids[0], second)
        self.assertIn(first, ids)

    def test_delete_one_and_all(self):
        nid = self.make().json()["id"]
        self.make()
        self.assertEqual(self.ca.delete(f"/api/notes/{nid}/").status_code, 204)
        self.assertEqual(self.ca.get(f"/api/notes/{nid}/").status_code, 404)
        self.assertEqual(self.ca.delete("/api/notes/").status_code, 204)
        self.assertEqual(Note.objects.filter(user=self.a).count(), 0)

    def test_notes_are_private(self):
        nid = self.make().json()["id"]
        self.assertEqual(self.cb.get(f"/api/notes/{nid}/").status_code, 404)
        self.assertEqual(self.cb.patch(f"/api/notes/{nid}/", {"pinned": True}, format="json").status_code, 404)
        self.assertEqual(self.cb.delete(f"/api/notes/{nid}/").status_code, 404)
        self.assertEqual(self.cb.get("/api/notes/").json(), [])
        self.assertTrue(Note.objects.filter(pk=nid).exists())

    def test_limit(self):
        Note.objects.bulk_create([Note(user=self.a, ciphertext="x", nonce="n") for _ in range(500)])
        self.assertEqual(self.make().status_code, 400)
