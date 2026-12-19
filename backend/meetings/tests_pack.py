"""Meeting pack: live captions, saved transcript, AI summary and breakout rooms."""
from unittest import mock

from channels.db import database_sync_to_async as db
from django.core.cache import cache
from django.test import TestCase, TransactionTestCase, override_settings
from rest_framework.test import APIClient

from accounts.authentication import make_access_token
from accounts.models import User

from . import services
from .models import Meeting, TranscriptLine
from .tests import mconnect, recv_type

AI = {
    "claude": {"api_key": "", "model": "m", "base_url": "http://x"},
    "openai": {"api_key": "", "model": "m", "base_url": "http://x"},
    "gemini": {"api_key": "", "model": "m", "base_url": "http://x"},
    "llama": {"api_key": "", "model": "llama-test", "base_url": "http://llama.test/v1"},
}


def client(user):
    c = APIClient()
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {make_access_token(user)}")
    return c


class PackWsTests(TransactionTestCase):
    def setUp(self):
        cache.clear()
        self.host = User.objects.create_user("host@x.com", name="Host")
        self.u1 = User.objects.create_user("u1@x.com", name="One")
        self.u2 = User.objects.create_user("u2@x.com", name="Two")
        self.u3 = User.objects.create_user("u3@x.com", name="Three")

    def make(self):
        m = services.create_meeting(self.host, {"title": "Planning"})
        services.join_meeting(self.host, m.code)
        for u in (self.u1, self.u2, self.u3):
            services.join_meeting(u, m.code)
        return m

    async def room(self, m, users):
        comms = []
        for u in users:
            c, ok, _ = await mconnect(u, m.code)
            self.assertTrue(ok)
            await recv_type(c, "meeting.state")
            comms.append(c)
        return comms

    async def test_caption_relayed_but_not_saved_until_transcript_on(self):
        m = await db(self.make)()
        ch, c1 = await self.room(m, [self.host, self.u1])
        await c1.send_json_to({"type": "caption", "text": "hello  there", "final": True})
        got = await recv_type(ch, "caption")
        self.assertEqual((got["name"], got["text"], got["final"], got["room"]), ("One", "hello there", True, "main"))
        self.assertEqual(await db(TranscriptLine.objects.count)(), 0)
        await ch.send_json_to({"type": "host.transcript", "on": True})
        st = await recv_type(c1, "transcript.state")
        self.assertTrue(st["on"])
        await c1.send_json_to({"type": "caption", "text": "interim words", "final": False})
        await c1.send_json_to({"type": "caption", "text": "We ship on Friday.", "final": True})
        await recv_type(ch, "caption")
        await recv_type(ch, "caption")
        rows = await db(lambda: list(TranscriptLine.objects.values_list("user_id", "text")))()
        self.assertEqual(rows, [(self.u1.id, "We ship on Friday.")])  # interim text never stored

    async def test_anyone_can_turn_captions_on_and_late_joiners_see_it(self):
        m = await db(self.make)()
        ch, c1 = await self.room(m, [self.host, self.u1])
        await c1.send_json_to({"type": "captions.set", "on": True})
        st = await recv_type(ch, "captions.state")
        self.assertEqual((st["on"], st["by"]), (True, "One"))
        c2, _, _ = await mconnect(self.u2, m.code)
        self.assertTrue((await recv_type(c2, "meeting.state"))["captions_on"])
        await ch.send_json_to({"type": "captions.set", "on": False})
        self.assertFalse((await recv_type(c2, "captions.state"))["on"])

    async def test_only_host_like_can_toggle_transcript(self):
        m = await db(self.make)()
        ch, c1 = await self.room(m, [self.host, self.u1])
        await c1.send_json_to({"type": "host.transcript", "on": True})
        err = await recv_type(c1, "error")
        self.assertIn("host", err["detail"].lower())
        self.assertFalse((await db(Meeting.objects.get)(pk=m.pk)).transcript_on)

    async def test_breakout_rooms_assign_signal_and_end(self):
        m = await db(self.make)()
        ch, c1, c2, c3 = await self.room(m, [self.host, self.u1, self.u2, self.u3])
        await ch.send_json_to({"type": "host.breakout.start", "rooms": ["Alpha", "Beta"]})  # auto-assign
        st = await recv_type(c1, "breakout.state")
        b = st["breakouts"]
        self.assertTrue(b["active"])
        self.assertEqual([r["name"] for r in b["rooms"]], ["Alpha", "Beta"])
        self.assertEqual(b["assign"], {str(self.u1.id): "r1", str(self.u2.id): "r2", str(self.u3.id): "r1"})
        self.assertNotIn(str(self.host.id), b["assign"])
        # signals only inside the same room
        await c1.send_json_to({"type": "signal", "to_user_id": self.u2.id, "kind": "offer", "data": {}})
        self.assertEqual((await recv_type(c1, "error"))["detail"], "User is not in the meeting.")
        await c1.send_json_to({"type": "signal", "to_user_id": self.u3.id, "kind": "offer", "data": {}})
        sig = await recv_type(c3, "signal")
        self.assertEqual(sig["from_user_id"], self.u1.id)
        # captions carry the room, host moves a person, then ends
        await c2.send_json_to({"type": "caption", "text": "in beta", "final": False})
        self.assertEqual((await recv_type(ch, "caption"))["room"], "r2")
        await ch.send_json_to({"type": "host.breakout.move", "user_id": self.u2.id, "room": "r1"})
        moved = await recv_type(c1, "breakout.state")
        self.assertEqual(moved["breakouts"]["assign"][str(self.u2.id)], "r1")
        await c1.send_json_to({"type": "signal", "to_user_id": self.u2.id, "kind": "offer", "data": {}})
        self.assertEqual((await recv_type(c2, "signal"))["from_user_id"], self.u1.id)
        await ch.send_json_to({"type": "host.breakout.end"})
        for _ in range(5):  # c3 also has the earlier start/move broadcasts queued
            ended = await recv_type(c3, "breakout.state")
            if not ended["breakouts"]["active"]:
                break
        self.assertEqual(ended["breakouts"], {"active": False, "rooms": [], "assign": {}})

    async def test_breakout_validation_and_permissions(self):
        m = await db(self.make)()
        ch, c1 = await self.room(m, [self.host, self.u1])
        await c1.send_json_to({"type": "host.breakout.start", "rooms": ["a", "b"]})
        await recv_type(c1, "error")
        await ch.send_json_to({"type": "host.breakout.start", "rooms": ["only one"]})
        self.assertIn("between 2 and", (await recv_type(ch, "error"))["detail"])
        await ch.send_json_to({"type": "host.breakout.start", "rooms": ["a", "b"], "assign": {str(self.u1.id): 5}})
        self.assertIn("room number", (await recv_type(ch, "error"))["detail"])
        await ch.send_json_to({"type": "host.breakout.start", "rooms": ["a", "b"], "assign": {"99999": 0}})
        self.assertIn("not in this meeting", (await recv_type(ch, "error"))["detail"])
        await ch.send_json_to({"type": "host.breakout.move", "user_id": self.u1.id, "room": "r1"})
        self.assertIn("not open", (await recv_type(ch, "error"))["detail"])

    async def test_late_joiner_gets_room_in_state(self):
        m = await db(self.make)()
        (ch,) = await self.room(m, [self.host])
        await ch.send_json_to({"type": "host.breakout.start", "rooms": ["a", "b"], "assign": {str(self.u1.id): 1}})
        await recv_type(ch, "breakout.state")
        c1, ok, _ = await mconnect(self.u1, m.code)
        st = await recv_type(c1, "meeting.state")
        self.assertEqual(st["breakouts"]["assign"], {str(self.u1.id): "r2"})
        self.assertTrue(st["breakouts"]["active"])
        mine = [p for p in st["participants"] if p["user_id"] == self.u1.id]
        self.assertEqual([p["room"] for p in mine], ["r2"])


@override_settings(AI_PROVIDERS=AI)
class SummaryRestTests(TestCase):
    def setUp(self):
        cache.clear()
        self.host = User.objects.create_user("host@x.com", name="Host")
        self.guest = User.objects.create_user("guest@x.com", name="Guest")
        m = services.create_meeting(self.host, {"title": "Planning"})
        services.join_meeting(self.host, m.code)
        services.join_meeting(self.guest, m.code)
        self.m = m
        self.h, self.g = client(self.host), client(self.guest)

    def add_lines(self):
        TranscriptLine.objects.create(meeting=self.m, user=self.host, text="Let us ship on Friday.")
        TranscriptLine.objects.create(meeting=self.m, user=self.guest, text="I will write the release notes.")

    def test_summary_needs_transcript(self):
        r = self.h.post(f"/api/meetings/{self.m.code}/summary/", {}, format="json")
        self.assertEqual(r.status_code, 400)
        self.assertIn("No transcript", r.json()["detail"])

    def test_only_host_like_can_read_or_create(self):
        self.assertEqual(self.g.get(f"/api/meetings/{self.m.code}/summary/").status_code, 403)
        self.assertEqual(self.g.post(f"/api/meetings/{self.m.code}/summary/", {}, format="json").status_code, 403)
        self.assertEqual(self.g.get(f"/api/meetings/{self.m.code}/transcript/").status_code, 403)

    @mock.patch("meetings.summary.providers.complete", return_value="## Summary\nShip Friday.")
    def test_generate_saves_and_counts_usage(self, complete):
        self.add_lines()
        r = self.h.post(f"/api/meetings/{self.m.code}/summary/", {}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()["summary"], "## Summary\nShip Friday.")
        self.assertEqual(r.json()["provider"], "llama")
        self.assertEqual(r.json()["lines"], 2)
        provider, system, convo = complete.call_args[0]
        self.assertEqual(provider, "llama")
        self.assertIn("Host: Let us ship on Friday.", convo[0]["content"])
        self.assertIn("Guest: I will write the release notes.", convo[0]["content"])
        self.assertIn("Meeting title: Planning", convo[0]["content"])
        self.assertEqual(self.h.get(f"/api/meetings/{self.m.code}/summary/").json()["summary"], "## Summary\nShip Friday.")
        self.assertTrue(self.h.get(f"/api/meetings/{self.m.code}/").json()["has_summary"])
        from assistant.services import usage_today
        self.assertEqual(usage_today(self.host), 1)

    @mock.patch("meetings.summary.providers.complete", side_effect=__import__("assistant.providers", fromlist=["x"]).ProviderError("boom", 502))
    def test_provider_failure_keeps_old_summary_and_usage(self, complete):
        self.add_lines()
        r = self.h.post(f"/api/meetings/{self.m.code}/summary/", {}, format="json")
        self.assertEqual(r.status_code, 502)
        from assistant.services import usage_today
        self.assertEqual(usage_today(self.host), 0)

    def test_no_provider_configured(self):
        self.add_lines()
        empty = {k: {**v, "api_key": "", "base_url": ""} for k, v in AI.items()}
        with override_settings(AI_PROVIDERS=empty):
            r = self.h.post(f"/api/meetings/{self.m.code}/summary/", {}, format="json")
        self.assertEqual(r.status_code, 503)

    def test_transcript_download(self):
        self.add_lines()
        r = self.h.get(f"/api/meetings/{self.m.code}/transcript/")
        self.assertEqual(r.status_code, 200)
        body = r.content.decode()
        self.assertIn("Host: Let us ship on Friday.", body)
        self.assertIn("attachment", r["Content-Disposition"])


class ScreenAndRecordTests(PackWsTests):
    async def test_host_grants_and_revokes_screen_access(self):
        m = await db(self.make)()
        await db(lambda: Meeting.objects.filter(pk=m.pk).update(settings={**m.settings, "allow_screen_share": "host"}))()
        ch, c1 = await self.room(m, [self.host, self.u1])
        await c1.send_json_to({"type": "screenshare.state", "sharing": True})
        self.assertIn("not allowed", (await recv_type(c1, "error"))["detail"])
        await ch.send_json_to({"type": "host.screen", "user_id": self.u1.id, "allow": True})
        upd = await recv_type(c1, "participant.updated")
        self.assertTrue(upd["participant"]["can_share"])
        await c1.send_json_to({"type": "screenshare.state", "sharing": True})
        shared = await recv_type(ch, "participant.updated")
        while not shared["participant"]["sharing"]:
            shared = await recv_type(ch, "participant.updated")
        await ch.send_json_to({"type": "host.screen", "user_id": self.u1.id, "allow": False})
        stop = await recv_type(c1, "screen.stop")
        self.assertEqual(stop["by"], "Host")

    async def test_host_can_request_and_force_stop(self):
        m = await db(self.make)()
        ch, c1 = await self.room(m, [self.host, self.u1])
        await ch.send_json_to({"type": "host.screen.request", "user_id": self.u1.id})
        self.assertEqual((await recv_type(c1, "screen.requested"))["by"], "Host")
        await c1.send_json_to({"type": "screenshare.state", "sharing": True})
        await ch.send_json_to({"type": "host.screen.stop", "user_id": self.u1.id})
        await recv_type(c1, "screen.stop")

    async def test_participant_cannot_control_screen_access(self):
        m = await db(self.make)()
        ch, c1, c2 = await self.room(m, [self.host, self.u1, self.u2])
        await c1.send_json_to({"type": "host.screen", "user_id": self.u2.id, "allow": False})
        self.assertIn("host", (await recv_type(c1, "error"))["detail"].lower())

    async def test_only_host_records_and_late_joiners_see_it(self):
        m = await db(self.make)()
        ch, c1 = await self.room(m, [self.host, self.u1])
        await c1.send_json_to({"type": "host.record", "on": True})
        self.assertIn("host", (await recv_type(c1, "error"))["detail"].lower())
        await ch.send_json_to({"type": "host.record", "on": True})
        st = await recv_type(c1, "recording.state")
        self.assertEqual((st["on"], st["by"]), (True, "Host"))
        c2, _, _ = await mconnect(self.u2, m.code)
        self.assertTrue((await recv_type(c2, "meeting.state"))["recording"])
        await ch.send_json_to({"type": "host.record", "on": False})
        self.assertFalse((await recv_type(c1, "recording.state"))["on"])


class SharedNotesTests(PackWsTests):
    async def test_everyone_sees_notes_and_late_joiners_get_them(self):
        m = await db(self.make)()
        ch, c1 = await self.room(m, [self.host, self.u1])
        await c1.send_json_to({"type": "notes.add", "text": "  Decide on Friday release  "})
        added = await recv_type(ch, "notes.added")
        self.assertEqual((added["note"]["text"], added["note"]["name"], added["note"]["id"]), ("Decide on Friday release", "One", 1))
        await recv_type(c1, "notes.added")  # the sender gets its own note back too
        await ch.send_json_to({"type": "notes.add", "text": "Ana owns the demo"})
        self.assertEqual((await recv_type(c1, "notes.added"))["note"]["id"], 2)
        c2, _, _ = await mconnect(self.u2, m.code)
        st = await recv_type(c2, "meeting.state")
        self.assertEqual([n["text"] for n in st["notes"]], ["Decide on Friday release", "Ana owns the demo"])
        self.assertFalse(st["notes_locked"])

    async def test_edit_own_only_and_delete_by_author_or_host(self):
        m = await db(self.make)()
        ch, c1, c2 = await self.room(m, [self.host, self.u1, self.u2])
        await c1.send_json_to({"type": "notes.add", "text": "mine"})
        await recv_type(c2, "notes.added")
        await c2.send_json_to({"type": "notes.edit", "id": 1, "text": "hijack"})
        self.assertIn("own", (await recv_type(c2, "error"))["detail"])
        await c2.send_json_to({"type": "notes.delete", "id": 1})
        self.assertIn("author or the host", (await recv_type(c2, "error"))["detail"])
        await c1.send_json_to({"type": "notes.edit", "id": 1, "text": "mine, edited"})
        up = await recv_type(c2, "notes.updated")
        self.assertEqual((up["note"]["text"], up["note"]["edited"]), ("mine, edited", True))
        await ch.send_json_to({"type": "notes.delete", "id": 1})  # the host may remove anyone's note
        self.assertEqual((await recv_type(c1, "notes.removed"))["id"], 1)
        await c1.send_json_to({"type": "notes.edit", "id": 1, "text": "gone"})
        self.assertIn("not found", (await recv_type(c1, "error"))["detail"].lower())

    async def test_host_lock_blocks_participants_not_host(self):
        m = await db(self.make)()
        ch, c1 = await self.room(m, [self.host, self.u1])
        await c1.send_json_to({"type": "host.notes_lock", "locked": True})
        self.assertIn("host", (await recv_type(c1, "error"))["detail"].lower())
        await ch.send_json_to({"type": "host.notes_lock", "locked": True})
        lk = await recv_type(c1, "notes.lock")
        self.assertEqual((lk["locked"], lk["by"]), (True, "Host"))
        await c1.send_json_to({"type": "notes.add", "text": "blocked"})
        self.assertIn("locked", (await recv_type(c1, "error"))["detail"])
        await ch.send_json_to({"type": "notes.add", "text": "host can still write"})
        self.assertEqual((await recv_type(c1, "notes.added"))["note"]["text"], "host can still write")
        c2, _, _ = await mconnect(self.u2, m.code)
        self.assertTrue((await recv_type(c2, "meeting.state"))["notes_locked"])

    async def test_empty_and_oversized_notes(self):
        m = await db(self.make)()
        ch, = await self.room(m, [self.host])
        await ch.send_json_to({"type": "notes.add", "text": "   "})
        self.assertIn("empty", (await recv_type(ch, "error"))["detail"])
        await ch.send_json_to({"type": "notes.add", "text": "x" * 5000})
        self.assertEqual(len((await recv_type(ch, "notes.added"))["note"]["text"]), 2000)


class SharedNotesRestTests(TestCase):
    def setUp(self):
        cache.clear()
        self.host = User.objects.create_user("h@x.com", name="Host")
        self.guest = User.objects.create_user("g@x.com", name="Guest")
        self.out = User.objects.create_user("o@x.com", name="Outsider")
        self.m = services.create_meeting(self.host, {"title": "Sync"})
        services.join_meeting(self.host, self.m.code)
        services.join_meeting(self.guest, self.m.code)
        Meeting.objects.filter(pk=self.m.pk).update(notes=[
            {"id": 1, "user_id": self.guest.id, "name": "Guest", "text": "ship it", "at": "2026-11-05T10:15:00Z", "edited": False}])

    def test_participants_read_notes_after_the_meeting_and_download_text(self):
        r = client(self.guest).get(f"/api/meetings/{self.m.code}/notes/")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["notes"][0]["text"], "ship it")
        t = client(self.host).get(f"/api/meetings/{self.m.code}/notes/?format=txt")
        self.assertIn("[10:15] Guest: ship it", t.content.decode())
        self.assertIn("attachment", t["Content-Disposition"])

    def test_outsiders_cannot_read(self):
        self.assertEqual(client(self.out).get(f"/api/meetings/{self.m.code}/notes/").status_code, 403)


async def drain(comms):
    for c in comms:
        while not await c.receive_nothing(timeout=0.05):
            await c.receive_from()


class BigMeetingTests(PackWsTests):
    """50 people can join. Only MAX_STAGE of them send audio and video; the rest are the audience."""

    def make_big(self, n):
        m = services.create_meeting(self.host, {"title": "Webinar"})
        services.join_meeting(self.host, m.code)
        users = [User.objects.create_user(f"p{i}@x.com", name=f"P{i}") for i in range(n)]
        for u in users:
            services.join_meeting(u, m.code)
        return m, users

    def test_fifty_people_can_join_the_fifty_first_cannot(self):
        m, users = self.make_big(49)  # host + 49 = 50
        from meetings.models import AttendanceSession, MeetingParticipant
        for p in MeetingParticipant.objects.filter(meeting=m):
            AttendanceSession.objects.create(participant=p)
        self.assertEqual(m.get_settings()["max_participants"], 50)
        extra = User.objects.create_user("late@x.com", name="Late")
        from accounts.serializers import ApiError
        with self.assertRaises(ApiError) as cm:
            services.join_meeting(extra, m.code)
        self.assertIn("full", str(cm.exception.detail))

    async def test_only_eight_are_on_stage_and_hosts_always_are(self):
        m, users = await db(self.make_big)(11)
        conns = []
        for u in [self.host] + users:
            c, ok, _ = await mconnect(u, m.code)
            self.assertTrue(ok)
            st = await recv_type(c, "meeting.state")
            conns.append(c)
        last = st  # the last joiner's view lists everybody
        by = {p["user_id"]: p for p in last["participants"]}
        self.assertEqual(last["max_stage"], 8)
        self.assertEqual(sum(p["on_stage"] for p in by.values()), 8)
        self.assertTrue(by[self.host.id]["on_stage"])
        self.assertTrue(by[users[0].id]["on_stage"])      # early joiners are on stage
        self.assertFalse(by[users[-1].id]["on_stage"])    # late joiners are in the audience
        self.assertFalse(by[users[-1].id]["can_share"])

    async def test_audience_cannot_publish_or_connect_to_each_other(self):
        m, users = await db(self.make_big)(11)
        conns = {}
        for u in [self.host] + users:
            c, ok, _ = await mconnect(u, m.code)
            await recv_type(c, "meeting.state")
            conns[u.id] = c
        await drain(conns.values())
        aud1, aud2 = users[-1], users[-2]
        c1 = conns[aud1.id]
        await c1.send_json_to({"type": "media.state", "audio": True, "video": True})
        upd = await recv_type(conns[self.host.id], "participant.updated")
        while upd["participant"]["user_id"] != aud1.id or "audio" not in upd["participant"]:
            upd = await recv_type(conns[self.host.id], "participant.updated")
        self.assertEqual((upd["participant"]["audio"], upd["participant"]["video"]), (False, False))
        await c1.send_json_to({"type": "screenshare.state", "sharing": True})
        self.assertIn("not allowed", (await recv_type(c1, "error"))["detail"])
        await c1.send_json_to({"type": "signal", "to_user_id": aud2.id, "kind": "offer", "data": {}})
        await recv_type(c1, "error")
        await c1.send_json_to({"type": "signal", "to_user_id": users[0].id, "kind": "offer", "data": {}})
        got = await recv_type(conns[users[0].id], "signal")  # audience to stage is fine
        self.assertEqual(got["from_user_id"], aud1.id)

    async def test_host_brings_people_on_and_off_stage(self):
        m, users = await db(self.make_big)(11)
        conns = {}
        for u in [self.host] + users:
            c, ok, _ = await mconnect(u, m.code)
            await recv_type(c, "meeting.state")
            conns[u.id] = c
        host, aud = conns[self.host.id], users[-1]
        await drain(conns.values())
        await conns[aud.id].send_json_to({"type": "hand.raise"})
        await recv_type(host, "hand.raised")
        await host.send_json_to({"type": "host.stage", "user_id": aud.id, "on": True})
        self.assertIn("full", (await recv_type(host, "error"))["detail"])
        await host.send_json_to({"type": "host.stage", "user_id": users[0].id, "on": False})
        self.assertFalse((await recv_type(host, "participant.updated"))["participant"]["on_stage"])
        await host.send_json_to({"type": "host.stage", "user_id": aud.id, "on": True})
        low = await recv_type(host, "hand.lowered")
        self.assertEqual(low["user_id"], aud.id)
        up = await recv_type(host, "participant.updated")
        self.assertTrue(up["participant"]["on_stage"])
        # promoted person may now publish and share
        await conns[aud.id].send_json_to({"type": "media.state", "audio": True, "video": False})
        self.assertTrue((await recv_type(host, "participant.updated"))["participant"]["audio"])
        # nobody else can control the stage, and the host stays on it
        await conns[users[1].id].send_json_to({"type": "host.stage", "user_id": users[2].id, "on": False})
        await recv_type(conns[users[1].id], "error")
        await host.send_json_to({"type": "host.stage", "user_id": self.host.id, "on": False})
        self.assertIn("stay on stage", (await recv_type(host, "error"))["detail"])
