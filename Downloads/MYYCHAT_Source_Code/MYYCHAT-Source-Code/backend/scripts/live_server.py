# Test-only helper. See scripts/README.md
# Test-only launcher: runs the REAL app but records builtin captcha answers so the e2e script can solve them.
import os, sys, json
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
import django; django.setup()
from django.conf import settings as _s
_s.OTP_EMAIL_LIMIT = (50, 900)  # e2e signs the same account in on several 'devices' in a row
_s.REST_FRAMEWORK = {**_s.REST_FRAMEWORK, 'DEFAULT_THROTTLE_RATES': {**_s.REST_FRAMEWORK['DEFAULT_THROTTLE_RATES'], 'auth': '1000/min', 'otp_verify': '1000/min'}}  # e2e logs many people in from one IP
import meetings.services as _ms
_ms.MAX_STAGE = 3  # small stage so the browser test needs only a few windows
_s.PHONE_VERIFICATION_REQUIRED = os.environ.get('E2E_PHONE_REQUIRED') == '1'  # old e2e scripts skip the phone step
_s.SMS_BACKEND = 'console'
import accounts.captcha as c
class Spy:
    def __init__(self, inner): self._i = inner
    def set(self, key, value, *a, **k):
        if "captcha" in str(key):
            open("/tmp/chatsphere-live/captcha.log", "a").write(json.dumps({"key": str(key), "answer": value}) + "\n")
        return self._i.set(key, value, *a, **k)
    def __getattr__(self, n): return getattr(self._i, n)
c.cache = Spy(c.cache)
from daphne.cli import CommandLineInterface
CommandLineInterface().run(["-b", "127.0.0.1", "-p", "8000", "config.asgi:application"])
