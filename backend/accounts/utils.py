import re
import time

from django.conf import settings
from django.core.cache import cache
from datetime import timezone as dt_timezone

from django.utils import timezone


def iso(dt):
    if dt is None:
        return None
    return dt.astimezone(dt_timezone.utc).isoformat().replace("+00:00", "Z")


def client_ip(request) -> str:
    meta = request.META
    if getattr(settings, "TRUST_X_FORWARDED_FOR", False):
        xff = meta.get("HTTP_X_FORWARDED_FOR")
        if xff:
            return xff.split(",")[0].strip()
    return meta.get("REMOTE_ADDR") or "0.0.0.0"


def device_label(ua: str) -> str:
    ua = ua or ""
    if "Edg/" in ua:
        browser = "Edge"
    elif "OPR/" in ua or "Opera" in ua:
        browser = "Opera"
    elif "Firefox/" in ua:
        browser = "Firefox"
    elif "Chrome/" in ua or "CriOS" in ua:
        browser = "Chrome"
    elif "Safari/" in ua:
        browser = "Safari"
    else:
        browser = "Browser"
    if "Android" in ua:
        os_name = "Android"
    elif re.search(r"iPhone|iPad|iOS", ua):
        os_name = "iOS"
    elif "Windows" in ua:
        os_name = "Windows"
    elif "Mac OS X" in ua or "Macintosh" in ua:
        os_name = "macOS"
    elif "Linux" in ua or "X11" in ua:
        os_name = "Linux"
    else:
        os_name = "Unknown OS"
    return f"{browser} on {os_name}"[:120]


# ---- cache-backed counters (presence, waiting-room connections) ------------
def counter_incr(key, ttl=86400):
    cache.add(key, 0, ttl)
    try:
        return cache.incr(key)
    except ValueError:
        cache.set(key, 1, ttl)
        return 1


def counter_decr(key):
    try:
        val = cache.decr(key)
    except ValueError:
        return 0
    if val <= 0:
        cache.delete(key)
        return 0
    return val


def counter_get(key):
    return cache.get(key, 0) or 0


# ---- sliding window rate limit --------------------------------------------
def sliding_retry_after(key, limit, window):
    """Seconds until another hit is allowed, or 0 if under the limit."""
    now = time.time()
    hits = [t for t in cache.get(key, []) if now - t < window]
    if len(hits) >= limit:
        return max(1, int(hits[0] + window - now) + 1)
    return 0


def sliding_record(key, window):
    now = time.time()
    hits = [t for t in cache.get(key, []) if now - t < window]
    hits.append(now)
    cache.set(key, hits, window)


# ---- WebRTC ICE servers ------------------------------------------------------
def ice_servers():
    servers = []
    stun = [u for u in getattr(settings, "STUN_URLS", []) if u]
    if stun:
        servers.append({"urls": stun})
    if settings.TURN_URL:
        entry = {"urls": settings.TURN_URL}
        if settings.TURN_USERNAME:
            entry["username"] = settings.TURN_USERNAME
        if settings.TURN_CREDENTIAL:
            entry["credential"] = settings.TURN_CREDENTIAL
        servers.append(entry)
    return servers
