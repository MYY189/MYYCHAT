"""Captcha: hand-built SVG (stdlib only) plus Turnstile / reCAPTCHA server verification."""
import logging
import random
import secrets
import uuid

import requests
from django.conf import settings
from django.core.cache import cache

logger = logging.getLogger(__name__)

ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # no 0/O/1/I
LENGTH = 5
WIDTH, HEIGHT = 180, 60
_rng = random.SystemRandom()


def _cache_key(captcha_id):
    return f"captcha:{captcha_id}"


def render_svg(text: str) -> str:
    r = _rng
    parts = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{WIDTH}" height="{HEIGHT}" '
        f'viewBox="0 0 {WIDTH} {HEIGHT}" role="img" aria-label="captcha">',
        f'<rect width="{WIDTH}" height="{HEIGHT}" fill="#f1f3f7"/>',
    ]
    palette = ["#1f2937", "#0f766e", "#7c2d12", "#1d4ed8", "#6d28d9", "#be123c"]
    # background noise: lines and wavy curves
    for _ in range(7):
        x1, y1, x2, y2 = r.randint(0, WIDTH), r.randint(0, HEIGHT), r.randint(0, WIDTH), r.randint(0, HEIGHT)
        parts.append(
            f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="{r.choice(palette)}" '
            f'stroke-width="{r.uniform(0.8, 1.8):.1f}" opacity="0.55"/>'
        )
    for _ in range(2):
        y = r.randint(10, HEIGHT - 10)
        c1, c2 = r.randint(0, HEIGHT), r.randint(0, HEIGHT)
        parts.append(
            f'<path d="M0 {y} C {WIDTH / 3:.0f} {c1}, {2 * WIDTH / 3:.0f} {c2}, {WIDTH} {r.randint(5, HEIGHT - 5)}" '
            f'fill="none" stroke="{r.choice(palette)}" stroke-width="1.5" opacity="0.5"/>'
        )
    for _ in range(40):
        parts.append(
            f'<circle cx="{r.randint(0, WIDTH)}" cy="{r.randint(0, HEIGHT)}" r="{r.uniform(0.6, 1.4):.1f}" '
            f'fill="{r.choice(palette)}" opacity="0.5"/>'
        )
    # characters: random rotation / offset / size
    step = (WIDTH - 30) / len(text)
    for i, ch in enumerate(text):
        x = 18 + i * step + r.uniform(-4, 4)
        y = HEIGHT / 2 + 11 + r.uniform(-7, 7)
        rot = r.uniform(-28, 28)
        size = r.randint(28, 36)
        parts.append(
            f'<text x="{x:.1f}" y="{y:.1f}" font-family="Verdana,Arial,sans-serif" font-weight="bold" '
            f'font-size="{size}" fill="{r.choice(palette)}" transform="rotate({rot:.1f} {x:.1f} {y:.1f})">{ch}</text>'
        )
    # strike-through lines over the text
    for _ in range(3):
        x1, x2 = r.randint(0, 40), r.randint(WIDTH - 40, WIDTH)
        parts.append(
            f'<line x1="{x1}" y1="{r.randint(10, HEIGHT - 10)}" x2="{x2}" y2="{r.randint(10, HEIGHT - 10)}" '
            f'stroke="{r.choice(palette)}" stroke-width="1.2" opacity="0.7"/>'
        )
    parts.append("</svg>")
    return "".join(parts)


def create_builtin_captcha():
    answer = "".join(secrets.choice(ALPHABET) for _ in range(LENGTH))
    captcha_id = str(uuid.uuid4())
    cache.set(_cache_key(captcha_id), answer.lower(), settings.CAPTCHA_TTL_SECONDS)
    return {"captcha_id": captcha_id, "svg": render_svg(answer)}


def _verify_builtin(data) -> bool:
    cid = data.get("captcha_id")
    answer = data.get("captcha_answer")
    if not isinstance(cid, str) or not isinstance(answer, str) or not cid or not answer:
        return False
    key = _cache_key(cid)
    expected = cache.get(key)
    cache.delete(key)  # single use, even on failure
    if not expected:
        return False
    import hmac

    return hmac.compare_digest(expected.encode(), answer.strip().lower().encode())


def _verify_remote(url, token, ip) -> bool:
    if not token or not isinstance(token, str) or not settings.CAPTCHA_SECRET:
        return False
    try:
        resp = requests.post(
            url, data={"secret": settings.CAPTCHA_SECRET, "response": token, "remoteip": ip or ""}, timeout=8
        )
        return bool(resp.json().get("success"))
    except Exception:  # network / JSON errors => fail closed
        logger.exception("Captcha verification request failed")
        return False


def verify_captcha(data, ip=None) -> bool:
    provider = settings.CAPTCHA_PROVIDER
    if provider == "turnstile":
        return _verify_remote("https://challenges.cloudflare.com/turnstile/v0/siteverify", data.get("captcha_token"), ip)
    if provider == "recaptcha":
        return _verify_remote("https://www.google.com/recaptcha/api/siteverify", data.get("captcha_token"), ip)
    return _verify_builtin(data)
