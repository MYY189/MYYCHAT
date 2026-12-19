import csv
import io
from datetime import datetime, timedelta, timezone as dt_tz

from channels.db import database_sync_to_async as db
from channels.routing import URLRouter
from channels.testing import WebsocketCommunicator
from django.core.cache import cache
from django.core.management import call_command
from django.test import SimpleTestCase, TestCase, TransactionTestCase
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.authentication import make_access_token
from accounts.models import User
from accounts.ws_auth import TokenAuthMiddleware

from . import attendance as att
from .models import AttendanceSession, Meeting, MeetingParticipant
from .routing import websocket_urlpatterns

T0 = datetime(2026, 1, 1, 12, 0, 0, tzinfo=dt_tz.utc)


def at(seconds):
    return T0 + timedelta(seconds=seconds)


class AttendanceMathTests(SimpleTestCase):
    def summary(self, sessions, end=3600, now=None, threshold=75):
        ended = at(end) if end is not None else None
        return att.user_attendance(sessions, T0, ended, now or at(end or 0), threshold)

    def test_multiple_sessions_summed(self):
        r = self.summary([(at(0), at(600), at(600)), (at(1200), at(1800), at(1800)), (at(2400), at(3000), at(3000))])
        self.assertEqual(r["total_seconds"], 1800)
        self.assertEqual(r["percentage"], 50.0)
        self.assertEqual(r["status"], "partial")
        self.assertEqual(r["sessions"], 3)
        self.assertEqual(r["first_join"], at(0))
        self.assertEqual(r["last_leave"], at(3000))

    def test_overlapping_tabs_counted_once(self):
        r = self.summary([(at(0), at(1800), at(1800)), (at(900), at(2700), at(2700))])
        self.assertEqual(r["total_seconds"], 2700)
        self.assertEqual(r["status"], "present")

    def test_stale_heartbeat_closes_at_heartbeat(self):
        # live meeting, now = 1000s, heartbeat last seen at 300s (> 90s ago) => counted until 300
        r = att.user_attendance([(at(0), None, at(300))], T0, None, at(1000), 75)
        self.assertEqual(r["total_seconds"], 300)
        self.assertEqual(r["last_leave"], at(300))

    def test_fresh_heartbeat_counts_until_now(self):
        r = att.user_attendance([(at(0), None, at(950))], T0, None, at(1000), 75)
        self.assertEqual(r["total_seconds"], 1000)
        self.assertIsNone(r["last_leave"])

    def test_heartbeat_exactly_at_threshold_is_fresh(self):
        r = att.user_attendance([(at(0), None, at(910))], T0, None, at(1000), 75)
        self.assertEqual(r["total_seconds"], 1000)

    def test_ended_meeting_closes_open_session_at_end(self):
        r = self.summary([(at(1800), None, at(1800))])
        self.assertEqual(r["total_seconds"], 1800)
        self.assertEqual(r["last_leave"], at(3600))

    def test_clipped_to_meeting_window(self):
        r = att.user_attendance([(at(-500), at(500), at(500)), (at(3500), at(9999), at(9999))], T0, at(3600), at(9999), 75)
        self.assertEqual(r["total_seconds"], 600)

    def test_threshold_boundary(self):
        self.assertEqual(self.summary([(at(0), at(2700), at(2700))])["status"], "present")  # exactly 75%
        self.assertEqual(self.summary([(at(0), at(2699), at(2699))])["status"], "partial")
        self.assertEqual(self.summary([])["status"], "absent")
        self.assertEqual(self.summary([(at(0), at(3600), at(3600))], threshold=100)["status"], "present")

    def test_percentage_capped_and_zero_duration(self):
        r = att.user_attendance([(at(0), at(100), at(100))], T0, at(50), at(100), 75)
        self.assertEqual(r["percentage"], 100.0)
        r = att.user_attendance([(at(0), at(100), at(100))], None, None, at(100), 75)
        self.assertEqual((r["percentage"], r["status"]), (0.0, "absent"))

    def test_percentage_fn(self):
        self.assertEqual(att.percentage(30, 120), 25.0)
        self.assertEqual(att.status_for(75, 75), "present")


def api(user):
    c = APIClient()
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {make_access_token(user)}")
    return c


class MeetingRestTests(TestCase):
    def setUp(self):
        cache.clear()
        self.host = User.objects.create_user("host@x.com", name="Host")
        self.guest = User.objects.create_user("guest@x.com", name="Guest")
        self.h, self.g = api(self.host), api(self.guest)

    def create(self, **kw):
        r = self.h.post("/api/meetings/", {"title": "Standup", **kw}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        return r.json()

    def test_create_and_join(self):
        m = self.create(settings={"max_participants": 500, "attendance_threshold_pct": 60})
        self.assertRegex(m["code"], r"^[a-z]{3}-[a-z]{4}-[a-z]{3}$")
        self.assertEqual(m["status"], "scheduled")
        self.assertEqual(m["my_role"], "host")
        self.assertEqual(m["settings"]["max_participants"], 50)  # the free plan allows 50
        self.assertEqual(m["settings"]["attendance_threshold_pct"], 60)
        self.assertEqual(m["link"], f"/meet/{m['code']}")
        # host join => live
        r = self.h.post(f"/api/meetings/{m['code']}/join/")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["meeting"]["status"], "live")
        self.assertTrue(r.json()["meeting"]["started_at"])
        r = self.g.post(f"/api/meetings/{m['code']}/join/")
        self.assertEqual((r.json()["role"], r.json()["admitted"]), ("participant", True))
        self.assertIn("ice_servers", r.json())
        self.assertEqual(self.g.get(f"/api/meetings/{m['code']}/").json()["my_role"], "participant")
        self.assertEqual(len(self.g.get("/api/meetings/").json()), 1)
        self.assertEqual(self.client.get("/api/ice-servers/").status_code, 200)

    def test_waiting_room_ended_locked_and_unknown(self):
        m = self.create(settings={"waiting_room": True})
        self.h.post(f"/api/meetings/{m['code']}/join/")
        self.assertFalse(self.g.post(f"/api/meetings/{m['code']}/join/").json()["admitted"])
        self.assertEqual(self.g.get("/api/meetings/zzz-zzzz-zzz/").status_code, 404)
        Meeting.objects.filter(code=m["code"]).update(locked=True)
        other = User.objects.create_user("o@x.com")
        self.assertEqual(api(other).post(f"/api/meetings/{m['code']}/join/").status_code, 403)
        self.assertEqual(self.g.post(f"/api/meetings/{m['code']}/end/").status_code, 403)
        self.assertEqual(self.h.post(f"/api/meetings/{m['code']}/end/").status_code, 204)
        self.assertEqual(self.g.post(f"/api/meetings/{m['code']}/join/").status_code, 403)

    def test_full_meeting(self):
        m = self.create(settings={"max_participants": 2})
        self.h.post(f"/api/meetings/{m['code']}/join/")
        meeting = Meeting.objects.get(code=m["code"])
        for u in (self.host, self.guest):
            p, _ = MeetingParticipant.objects.get_or_create(meeting=meeting, user=u, defaults={"role": "participant"})
            AttendanceSession.objects.create(participant=p)
        extra = User.objects.create_user("e@x.com")
        self.assertEqual(api(extra).post(f"/api/meetings/{m['code']}/join/").status_code, 403)

    def test_pro_plan_allows_more(self):
        self.host.plan = "pro"
        self.host.save()
        m = self.create(settings={"max_participants": 30})
        self.assertEqual(m["settings"]["max_participants"], 30)

    def test_csv_export_and_attendance_host_only(self):
        m = self.create()
        code = m["code"]
        self.h.post(f"/api/meetings/{code}/join/")
        self.g.post(f"/api/meetings/{code}/join/")
        meeting = Meeting.objects.get(code=code)
        now = timezone.now()
        Meeting.objects.filter(pk=meeting.pk).update(started_at=now - timedelta(minutes=60))
        p = MeetingParticipant.objects.get(meeting=meeting, user=self.guest)
        AttendanceSession.objects.create(participant=p, joined_at=now - timedelta(minutes=60),
                                         last_heartbeat=now - timedelta(minutes=15), left_at=now - timedelta(minutes=15))
        # guests are refused
        self.assertEqual(self.g.get(f"/api/meetings/{code}/attendance/").status_code, 403)
        self.assertEqual(self.g.get(f"/api/meetings/{code}/attendance/export/?format=csv").status_code, 403)
        # host gets JSON + CSV
        rep = self.h.get(f"/api/meetings/{code}/attendance/").json()
        row = next(r for r in rep["rows"] if r["user"]["email"] == "guest@x.com")
        self.assertEqual(row["status"], "present")
        self.assertAlmostEqual(row["percentage"], 75.0, delta=0.5)
        r = self.h.get(f"/api/meetings/{code}/attendance/export/?format=csv")
        self.assertEqual(r.status_code, 200)
        self.assertIn("text/csv", r["Content-Type"])
        rows = list(csv.reader(io.StringIO(r.content.decode())))
        self.assertEqual(rows[0], ["name", "email", "first_join", "last_leave", "total_minutes", "percentage", "status", "hand_raises"])
        self.assertTrue(any(x[1] == "guest@x.com" for x in rows[1:]))
        # promoted co-host can see it, too
        MeetingParticipant.objects.filter(pk=p.pk).update(role="cohost")
        self.assertEqual(self.g.get(f"/api/meetings/{code}/attendance/").status_code, 200)

    def test_close_stale_command(self):
        m = self.create()
        self.h.post(f"/api/meetings/{m['code']}/join/")
        meeting = Meeting.objects.get(code=m["code"])
        p = MeetingParticipant.objects.get(meeting=meeting, user=self.host)
        old = timezone.now() - timedelta(minutes=10)
        s = AttendanceSession.objects.create(participant=p, joined_at=old - timedelta(minutes=5), last_heartbeat=old)
        fresh = AttendanceSession.objects.create(participant=p)
        call_command("close_stale_attendance", verbosity=0)
        s.refresh_from_db()
        fresh.refresh_from_db()
        self.assertEqual(s.left_at, old)
        self.assertIsNone(fresh.left_at)


app = TokenAuthMiddleware(URLRouter(websocket_urlpatterns))


async def mconnect(user, code):
    comm = WebsocketCommunicator(app, f"/ws/meeting/{code}/?token={make_access_token(user)}")
    ok, close = await comm.connect()
    return comm, ok, close


async def recv_type(comm, kind, limit=20):
    for _ in range(limit):
        frame = await comm.receive_json_from(timeout=3)
        if frame.get("type") == kind:
            return frame
    raise AssertionError(f"no {kind} frame")


class MeetingWSTests(TransactionTestCase):
    def setUp(self):
        cache.clear()
        self.host = User.objects.create_user("host@x.com", name="Host")
        self.u1 = User.objects.create_user("u1@x.com", name="One")
        self.u2 = User.objects.create_user("u2@x.com", name="Two")

    def make(self, **settings):
        from . import services

        m = services.create_meeting(self.host, {"title": "t", "settings": settings})
        services.join_meeting(self.host, m.code)
        for u in (self.u1, self.u2):
            services.join_meeting(u, m.code)
        return m

    async def test_requires_participant_row(self):
        m = await db(self.make)()
        outsider = await db(User.objects.create_user)("out@x.com")
        comm, ok, close = await mconnect(outsider, m.code)
        self.assertFalse(ok)
        self.assertEqual(close, 4403)

    async def test_state_attendance_and_hand_order(self):
        m = await db(self.make)()
        ch, ok, _ = await mconnect(self.host, m.code)
        self.assertTrue(ok)
        state = await recv_type(ch, "meeting.state")
        self.assertEqual(state["you"]["role"], "host")
        c1, _, _ = await mconnect(self.u1, m.code)
        c2, _, _ = await mconnect(self.u2, m.code)
        st1 = await recv_type(c1, "meeting.state")
        self.assertEqual([p["user_id"] for p in st1["participants"]], [self.host.id, self.u1.id])
        joined = await recv_type(ch, "participant.joined")
        self.assertEqual(joined["participant"]["user_id"], self.u1.id)
        await recv_type(c1, "participant.joined")  # u2 joined
        await recv_type(c2, "meeting.state")

        # u2 raises first, then u1, then host
        await c2.send_json_to({"type": "hand.raise"})
        r = await recv_type(ch, "hand.raised")
        self.assertEqual(r["user_id"], self.u2.id)
        await c1.send_json_to({"type": "hand.raise"})
        await recv_type(ch, "hand.raised")
        await c1.send_json_to({"type": "hand.raise"})  # duplicate ignored
        await ch.send_json_to({"type": "hand.raise"})
        await recv_type(c2, "hand.raised")
        await recv_type(c2, "hand.raised")
        await recv_type(c2, "hand.raised")
        # a late joiner sees the queue in order
        late = await db(User.objects.create_user)("late@x.com", name="Late")
        from . import services

        await db(services.join_meeting)(late, m.code)
        cl, _, _ = await mconnect(late, m.code)
        stl = await recv_type(cl, "meeting.state")
        self.assertEqual(stl["hands"], [self.u2.id, self.u1.id, self.host.id])
        # non-host cannot lower someone else's hand; host can
        await c1.send_json_to({"type": "hand.lower", "user_id": self.u2.id})
        await recv_type(c1, "error")
        await ch.send_json_to({"type": "hand.lower", "user_id": self.u2.id})
        low = await recv_type(c1, "hand.lowered")
        self.assertEqual(low["user_id"], self.u2.id)
        # disconnect lowers hand + closes the attendance session
        await recv_type(ch, "hand.lowered")  # host's own broadcast for u2
        await c1.disconnect()
        left_hand = await recv_type(ch, "hand.lowered")
        self.assertEqual(left_hand["user_id"], self.u1.id)
        left = await recv_type(ch, "participant.left")
        self.assertEqual(left["user_id"], self.u1.id)
        sessions = await db(lambda: list(AttendanceSession.objects.filter(participant__user=self.u1)))()
        self.assertEqual(len(sessions), 1)
        self.assertIsNotNone(sessions[0].left_at)
        hands = await db(lambda: list(m.hand_raises.filter(user=self.u1).values_list("lowered_at", flat=True)))()
        self.assertEqual(len(hands), 1)
        self.assertIsNotNone(hands[0])
        for c in (ch, c2, cl):
            await c.disconnect()

    async def test_heartbeat_chat_signal_permissions(self):
        m = await db(self.make)(allow_screen_share="host", allow_whiteboard_edit="host")
        ch, _, _ = await mconnect(self.host, m.code)
        c1, _, _ = await mconnect(self.u1, m.code)
        await recv_type(c1, "meeting.state")
        before = await db(lambda: AttendanceSession.objects.get(participant__user=self.u1).last_heartbeat)()
        await c1.send_json_to({"type": "heartbeat"})
        await c1.send_json_to({"type": "chat", "text": "hi"})
        chat = await recv_type(ch, "chat")
        self.assertEqual((chat["text"], chat["name"]), ("hi", "One"))
        after = await db(lambda: AttendanceSession.objects.get(participant__user=self.u1).last_heartbeat)()
        self.assertGreater(after, before)
        # signal relay
        await c1.send_json_to({"type": "signal", "to_user_id": self.host.id, "kind": "offer", "data": {"sdp": "x"}})
        sig = await recv_type(ch, "signal")
        self.assertEqual((sig["from_user_id"], sig["kind"], sig["data"]), (self.u1.id, "offer", {"sdp": "x"}))
        # permissions
        await c1.send_json_to({"type": "screenshare.state", "sharing": True})
        await recv_type(c1, "error")
        await c1.send_json_to({"type": "whiteboard.update", "action": "add", "stroke": {"id": "s1"}})
        await recv_type(c1, "error")
        await ch.send_json_to({"type": "screenshare.state", "sharing": True})
        upd = await recv_type(c1, "participant.updated")
        self.assertTrue(upd["participant"]["sharing"])
        await ch.send_json_to({"type": "whiteboard.update", "action": "add", "stroke": {"id": "s1", "tool": "pen"}})
        wb = await recv_type(c1, "whiteboard.update")
        self.assertEqual(wb["stroke"]["id"], "s1")
        saved = await db(lambda: Meeting.objects.get(pk=m.pk).whiteboard)()
        self.assertEqual(len(saved), 1)
        # host controls: non-host refused, host mutes, locks, removes
        await c1.send_json_to({"type": "host.mute", "user_id": self.host.id})
        await recv_type(c1, "error")
        await ch.send_json_to({"type": "host.mute", "user_id": self.u1.id})
        await recv_type(c1, "muted")
        await ch.send_json_to({"type": "host.lock", "locked": True})
        lk = await recv_type(c1, "locked")
        self.assertTrue(lk["locked"])
        await ch.send_json_to({"type": "host.remove", "user_id": self.u1.id})
        await recv_type(c1, "removed")
        out = await c1.receive_output(timeout=3)
        self.assertEqual(out["type"], "websocket.close")
        self.assertEqual(out["code"], 4403)
        again = await db(lambda: __import__("meetings.services", fromlist=["x"]).join_meeting)()
        with self.assertRaises(Exception):
            await db(again)(self.u1, m.code)
        await ch.disconnect()

    async def test_waiting_room_admit_and_end(self):
        m = await db(self.make)(waiting_room=True)
        ch, _, _ = await mconnect(self.host, m.code)
        c1, ok, _ = await mconnect(self.u1, m.code)
        self.assertTrue(ok)
        st = await recv_type(c1, "meeting.state")
        self.assertFalse(st["you"]["admitted"])
        self.assertEqual(st["participants"], [])
        w = await recv_type(ch, "waiting")
        self.assertEqual(w["user_id"], self.u1.id)
        await c1.send_json_to({"type": "chat", "text": "let me in"})
        await recv_type(c1, "error")
        count = await db(lambda: AttendanceSession.objects.filter(participant__user=self.u1).count())()
        self.assertEqual(count, 0)
        await ch.send_json_to({"type": "host.admit", "user_id": self.u1.id})
        await recv_type(c1, "admitted")
        st2 = await recv_type(c1, "meeting.state")
        self.assertTrue(st2["you"]["admitted"])
        self.assertEqual(len(st2["participants"]), 2)
        await ch.send_json_to({"type": "host.end"})
        await recv_type(c1, "ended")
        out = await c1.receive_output(timeout=3)
        self.assertEqual(out["type"], "websocket.close")
        status = await db(lambda: Meeting.objects.get(pk=m.pk).status)()
        self.assertEqual(status, "ended")
        open_sessions = await db(lambda: AttendanceSession.objects.filter(left_at__isnull=True).count())()
        self.assertEqual(open_sessions, 0)
