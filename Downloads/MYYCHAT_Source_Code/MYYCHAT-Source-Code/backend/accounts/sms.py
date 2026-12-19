"""Sends a text message. Backends: "textbee" (your own Android phone as the gateway), "twilio", and "console" (development, prints to the log)."""
import base64
import json
import logging
import urllib.error
import urllib.parse
import urllib.request

from django.conf import settings

logger = logging.getLogger(__name__)


class SmsNotConfigured(Exception):
    pass


class SmsFailed(Exception):
    pass


def configured() -> bool:
    if settings.SMS_BACKEND == "console":
        return True
    if settings.SMS_BACKEND == "textbee":
        return bool(settings.TEXTBEE_API_KEY)
    if settings.SMS_BACKEND == "textbelt":
        return True  # the free key "textbelt" needs no signup
    return bool(settings.TWILIO_ACCOUNT_SID and settings.TWILIO_AUTH_TOKEN and (settings.TWILIO_FROM or settings.TWILIO_MESSAGING_SERVICE_SID))


def send_sms(to: str, body: str) -> None:
    if not configured():
        raise SmsNotConfigured()
    if settings.SMS_BACKEND == "console":
        logger.warning("DEV SMS to %s: %s", to, body)
        return
    if settings.SMS_BACKEND == "textbee":
        _send_textbee(to, body)
        return
    if settings.SMS_BACKEND == "textbelt":
        _send_textbelt(to, body)
        return
    data = {"To": to, "Body": body}
    if settings.TWILIO_MESSAGING_SERVICE_SID:
        data["MessagingServiceSid"] = settings.TWILIO_MESSAGING_SERVICE_SID
    else:
        data["From"] = settings.TWILIO_FROM
    url = f"https://api.twilio.com/2010-04-01/Accounts/{settings.TWILIO_ACCOUNT_SID}/Messages.json"
    req = urllib.request.Request(url, data=urllib.parse.urlencode(data).encode(), method="POST")
    token = base64.b64encode(f"{settings.TWILIO_ACCOUNT_SID}:{settings.TWILIO_AUTH_TOKEN}".encode()).decode()
    req.add_header("Authorization", f"Basic {token}")
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:  # Twilio explains the problem in the body; log it for the owner, never show it to the user
        logger.error("Twilio SMS failed (HTTP %s): %s", e.code, e.read()[:300])
        raise SmsFailed() from e
    except Exception as e:
        logger.exception("SMS send failed")
        raise SmsFailed() from e


def _send_textbee(to: str, body: str) -> None:
    """TextBee (textbee.dev): POST {base}/gateway/send-sms with x-api-key. The text leaves through your own Android phone.
    deviceId is optional; without it TextBee uses your default (or most recently active) device."""
    payload = {"recipients": [to], "message": body}
    if settings.TEXTBEE_DEVICE_ID:
        payload["deviceId"] = settings.TEXTBEE_DEVICE_ID
    req = urllib.request.Request(
        settings.TEXTBEE_BASE_URL.rstrip("/") + "/gateway/send-sms",
        data=json.dumps(payload).encode(),
        method="POST",
        headers={"x-api-key": settings.TEXTBEE_API_KEY, "Content-Type": "application/json", "Accept": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            if not 200 <= r.status < 300:
                raise SmsFailed()
            r.read()
    except SmsFailed:
        raise
    except Exception as e:  # never put the provider's error text in front of the user
        logger.exception("TextBee SMS send failed")
        raise SmsFailed() from e


def _send_textbelt(to: str, body: str) -> None:
    """Textbelt (textbelt.com): POST /text with phone, message, key. The key "textbelt" is free (about 1 text per day per IP);
    a paid key from textbelt.com lifts that. Replies {"success": true} or {"success": false, "error": "..."}."""
    data = urllib.parse.urlencode({"phone": to, "message": body, "key": settings.TEXTBELT_KEY}).encode()
    req = urllib.request.Request("https://textbelt.com/text", data=data, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            res = json.loads(r.read() or b"{}")
    except Exception as e:
        logger.exception("Textbelt SMS send failed")
        raise SmsFailed() from e
    if not res.get("success"):
        logger.error("Textbelt refused the message: %s", str(res)[:300])
        raise SmsFailed()
