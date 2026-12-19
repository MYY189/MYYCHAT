import re

from django.core.cache import cache
from channels.db import database_sync_to_async
from django.test import TestCase, TransactionTestCase, override_settings
from rest_framework.test import APIClient

from .authentication import make_access_token
from .models import PhoneOTP, User


def api(user):
    c = APIClient()
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {make_access_token(user)}")
    return c


@override_settings(PHONE_VERIFICATION_REQUIRED=True, SMS_BACKEND="console")
class PhoneVerifyTests(TestCase):
    def setUp(self):
        cache.clear()
        self.u = User.objects.create_user("new@x.com", name="New")
        self.other = User.objects.create_user("other@x.com", name="Other", phone="+923009999999")
        User.objects.filter(pk=self.other.pk).update(phone_verified_at="2026-01-01T00:00:00Z")

    def start(self, phone="+923001234567", user=None):
        with self.assertLogs("accounts.sms", "WARNING") as cm:
            r = api(user or self.u).post("/api/auth/phone/start/", {"phone": phone}, format="json")
        code = re.search(r"code is (\d{6})", cm.output[0]) if r.status_code == 200 else None
        return r, code.group(1) if code else None

    def test_everything_but_sign_in_and_profile_is_blocked_until_confirmed(self):
        c = api(self.u)
        r = c.get("/api/conversations/")
        self.assertEqual((r.status_code, r.json()["code"]), (403, "phone_required"))
        self.assertEqual(c.get("/api/contacts/").status_code, 403)
        self.assertEqual(c.get("/api/keys/me/").status_code, 403)
        me = c.get("/api/me/").json()
        self.assertEqual((me["phone_required"], me["phone_verified"]), (True, False))
        self.assertEqual(c.patch("/api/me/", {"name": "Neo"}, format="json").status_code, 200)

    def test_code_flow_saves_the_number_only_after_confirming(self):
        r, code = self.start()
        self.assertEqual(r.status_code, 200)
        self.u.refresh_from_db()
        self.assertIsNone(self.u.phone)  # not saved yet
        bad = api(self.u).post("/api/auth/phone/verify/", {"phone": "+923001234567", "code": "000000" if code != "000000" else "111111"}, format="json")
        self.assertEqual(bad.status_code, 400)
        ok = api(self.u).post("/api/auth/phone/verify/", {"phone": "+923001234567", "code": code}, format="json")
        self.assertEqual(ok.status_code, 200, ok.content)
        self.assertEqual((ok.json()["phone"], ok.json()["phone_verified"]), ("+923001234567", True))
        self.assertEqual(api(self.u).get("/api/conversations/").status_code, 200)  # unlocked
        # a code works only once
        self.assertEqual(api(self.u).post("/api/auth/phone/verify/", {"phone": "+923001234567", "code": code}, format="json").status_code, 400)

    def test_code_is_tied_to_the_number_and_the_person(self):
        _, code = self.start("+923001234567")
        wrong_number = api(self.u).post("/api/auth/phone/verify/", {"phone": "+923007654321", "code": code}, format="json")
        self.assertEqual(wrong_number.status_code, 400)
        thief = User.objects.create_user("thief@x.com")
        self.assertEqual(api(thief).post("/api/auth/phone/verify/", {"phone": "+923001234567", "code": code}, format="json").status_code, 400)

    def test_five_wrong_codes_burn_the_code(self):
        _, code = self.start()
        for _i in range(5):
            api(self.u).post("/api/auth/phone/verify/", {"phone": "+923001234567", "code": "999999" if code != "999999" else "888888"}, format="json")
        r = api(self.u).post("/api/auth/phone/verify/", {"phone": "+923001234567", "code": code}, format="json")
        self.assertEqual(r.status_code, 400)
        self.u.refresh_from_db()
        self.assertIsNone(self.u.phone_verified_at)

    def test_expired_code(self):
        _, code = self.start()
        PhoneOTP.objects.update(expires_at="2000-01-01T00:00:00Z")
        self.assertEqual(api(self.u).post("/api/auth/phone/verify/", {"phone": "+923001234567", "code": code}, format="json").status_code, 400)

    def test_a_new_code_replaces_the_old_one(self):
        _, first = self.start()
        _, second = self.start()
        if first != second:
            self.assertEqual(api(self.u).post("/api/auth/phone/verify/", {"phone": "+923001234567", "code": first}, format="json").status_code, 400)
        self.assertEqual(api(self.u).post("/api/auth/phone/verify/", {"phone": "+923001234567", "code": second}, format="json").status_code, 200)

    def test_number_of_another_account_is_refused(self):
        r = api(self.u).post("/api/auth/phone/start/", {"phone": "+923009999999"}, format="json")
        self.assertEqual(r.status_code, 400)
        self.assertEqual(PhoneOTP.objects.count(), 0)

    def test_bad_numbers_and_limits(self):
        self.assertEqual(api(self.u).post("/api/auth/phone/start/", {"phone": "0300123"}, format="json").status_code, 400)
        self.assertEqual(api(self.u).post("/api/auth/phone/start/", {}, format="json").status_code, 400)
        for _i in range(3):
            self.start()
        r = api(self.u).post("/api/auth/phone/start/", {"phone": "+923001234567"}, format="json")
        self.assertEqual(r.status_code, 429)
        self.assertGreater(r.json()["retry_after"], 0)

    def test_one_number_cannot_be_spammed_from_many_accounts(self):
        for i in range(5):
            self.start(user=User.objects.create_user(f"s{i}@x.com"))
        r = api(User.objects.create_user("s9@x.com")).post("/api/auth/phone/start/", {"phone": "+923001234567"}, format="json")
        self.assertEqual(r.status_code, 429)

    def test_number_cannot_be_changed_without_a_code_and_cannot_be_removed(self):
        c = api(self.other)
        self.assertEqual(c.patch("/api/me/", {"phone": "+923000000001"}, format="json").status_code, 400)
        self.assertEqual(c.patch("/api/me/", {"phone": None}, format="json").status_code, 400)
        self.assertEqual(c.patch("/api/me/", {"phone": "+923009999999", "name": "Same"}, format="json").status_code, 200)

    def test_changing_the_number_keeps_the_old_one_until_confirmed(self):
        c = api(self.other)
        with self.assertLogs("accounts.sms", "WARNING") as cm:
            self.assertEqual(c.post("/api/auth/phone/start/", {"phone": "+923000000002"}, format="json").status_code, 200)
        self.other.refresh_from_db()
        self.assertEqual(self.other.phone, "+923009999999")
        code = re.search(r"code is (\d{6})", cm.output[0]).group(1)
        self.assertEqual(c.post("/api/auth/phone/verify/", {"phone": "+923000000002", "code": code}, format="json").json()["phone"], "+923000000002")
        # the new number is searchable through its hash
        self.other.refresh_from_db()
        self.assertTrue(self.other.phone_hash)

    @override_settings(SMS_BACKEND="twilio", TWILIO_ACCOUNT_SID="", TWILIO_AUTH_TOKEN="")
    def test_server_without_sms_says_so_and_stores_nothing(self):
        r = api(self.u).post("/api/auth/phone/start/", {"phone": "+923001234567"}, format="json")
        self.assertEqual(r.status_code, 503)
        self.assertEqual(PhoneOTP.objects.count(), 0)

    @override_settings(PHONE_VERIFICATION_REQUIRED=False)
    def test_switch_off_restores_the_old_behaviour(self):
        self.assertEqual(api(self.u).get("/api/conversations/").status_code, 200)


@override_settings(PHONE_VERIFICATION_REQUIRED=True)
class PhoneWsTests(TransactionTestCase):
    async def test_live_connection_needs_a_confirmed_number(self):
        from chat.tests import connect
        raw = await database_sync_to_async(User.objects.create_user)("raw@x.com")
        done = await database_sync_to_async(User.objects.create_user)("done@x.com", phone="+923001111111")
        await database_sync_to_async(User.objects.filter(pk=done.pk).update)(phone_verified_at="2026-01-01T00:00:00Z")
        c1, ok1, _ = await connect(raw)
        self.assertFalse(ok1)
        c2, ok2, _ = await connect(done)
        self.assertTrue(ok2)
        await c2.disconnect()


import json as _json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

from accounts import sms as _sms


class TextBeeTests(TestCase):
    """The real HTTP call, against a local fake of the TextBee API."""

    def _server(self, status=200):
        seen = {}

        class H(BaseHTTPRequestHandler):
            def do_POST(self):
                seen["path"] = self.path
                seen["key"] = self.headers.get("x-api-key")
                seen["body"] = _json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"data":{"smsBatchId":"b1"}}')

            def log_message(self, *a):
                pass

        srv = HTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        self.addCleanup(srv.shutdown)
        return srv, seen

    def test_sends_with_key_and_device(self):
        srv, seen = self._server()
        with override_settings(SMS_BACKEND="textbee", TEXTBEE_API_KEY="k123", TEXTBEE_DEVICE_ID="dev9", TEXTBEE_BASE_URL=f"http://127.0.0.1:{srv.server_port}/api/v1"):
            _sms.send_sms("+15551230000", "Your code is 123456")
        self.assertEqual(seen["path"], "/api/v1/gateway/send-sms")
        self.assertEqual(seen["key"], "k123")
        self.assertEqual(seen["body"], {"recipients": ["+15551230000"], "message": "Your code is 123456", "deviceId": "dev9"})

    def test_device_id_is_optional(self):
        srv, seen = self._server()
        with override_settings(SMS_BACKEND="textbee", TEXTBEE_API_KEY="k", TEXTBEE_DEVICE_ID="", TEXTBEE_BASE_URL=f"http://127.0.0.1:{srv.server_port}/api/v1"):
            _sms.send_sms("+15551230000", "x")
        self.assertNotIn("deviceId", seen["body"])

    def test_provider_error_becomes_smsfailed(self):
        srv, _ = self._server(status=429)
        with override_settings(SMS_BACKEND="textbee", TEXTBEE_API_KEY="k", TEXTBEE_BASE_URL=f"http://127.0.0.1:{srv.server_port}/api/v1"):
            with self.assertRaises(_sms.SmsFailed):
                _sms.send_sms("+15551230000", "x")

    def test_missing_key_is_not_configured(self):
        with override_settings(SMS_BACKEND="textbee", TEXTBEE_API_KEY=""):
            self.assertFalse(_sms.configured())
            with self.assertRaises(_sms.SmsNotConfigured):
                _sms.send_sms("+15551230000", "x")


class TextBeeEndToEndTests(TextBeeTests):
    """Whole sign-up path: API asks for a code, the text goes to (fake) TextBee, the code from that text verifies."""

    def test_code_in_the_textbee_message_verifies_the_number(self):
        cache.clear()
        srv, seen = self._server()
        u = User.objects.create_user("tb@x.com", name="Tb")
        with override_settings(PHONE_VERIFICATION_REQUIRED=True, SMS_BACKEND="textbee", TEXTBEE_API_KEY="k", TEXTBEE_BASE_URL=f"http://127.0.0.1:{srv.server_port}/api/v1"):
            r = api(u).post("/api/auth/phone/start/", {"phone": "+923001234567"}, format="json")
            self.assertEqual(r.status_code, 200, r.content)
            self.assertEqual(seen["body"]["recipients"], ["+923001234567"])
            code = re.search(r"(\d{6})", seen["body"]["message"]).group(1)
            ok = api(u).post("/api/auth/phone/verify/", {"phone": "+923001234567", "code": code}, format="json")
            self.assertEqual((ok.status_code, ok.json()["phone_verified"]), (200, True))

    def test_textbee_outage_gives_502_not_a_crash(self):
        cache.clear()
        u = User.objects.create_user("tb2@x.com")
        with override_settings(PHONE_VERIFICATION_REQUIRED=True, SMS_BACKEND="textbee", TEXTBEE_API_KEY="k", TEXTBEE_BASE_URL="http://127.0.0.1:9/api/v1"):
            r = api(u).post("/api/auth/phone/start/", {"phone": "+923001234567"}, format="json")
        self.assertEqual(r.status_code, 502)
