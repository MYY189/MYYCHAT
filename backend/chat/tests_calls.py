"""Call history API (implemented in notifications.calls, driven by the chat consumer): statuses, offline callee,
ring timeout idempotence, privacy, paging, seen badge, per-user hide."""
from datetime import timedelta

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from notifications import calls
from notifications.models import CallLog

U = get_user_model()


def api(u):
    c = APIClient()
    c.force_authenticate(u)
    return c


class CallHistoryTests(TestCase):
    def setUp(self):
        self.a = U.objects.create_user("ca@x.com", "Amy")
        self.b = U.objects.create_user("cb@x.com", "Bob")
        self.c = U.objects.create_user("cc@x.com", "Cy")

    def status(self, cid):
        return CallLog.objects.get(call_id=cid).status

    def test_each_status(self):
        calls.on_invite(self.a, self.b.id, "1", True)
        self.assertEqual(self.status("1"), "ringing")
        calls.on_signal(self.b, "call.accept", self.a.id, "1", {})
        self.assertEqual(self.status("1"), "answered")
        calls.on_signal(self.a, "call.end", self.b.id, "1", {})
        log = CallLog.objects.get(call_id="1")
        self.assertIsNotNone(log.ended_at)
        self.assertEqual(calls.serialize(log, self.a.id)["kind"], "video")
        for cid, kind, content, want in [("2", "call.reject", {}, "declined"), ("3", "call.reject", {"busy": True}, "busy")]:
            calls.on_invite(self.a, self.b.id, cid, False)
            calls.on_signal(self.b, kind, self.a.id, cid, content)
            self.assertEqual(self.status(cid), want)
        calls.on_invite(self.a, self.b.id, "4", False)
        calls.on_signal(self.a, "call.end", self.b.id, "4", {})
        self.assertEqual(self.status("4"), "cancelled")
        self.assertEqual(calls.missed_count(self.b.id), 1)

    def test_offline_callee_gets_missed_entry(self):
        calls.on_invite(self.a, self.b.id, "off", False, unavailable="offline")
        self.assertEqual(self.status("off"), "missed")
        self.assertEqual(calls.missed_count(self.b.id), 1)
        rows = api(self.b).get("/api/calls/?status=missed").json()["results"]
        self.assertEqual(len(rows), 1)
        self.assertTrue(rows[0]["missed"])

    def test_timeout_is_idempotent(self):
        calls.on_invite(self.a, self.b.id, "t", False)
        CallLog.objects.update(started_at=timezone.now() - timedelta(minutes=10))
        calls.settle_stale()
        calls.settle_stale()
        api(self.b).get("/api/calls/")
        self.assertEqual(self.status("t"), "missed")
        self.assertEqual(calls.missed_count(self.b.id), 1)

    def test_permissions_and_privacy(self):
        calls.on_invite(self.a, self.b.id, "p", False)
        calls.on_signal(self.c, "call.end", self.a.id, "p", {})  # outsider cannot end it
        self.assertEqual(self.status("p"), "ringing")
        self.assertEqual(api(self.c).get("/api/calls/").json()["results"], [])
        pk = CallLog.objects.get().pk
        self.assertEqual(api(self.c).delete(f"/api/calls/{pk}/").status_code, 404)
        self.assertEqual(APIClient().get("/api/calls/").status_code, 401)

    def test_paging(self):
        for i in range(45):
            calls.on_invite(self.a, self.b.id, f"g{i}", False)
        p1 = api(self.a).get("/api/calls/").json()
        self.assertEqual(len(p1["results"]), 40)
        p2 = api(self.a).get(f"/api/calls/?before={p1['next_before']}").json()
        self.assertEqual(len(p2["results"]), 5)
        self.assertIsNone(p2["next_before"])

    def test_seen_and_badge(self):
        calls.on_invite(self.a, self.b.id, "s", False, unavailable="offline")
        self.assertEqual(api(self.b).get("/api/calls/missed-count/").json(), {"count": 1})
        api(self.b).post("/api/calls/seen/")
        self.assertEqual(api(self.b).get("/api/calls/missed-count/").json(), {"count": 0})

    def test_hide_is_per_user(self):
        calls.on_invite(self.a, self.b.id, "h", False)
        pk = CallLog.objects.get().pk
        self.assertEqual(api(self.b).delete(f"/api/calls/{pk}/").status_code, 204)
        self.assertEqual(api(self.b).get("/api/calls/").json()["results"], [])
        self.assertEqual(len(api(self.a).get("/api/calls/").json()["results"]), 1)
        api(self.a).post("/api/calls/clear/")
        self.assertEqual(CallLog.objects.count(), 0)
