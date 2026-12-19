import hashlib
import hmac
import re

from django.conf import settings

PHONE_RE = re.compile(r"^\+[1-9]\d{7,14}$")


def _hmac(key: str, msg: str) -> str:
    return hmac.new(key.encode(), msg.encode(), hashlib.sha256).hexdigest()


def lookup_hash(kind: str, value: str) -> str:
    """HMAC-SHA256 hex used for exact-match lookup of phone/email (never LIKE)."""
    return _hmac(settings.SEARCH_HASH_KEY, f"{kind}:{value}")


def normalize_email(value) -> str:
    return (value or "").strip().lower() if isinstance(value, str) else ""


def normalize_phone(value):
    """Return E.164 string or None when invalid."""
    if not isinstance(value, str):
        return None
    cleaned = re.sub(r"[\s\-().]", "", value)
    return cleaned if PHONE_RE.match(cleaned) else None


def otp_hash(email: str, code: str) -> str:
    return _hmac(settings.SECRET_KEY, f"otp:{email}:{code}")


def token_hash(raw: str) -> str:
    return hashlib.sha256(raw.encode()).hexdigest()


def safe_equal(a: str, b: str) -> bool:
    return hmac.compare_digest(a.encode(), b.encode())
