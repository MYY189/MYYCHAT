"""Checks every outside service MYYCHAT can use and prints OK / SKIP / FAIL for each.

    python manage.py check_apis                      # reads settings, makes small live calls
    python manage.py check_apis --send-sms +923001234567   # also sends a real test text through the SMS backend
    python manage.py check_apis --send-email you@gmail.com
"""
import json
import urllib.request

from django.conf import settings
from django.core.mail import send_mail
from django.core.management.base import BaseCommand


class Command(BaseCommand):
    help = "Check SMS (TextBee/Twilio), email, AI providers, Google sign-in, captcha, TURN, Redis and the database."

    def add_arguments(self, p):
        p.add_argument("--send-sms", metavar="E164", help="send a real test message to this number")
        p.add_argument("--send-email", metavar="ADDRESS", help="send a real test email to this address")
        p.add_argument("--no-live", action="store_true", help="only look at settings, make no network calls")

    def row(self, state, name, note=""):
        color = {"OK": self.style.SUCCESS, "SKIP": self.style.WARNING, "FAIL": self.style.ERROR}[state]
        self.stdout.write(f"{color(f'{state:<5}')} {name:<22} {note}")
        self.failed += state == "FAIL"

    def handle(self, *a, **o):
        self.failed = 0
        live = not o["no_live"]
        self.check_db()
        self.check_cache()
        self.check_sms(o["send_sms"], live)
        self.check_email(o["send_email"])
        self.check_ai(live)
        self.check_simple()
        self.stdout.write("")
        self.stdout.write(self.style.ERROR(f"{self.failed} check(s) failed.") if self.failed else self.style.SUCCESS("Nothing failed. SKIP means not configured (optional)."))
        if self.failed:
            raise SystemExit(1)

    def check_db(self):
        from django.db import connection
        try:
            with connection.cursor() as c:
                c.execute("select 1")
            self.row("OK", "database", connection.vendor)
        except Exception as e:
            self.row("FAIL", "database", str(e)[:80])

    def check_cache(self):
        try:
            from django.core.cache import cache
            cache.set("check_apis", "1", 5)
            assert cache.get("check_apis") == "1"
            self.row("OK", "cache/channels", "Redis" if settings.REDIS_URL else "in-memory (single process only)")
        except Exception as e:
            self.row("FAIL", "cache/channels", str(e)[:80])

    def check_sms(self, to, live):
        from accounts import sms
        b = settings.SMS_BACKEND
        if not sms.configured():
            self.row("FAIL" if settings.PHONE_VERIFICATION_REQUIRED else "SKIP", f"sms ({b})", "not configured; set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_FROM (see API_SETUP.md)")
            return
        if b == "textbee" and live:
            try:
                req = urllib.request.Request(settings.TEXTBEE_BASE_URL.rstrip("/") + "/auth/who-am-i", headers={"x-api-key": settings.TEXTBEE_API_KEY})
                with urllib.request.urlopen(req, timeout=10) as r:
                    r.read()
                self.row("OK", "sms (textbee) key", "API key accepted")
            except urllib.error.HTTPError as e:
                self.row("FAIL" if e.code in (401, 403) else "OK", "sms (textbee) key", "API key rejected (401/403)" if e.code in (401, 403) else f"reachable (HTTP {e.code})")
            except Exception as e:
                self.row("FAIL", "sms (textbee) key", f"cannot reach TextBee: {e}"[:90])
        else:
            self.row("OK", f"sms ({b})", "configured")
        if to:
            try:
                sms.send_sms(to, "MYYCHAT test message: SMS is working.")
                self.row("OK", "sms test send", f"handed to {b} for {to}")
            except Exception as e:
                self.row("FAIL", "sms test send", f"{type(e).__name__}: see server log")

    def check_email(self, to):
        smtp = settings.EMAIL_BACKEND.endswith("smtp.EmailBackend")
        if not smtp:
            self.row("SKIP", "email", "console backend (codes are printed in the log); set EMAIL_HOST for real email")
        elif not to:
            self.row("OK", "email (smtp)", f"{settings.EMAIL_HOST}:{settings.EMAIL_PORT} configured (add --send-email to test)")
        if to:
            try:
                send_mail("MYYCHAT test email", "Email is working.", None, [to])
                self.row("OK", "email test send", to)
            except Exception as e:
                self.row("FAIL", "email test send", str(e)[:80])

    def check_ai(self, live):
        from assistant import providers
        any_ = False
        for pid, prov in providers.PROVIDERS.items():
            if not prov.available:
                self.row("SKIP", f"ai: {pid}", "no key")
                continue
            any_ = True
            if not live:
                self.row("OK", f"ai: {pid}", f"configured, model {prov.model}")
                continue
            try:
                out = providers.complete(pid, "Reply with the single word: ok", [{"role": "user", "content": "ping"}], max_tokens=16)
                self.row("OK", f"ai: {pid}", f"{prov.model} replied ({len(out)} chars)")
            except Exception as e:
                self.row("FAIL", f"ai: {pid}", str(e)[:80])
        if not any_:
            self.row("SKIP", "ai assistant", "no provider key set (assistant button stays disabled)")

    def check_simple(self):
        self.row("OK" if settings.GOOGLE_CLIENT_ID else "SKIP", "google sign-in", "client id set" if settings.GOOGLE_CLIENT_ID else "GOOGLE_CLIENT_ID empty (button hidden)")
        self.row("OK", "captcha", settings.CAPTCHA_PROVIDER + (" (needs CAPTCHA_SECRET)" if settings.CAPTCHA_PROVIDER != "builtin" and not settings.CAPTCHA_SECRET else ""))
        if settings.CAPTCHA_PROVIDER != "builtin" and not settings.CAPTCHA_SECRET:
            self.failed += 1
        self.row("OK" if settings.TURN_URL else "SKIP", "turn (calls)", settings.TURN_URL or "none; calls may fail behind strict NATs")
        self.row("OK" if not settings.DEBUG else "SKIP", "production mode", "DEBUG off" if not settings.DEBUG else "DEBUG is on (fine locally)")
