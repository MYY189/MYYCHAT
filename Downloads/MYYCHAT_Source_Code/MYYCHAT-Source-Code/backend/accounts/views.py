import json
import logging
import secrets
import uuid
from datetime import timedelta

from django.conf import settings
from django.core.mail import send_mail
from django.template.loader import render_to_string
from django.core.validators import validate_email
from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.files.base import ContentFile
from django.db import IntegrityError, transaction
from django.db.models import F
from django.http import HttpResponse
from django.utils import timezone
from rest_framework import status
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from . import captcha
from .authentication import make_access_token
from . import sms
from .models import Block, Contact, LinkRequest, OTPRequest, PhoneOTP, RefreshSession, Report, User
from .security import lookup_hash, normalize_email, normalize_phone, otp_hash, safe_equal, token_hash
from .serializers import ApiError, contact_ids, is_blocked_between, me_payload, user_public
from .utils import client_ip, device_label, iso, sliding_record, sliding_retry_after

logger = logging.getLogger(__name__)


class PublicView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "auth"


# ---------------------------------------------------------------- sessions
def _set_refresh_cookie(response, raw):
    response.set_cookie(
        settings.REFRESH_COOKIE_NAME,
        raw,
        max_age=int(settings.REFRESH_TOKEN_LIFETIME.total_seconds()),
        httponly=True,
        samesite="Lax",
        secure=not settings.DEBUG,
        path=settings.REFRESH_COOKIE_PATH,
    )


def _clear_refresh_cookie(response):
    response.delete_cookie(settings.REFRESH_COOKIE_NAME, path=settings.REFRESH_COOKIE_PATH, samesite="Lax")


def _new_refresh_token():
    return secrets.token_urlsafe(48)


def _enforce_device_limit(user):
    """Keep at most MAX_DEVICES signed-in devices: the least recently used ones are signed out to make room."""
    limit = max(1, int(settings.MAX_DEVICES))
    live = list(
        RefreshSession.objects.filter(user=user, revoked_at__isnull=True, expires_at__gt=timezone.now()).order_by(
            "-last_used_at"
        )
    )
    drop = live[limit - 1 :]  # the new session takes one slot
    if drop:
        RefreshSession.objects.filter(pk__in=[d.pk for d in drop]).update(revoked_at=timezone.now())
    return [d.device for d in drop]


def start_session(request, user, extra=None, status_code=200):
    signed_out = _enforce_device_limit(user)
    raw = _new_refresh_token()
    RefreshSession.objects.create(
        user=user,
        token_hash=token_hash(raw),
        device=device_label(request.META.get("HTTP_USER_AGENT", "")),
        ip=client_ip(request) if _valid_ip(client_ip(request)) else None,
        expires_at=timezone.now() + settings.REFRESH_TOKEN_LIFETIME,
    )
    data = {"access": make_access_token(user), "user": me_payload(user), "max_devices": settings.MAX_DEVICES}
    if signed_out:
        data["signed_out_devices"] = signed_out
    data.update(extra or {})
    resp = Response(data, status=status_code)
    _set_refresh_cookie(resp, raw)
    return resp


def _valid_ip(value):
    import ipaddress

    try:
        ipaddress.ip_address(value)
        return True
    except ValueError:
        return False


# -------------------------------------------------------------------- config
class AuthConfigView(PublicView):
    def get(self, request):
        provider = settings.CAPTCHA_PROVIDER
        return Response(
            {
                "google_client_id": settings.GOOGLE_CLIENT_ID,
                "max_devices": settings.MAX_DEVICES,
                "captcha": {"provider": provider, "site_key": settings.CAPTCHA_SITE_KEY if provider != "builtin" else ""},
            }
        )


class CaptchaView(PublicView):
    def get(self, request):
        if settings.CAPTCHA_PROVIDER != "builtin":
            raise ApiError("Builtin captcha is disabled", 404)
        resp = Response(captcha.create_builtin_captcha())
        resp["Cache-Control"] = "no-store"
        return resp


# ----------------------------------------------------------------------- OTP
class OTPRequestView(PublicView):
    def post(self, request):
        data = request.data if isinstance(request.data, dict) else {}
        ip = client_ip(request)
        # 1. captcha FIRST: failure => nothing generated or sent
        if not captcha.verify_captcha(data, ip):
            raise ApiError("Captcha failed", 400)
        email = normalize_email(data.get("email"))
        try:
            validate_email(email)
        except DjangoValidationError:
            raise ApiError("Enter a valid email address.", 400)
        # 2. rate limits (3 / email / 15 min, 10 / IP / 15 min)
        e_limit, e_window = settings.OTP_EMAIL_LIMIT
        i_limit, i_window = settings.OTP_IP_LIMIT
        email_key = "otp_rl_email:" + lookup_hash("email", email)
        ip_key = f"otp_rl_ip:{ip}"
        retry = max(sliding_retry_after(email_key, e_limit, e_window), sliding_retry_after(ip_key, i_limit, i_window))
        if retry:
            raise ApiError("Too many requests. Try again later.", 429, retry_after=retry)
        sliding_record(email_key, e_window)
        sliding_record(ip_key, i_window)
        # 3. create + send
        code = f"{secrets.randbelow(10 ** 6):06d}"
        now = timezone.now()
        with transaction.atomic():
            OTPRequest.objects.filter(email=email, used=False).update(used=True)
            OTPRequest.objects.create(
                email=email,
                code_hash=otp_hash(email, code),
                expires_at=now + timedelta(seconds=settings.OTP_TTL_SECONDS),
                ip=ip if _valid_ip(ip) else None,
            )
        if settings.DEBUG:
            logger.warning("DEV OTP for %s: %s", email, code)
        try:
            minutes = settings.OTP_TTL_SECONDS // 60
            send_mail(
                f"{code} is your MYYCHAT verification code",
                f"Your MYYCHAT verification code is {code}.\n\n"
                f"It expires in {minutes} minutes.\n\n"
                "Never share this code. MYYCHAT will never ask for it by phone, chat or email.\n"
                "If you did not request it, you can safely ignore this email.\n\n"
                "MYYCHAT - private chats, calls and meetings",
                settings.DEFAULT_FROM_EMAIL,
                [email],
                fail_silently=False,
                html_message=render_to_string("accounts/otp_email.html", {"code": code, "minutes": minutes, "purpose": "sign in to MYYCHAT", "when": timezone.now().strftime("%d %b %Y, %H:%M UTC"), "ip": ip if _valid_ip(ip) else ""}),
            )
        except Exception:
            logger.exception("Failed to send OTP email")  # never reveal delivery state to the caller
        return Response({"detail": "If the email is valid, a code has been sent."})


class OTPVerifyView(PublicView):
    throttle_scope = "otp_verify"

    def post(self, request):
        data = request.data if isinstance(request.data, dict) else {}
        email = normalize_email(data.get("email"))
        code = data.get("otp")
        code = str(code).strip() if isinstance(code, (str, int)) else ""
        if not email or not code:
            raise ApiError("Email and code are required.", 400)
        invalid = ApiError("Invalid or expired code.", 400)
        too_many = ApiError("Too many attempts. Request a new code.", 400)
        with transaction.atomic():
            otp = OTPRequest.objects.select_for_update().filter(email=email).order_by("-created_at", "-id").first()
            if otp is None:
                raise invalid
            if otp.attempts >= settings.OTP_MAX_ATTEMPTS:
                raise too_many
            if otp.used or otp.expires_at <= timezone.now():
                raise invalid
            if not safe_equal(otp.code_hash, otp_hash(email, code)):
                OTPRequest.objects.filter(pk=otp.pk).update(attempts=F("attempts") + 1)
                if otp.attempts + 1 >= settings.OTP_MAX_ATTEMPTS:
                    OTPRequest.objects.filter(pk=otp.pk).update(used=True)
                    result = too_many
                else:
                    result = invalid
                otp_failed = result
            else:
                otp.used = True
                otp.save(update_fields=["used"])
                otp_failed = None
        if otp_failed:
            raise otp_failed
        user = User.objects.filter(email=email).first()
        is_new = user is None
        if is_new:
            user = User.objects.create_user(email)
        elif not user.is_active:
            raise ApiError("Account disabled.", 403)
        return start_session(request, user, {"is_new": is_new})


class GoogleLoginView(PublicView):
    def post(self, request):
        if not settings.GOOGLE_CLIENT_ID:
            raise ApiError("Google login not configured", 503)
        data = request.data if isinstance(request.data, dict) else {}
        credential = data.get("credential")
        if not isinstance(credential, str) or not credential:
            raise ApiError("credential is required", 400)
        from google.auth.transport import requests as g_requests
        from google.oauth2 import id_token

        try:
            info = id_token.verify_oauth2_token(credential, g_requests.Request(), settings.GOOGLE_CLIENT_ID)
        except Exception:
            raise ApiError("Invalid Google credential", 401)
        email = normalize_email(info.get("email"))
        if not email or not info.get("email_verified"):
            raise ApiError("Google email is not verified", 401)
        sub = str(info.get("sub") or "")
        if not sub:
            raise ApiError("Invalid Google credential", 401)
        user = User.objects.filter(google_id=sub).first() or User.objects.filter(email=email).first()
        is_new = user is None
        if is_new:
            user = User.objects.create_user(email, name=(info.get("name") or "")[:100], google_id=sub)
            user.avatar_link = (info.get("picture") or "")[:500]
            user.save(update_fields=["avatar_link"])
        else:
            if not user.is_active:
                raise ApiError("Account disabled.", 403)
            changed = []
            if not user.google_id:
                user.google_id = sub
                changed.append("google_id")
            if not user.avatar and not user.avatar_link and info.get("picture"):
                user.avatar_link = info["picture"][:500]
                changed.append("avatar_link")
            if changed:
                user.save(update_fields=changed)
        return start_session(request, user, {"is_new": is_new})


class RefreshView(PublicView):
    def post(self, request):
        raw = request.COOKIES.get(settings.REFRESH_COOKIE_NAME)
        fail = ApiError("Invalid refresh token", 401)
        if not raw:
            raise fail
        h = token_hash(raw)
        now = timezone.now()
        with transaction.atomic():
            session = RefreshSession.objects.select_for_update().select_related("user").filter(token_hash=h).first()
            if session is None:
                # replay of an already-rotated token: revoke the session unless it is a near-simultaneous tab race
                old = RefreshSession.objects.filter(prev_token_hash=h, revoked_at__isnull=True).first()
                if old and now - old.last_used_at > timedelta(seconds=30):
                    old.revoked_at = now
                    old.save(update_fields=["revoked_at"])
                raise fail
            if not session.active or not session.user.is_active:
                raise fail
            new_raw = _new_refresh_token()
            session.prev_token_hash = h
            session.token_hash = token_hash(new_raw)
            session.last_used_at = now
            session.expires_at = now + settings.REFRESH_TOKEN_LIFETIME
            session.save(update_fields=["prev_token_hash", "token_hash", "last_used_at", "expires_at"])
        resp = Response({"access": make_access_token(session.user), "user": me_payload(session.user)})
        _set_refresh_cookie(resp, new_raw)
        return resp


class LogoutView(PublicView):
    def post(self, request):
        raw = request.COOKIES.get(settings.REFRESH_COOKIE_NAME)
        if raw:
            RefreshSession.objects.filter(token_hash=token_hash(raw), revoked_at__isnull=True).update(
                revoked_at=timezone.now()
            )
        resp = Response(status=204)
        _clear_refresh_cookie(resp)
        return resp


class LogoutAllView(APIView):
    def post(self, request):
        RefreshSession.objects.filter(user=request.user, revoked_at__isnull=True).update(revoked_at=timezone.now())
        resp = Response(status=204)
        _clear_refresh_cookie(resp)
        return resp


class SessionsView(APIView):
    def get(self, request):
        raw = request.COOKIES.get(settings.REFRESH_COOKIE_NAME)
        current = token_hash(raw) if raw else None
        qs = RefreshSession.objects.filter(user=request.user, revoked_at__isnull=True, expires_at__gt=timezone.now())
        resp = Response(
            [
                {
                    "id": s.id,
                    "device": s.device,
                    "ip": s.ip,
                    "created_at": iso(s.created_at),
                    "last_used_at": iso(s.last_used_at),
                    "current": bool(current and s.token_hash == current),
                }
                for s in qs.order_by("-last_used_at")
            ]
        )
        resp["X-Max-Devices"] = str(settings.MAX_DEVICES)
        return resp


class SessionDetailView(APIView):
    def delete(self, request, pk):
        n = RefreshSession.objects.filter(pk=pk, user=request.user, revoked_at__isnull=True).update(
            revoked_at=timezone.now()
        )
        if not n:
            raise ApiError("Not found.", 404)
        return Response(status=204)


# --------------------------------------------------------- QR device linking
LINK_TTL = 120  # seconds a link request stays valid


def _b64_len(value, n):
    import base64
    import binascii

    if not isinstance(value, str) or not value or len(value) > 200:
        return False
    try:
        return len(base64.b64decode(value, validate=True)) == n
    except (binascii.Error, ValueError):
        return False


def _live_link(code):
    """The pending LinkRequest for `code`, or None when it is unknown or expired (expired rows are removed)."""
    if not isinstance(code, str) or not (4 <= len(code) <= 24):
        return None
    lr = LinkRequest.objects.filter(code=code).first()
    if lr is None:
        return None
    if lr.expires_at <= timezone.now():
        lr.delete()
        return None
    return lr


class LinkStartView(PublicView):
    """New device: register an ephemeral public key and get a code to show as a QR code."""

    throttle_scope = "link_start"

    def post(self, request):
        data = request.data if isinstance(request.data, dict) else {}
        pub = data.get("public_key")
        if not _b64_len(pub, 32):
            raise ApiError("public_key must be a base64-encoded 32-byte key", 400)
        label = data.get("device_label")
        label = "".join(ch for ch in label if ch.isprintable()).strip()[:80] if isinstance(label, str) else ""
        ip = client_ip(request)
        limit, window = settings.LINK_START_LIMIT
        key = f"link:start:{ip}"
        wait = sliding_retry_after(key, limit, window)
        if wait:
            raise ApiError("Too many link codes requested. Try again later.", 429, retry_after=wait)
        sliding_record(key, window)
        LinkRequest.objects.filter(expires_at__lte=timezone.now()).delete()
        secret = secrets.token_urlsafe(32)
        lr = LinkRequest.objects.create(
            code=secrets.token_urlsafe(9),
            secret_hash=token_hash(secret),
            public_key=pub,
            device_label=label or device_label(request.META.get("HTTP_USER_AGENT", "")),
            ip=ip if _valid_ip(ip) else None,
            expires_at=timezone.now() + timedelta(seconds=LINK_TTL),
        )
        return Response({"code": lr.code, "poll_secret": secret, "expires_in": LINK_TTL}, status=201)


class LinkPollView(PublicView):
    """New device: ask whether the code was approved. The approved answer (tokens + sealed key) is given exactly once."""

    throttle_scope = "link_poll"

    def get(self, request, code):
        secret = request.query_params.get("secret", "")
        gone = ApiError("This code has expired. Start again.", 404)
        with transaction.atomic():
            lr = LinkRequest.objects.select_for_update().filter(code=code).first()
            if lr is None or not isinstance(secret, str) or not safe_equal(lr.secret_hash, token_hash(secret)):
                raise gone
            if lr.expires_at <= timezone.now():
                lr.delete()
                raise gone
            if lr.approved_at is None or lr.user_id is None:
                return Response({"status": "pending", "expires_in": max(0, int((lr.expires_at - timezone.now()).total_seconds()))})
            user, payload = lr.user, {"eph_public": lr.eph_public, "nonce": lr.nonce, "box": lr.box, "status": "approved"}
            lr.delete()  # single use
            if not user.is_active:
                raise ApiError("Account disabled.", 403)
            resp = start_session(request, user, payload)
        resp["Cache-Control"] = "no-store"
        return resp


class LinkPreviewView(APIView):
    """Signed-in device: what is the new device that showed this code? (shown for confirmation)"""

    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "link_approve"

    def get(self, request, code):
        lr = _live_link(code)
        if lr is None or lr.approved_at is not None:
            raise ApiError("This code is not valid or has expired.", 404)
        return Response(
            {
                "device_label": lr.device_label,
                "public_key": lr.public_key,
                "ip": lr.ip,
                "expires_in": max(0, int((lr.expires_at - timezone.now()).total_seconds())),
            }
        )


class LinkApproveView(APIView):
    """Signed-in device: hand the identity key to the new device, sealed with nacl.box. The server cannot open it."""

    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "link_approve"

    def post(self, request, code):
        data = request.data if isinstance(request.data, dict) else {}
        if not (_b64_len(data.get("eph_public"), 32) and _b64_len(data.get("nonce"), 24) and _b64_len(data.get("box"), 48)):
            raise ApiError("eph_public, nonce and box are required (base64, correct sizes).", 400)
        with transaction.atomic():
            lr = LinkRequest.objects.select_for_update().filter(code=code).first()
            if lr is not None and lr.expires_at <= timezone.now():
                lr.delete()
                lr = None
            if lr is None:
                raise ApiError("This code is not valid or has expired.", 404)
            if lr.approved_at is not None:
                raise ApiError("This code was already used.", 409)
            lr.user = request.user
            lr.approved_at = timezone.now()
            lr.eph_public, lr.nonce, lr.box = data["eph_public"], data["nonce"], data["box"]
            lr.save(update_fields=["user", "approved_at", "eph_public", "nonce", "box"])
        return Response({"detail": "approved"})


# ------------------------------------------------------------------- profile
def _delete_user_files(user):
    from chat.models import Attachment

    for att in Attachment.objects.filter(uploader=user):
        att.file.delete(save=False)
    if user.avatar:
        user.avatar.delete(save=False)


def _clean_name(value):
    import unicodedata

    kept = "".join(" " if ch in "\t\n\r" else ch for ch in value if ch in "\t\n\r" or unicodedata.category(ch)[0] != "C")
    return " ".join(kept.split())


class MeView(APIView):
    def get(self, request):
        return Response(me_payload(request.user))

    def patch(self, request):
        user = request.user
        data = request.data if isinstance(request.data, dict) else {}
        fields = []
        errors = {}
        if "name_prompt_done" in data and data["name_prompt_done"] is not True:
            errors["name_prompt_done"] = ["Must be true."]
        if "name" in data:
            name = data["name"]
            clean = _clean_name(name) if isinstance(name, str) else ""
            # The sign-in step is stricter (1-60) than later edits in Settings (1-100).
            limit = 60 if "name_prompt_done" in data else 100
            if not clean or len(clean) > limit:
                errors["name"] = [f"Name must be 1-{limit} characters."]
            else:
                user.name = clean
                fields.append("name")
        if data.get("name_prompt_done") is True and "name_prompt_done" not in errors:
            user.name_prompt_done = True
            fields.append("name_prompt_done")
        if "about" in data:
            about = data["about"]
            if not isinstance(about, str) or len(about) > 500:
                errors["about"] = ["About must be at most 500 characters."]
            else:
                user.about = about.strip()
                fields.append("about")
        if "phone" in data and settings.PHONE_VERIFICATION_REQUIRED and data["phone"] != user.phone:
            errors["phone"] = ["Confirm a new number with the code we text you (Settings, Change number)."]
        elif "phone" in data:
            raw = data["phone"]
            if raw in (None, ""):
                user.phone = None
                fields.append("phone")
            else:
                phone = normalize_phone(raw)
                if phone is None:
                    errors["phone"] = ["Enter a valid phone number in E.164 format, e.g. +923001234567."]
                elif User.objects.filter(phone=phone).exclude(pk=user.pk).exists():
                    errors["phone"] = ["This phone number is already in use."]
                else:
                    user.phone = phone
                    fields.append("phone")
        if "phone_prompt_done" in data:
            if data["phone_prompt_done"] is not True:
                errors["phone_prompt_done"] = ["Must be true."]
            else:
                user.phone_prompt_done = True
                fields.append("phone_prompt_done")
        if "avatar_url" in data:
            link = data["avatar_url"]
            if link in (None, ""):
                if user.avatar:
                    user.avatar.delete(save=False)
                    fields.append("avatar")
                user.avatar_link = ""
                fields.append("avatar_link")
            elif isinstance(link, str) and len(link) <= 500 and link.startswith(("http://", "https://", "/")):
                user.avatar_link = link
                fields.append("avatar_link")
            else:
                errors["avatar_url"] = ["Invalid avatar URL."]
        if "privacy" in data:
            p = data["privacy"]
            if not isinstance(p, dict):
                errors["privacy"] = ["Must be an object."]
            else:
                cur = user.get_privacy()
                for k, v in p.items():
                    if k in ("find_by_phone", "find_by_email"):
                        if v not in ("everyone", "contacts", "nobody"):
                            errors.setdefault("privacy", []).append(f"{k} must be everyone, contacts or nobody.")
                        else:
                            cur[k] = v
                    elif k in ("show_last_seen", "read_receipts"):
                        if not isinstance(v, bool):
                            errors.setdefault("privacy", []).append(f"{k} must be a boolean.")
                        else:
                            cur[k] = v
                if "privacy" not in errors:
                    user.privacy = cur
                    fields.append("privacy")
        if errors:
            return Response(errors, status=400)
        if fields:
            try:
                with transaction.atomic():
                    user.save(update_fields=list(set(fields)))
            except IntegrityError:
                return Response({"phone": ["This phone number is already in use."]}, status=400)
        return Response(me_payload(user))

    def delete(self, request):
        user = request.user
        from spaces.services import on_user_delete

        on_user_delete(user)
        _delete_user_files(user)
        user.delete()
        resp = Response(status=204)
        _clear_refresh_cookie(resp)
        return resp


class AvatarView(APIView):
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "upload"

    def post(self, request):
        f = request.FILES.get("file")
        if f is None:
            raise ApiError("file is required", 400)
        if f.size > settings.MAX_AVATAR_BYTES:
            raise ApiError("Avatar must be 2MB or smaller", 400)
        ext = {"image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp"}.get(f.content_type)
        head = f.read(16)
        f.seek(0)
        sniff = None
        if head.startswith(b"\x89PNG"):
            sniff = "png"
        elif head.startswith(b"\xff\xd8"):
            sniff = "jpg"
        elif head.startswith(b"GIF8"):
            sniff = "gif"
        elif head[:4] == b"RIFF" and head[8:12] == b"WEBP":
            sniff = "webp"
        if not ext or not sniff:
            raise ApiError("File must be a PNG, JPEG, GIF or WebP image", 400)
        user = request.user
        if user.avatar:
            user.avatar.delete(save=False)
        user.avatar.save(f"{uuid.uuid4().hex}.{sniff}", ContentFile(f.read()), save=False)
        user.avatar_link = ""
        user.save(update_fields=["avatar", "avatar_link"])
        return Response(me_payload(user))


class ExportView(APIView):
    def get(self, request):
        from chat.models import ConversationMember, Message
        from chat.services import serialize_conversation, serialize_messages

        user = request.user
        contacts = contact_ids(user.id)
        members = ConversationMember.objects.filter(user=user).select_related("conversation")
        payload = {
            "exported_at": iso(timezone.now()),
            "profile": me_payload(user),
            "contacts": [
                {"user": user_public(c.contact, contacts=contacts), "created_at": iso(c.created_at)}
                for c in Contact.objects.filter(owner=user).select_related("contact")
            ],
            "blocked": [user_public(b.blocked, contacts=contacts) for b in Block.objects.filter(blocker=user).select_related("blocked")],
            "conversations": [serialize_conversation(m.conversation, user, contacts=contacts) for m in members],
            "sent_messages": serialize_messages(Message.objects.filter(sender=user).select_related("attachment").order_by("id"), user.id),
        }
        resp = HttpResponse(json.dumps(payload, indent=2), content_type="application/json")
        resp["Content-Disposition"] = 'attachment; filename="myy-export.json"'
        return resp


# ---------------------------------------------------------------------- keys
def _valid_b64_len(value, n):
    import base64
    import binascii

    if not isinstance(value, str):
        return False
    try:
        return len(base64.b64decode(value, validate=True)) == n
    except (binascii.Error, ValueError):
        return False


class MyKeysView(APIView):
    def get(self, request):
        u = request.user
        return Response({"public_key": u.public_key or None, "backup": u.key_backup or None})

    def put(self, request):
        data = request.data if isinstance(request.data, dict) else {}
        if not _valid_b64_len(data.get("public_key"), 32):
            raise ApiError("public_key must be a base64-encoded 32-byte key", 400)
        backup = data.get("backup")
        if backup is not None:
            if not isinstance(backup, dict):
                raise ApiError("backup must be an object or null", 400)
            for k in ("salt", "nonce", "ciphertext"):
                if not isinstance(backup.get(k), str) or not backup[k] or len(backup[k]) > 4096:
                    raise ApiError(f"backup.{k} is required", 400)
            it = backup.get("iterations")
            if not isinstance(it, int) or isinstance(it, bool) or it < 1000 or it > 10_000_000:
                raise ApiError("backup.iterations is invalid", 400)
            backup = {k: backup[k] for k in ("salt", "nonce", "ciphertext", "iterations")}
        u = request.user
        u.public_key = data["public_key"]
        u.key_backup = backup
        u.keys_updated_at = timezone.now()
        u.save(update_fields=["public_key", "key_backup", "keys_updated_at"])
        return Response({"public_key": u.public_key, "has_backup": backup is not None, "updated_at": iso(u.keys_updated_at)})


class UserKeyView(APIView):
    def get(self, request, user_id):
        u = User.objects.filter(pk=user_id, is_active=True).first()
        if u is None or not u.public_key:
            raise ApiError("No key for this user", 404)
        if is_blocked_between(request.user.id, u.id):
            raise ApiError("No key for this user", 404)
        return Response({"user_id": u.id, "public_key": u.public_key, "updated_at": iso(u.keys_updated_at)})


# -------------------------------------------------------------------- search
class UserSearchView(APIView):
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "search"

    def get(self, request):
        phone_q, email_q = request.query_params.get("phone"), request.query_params.get("email")
        if (phone_q is None) == (email_q is None):
            raise ApiError("Provide exactly one of phone or email.", 400)
        me = request.user
        if phone_q is not None:
            if phone_q.startswith(" "):  # an unencoded "+" in a query string arrives as a space
                phone_q = "+" + phone_q.lstrip()
            phone = normalize_phone(phone_q)
            if phone is None:
                raise ApiError("Enter a valid phone number in E.164 format, e.g. +923001234567.", 400)
            qs = User.objects.filter(phone_hash=lookup_hash("phone", phone))
            field = "find_by_phone"
        else:
            email = normalize_email(email_q)
            try:
                validate_email(email)
            except DjangoValidationError:
                raise ApiError("Enter a valid email address.", 400)
            qs = User.objects.filter(email_hash=lookup_hash("email", email))
            field = "find_by_email"
        results = []
        contacts = contact_ids(me.id)
        for target in qs.filter(is_active=True).exclude(pk=me.pk)[:1]:
            if Block.objects.filter(blocker=target, blocked=me).exists():
                continue
            level = target.get_privacy().get(field, "everyone")
            if level == "nobody":
                continue
            if level == "contacts" and not Contact.objects.filter(owner=target, contact=me).exists():
                continue
            results.append(user_public(target, contacts=contacts))
        return Response({"results": results})


# ------------------------------------------------------------------ contacts
def _contact_item(c, contacts):
    return {"user": user_public(c.contact, contacts=contacts), "created_at": iso(c.created_at)}


class ContactsView(APIView):
    def get(self, request):
        contacts = contact_ids(request.user.id)
        qs = Contact.objects.filter(owner=request.user).select_related("contact")
        return Response([_contact_item(c, contacts) for c in qs])

    def post(self, request):
        data = request.data if isinstance(request.data, dict) else {}
        uid = data.get("user_id")
        if not isinstance(uid, int) or isinstance(uid, bool):
            raise ApiError("user_id is required", 400)
        if uid == request.user.id:
            raise ApiError("You cannot add yourself.", 400)
        target = User.objects.filter(pk=uid, is_active=True).first()
        if target is None:
            raise ApiError("User not found.", 404)
        if is_blocked_between(request.user.id, uid):
            raise ApiError("You cannot add this user.", 400)
        c, _ = Contact.objects.get_or_create(owner=request.user, contact=target)
        return Response(_contact_item(c, contact_ids(request.user.id)), status=201)


class ContactDetailView(APIView):
    def delete(self, request, user_id):
        Contact.objects.filter(owner=request.user, contact_id=user_id).delete()
        return Response(status=204)


class BlockView(APIView):
    def post(self, request, user_id):
        if user_id == request.user.id:
            raise ApiError("You cannot block yourself.", 400)
        target = User.objects.filter(pk=user_id).first()
        if target is None:
            raise ApiError("User not found.", 404)
        Block.objects.get_or_create(blocker=request.user, blocked=target)
        Contact.objects.filter(owner=request.user, contact=target).delete()
        return Response(status=204)


class UnblockView(APIView):
    def post(self, request, user_id):
        Block.objects.filter(blocker=request.user, blocked_id=user_id).delete()
        return Response(status=204)


class BlockedListView(APIView):
    def get(self, request):
        contacts = contact_ids(request.user.id)
        qs = Block.objects.filter(blocker=request.user).select_related("blocked")
        return Response([user_public(b.blocked, contacts=contacts) for b in qs])


class ReportView(APIView):
    def post(self, request, user_id):
        data = request.data if isinstance(request.data, dict) else {}
        reason = data.get("reason", "")
        if not isinstance(reason, str) or len(reason) > 2000:
            raise ApiError("reason must be a string up to 2000 characters", 400)
        if user_id == request.user.id:
            raise ApiError("You cannot report yourself.", 400)
        target = User.objects.filter(pk=user_id).first()
        if target is None:
            raise ApiError("User not found.", 404)
        r = Report.objects.create(reporter=request.user, reported=target, reason=reason)
        return Response({"id": r.id, "detail": "Report submitted."}, status=201)


# ----------------------------------------------------------------------- phone verification
class PhoneStartView(APIView):
    """Texts a 6 digit code to the number. The number is only saved on the account after the code is confirmed."""
    permission_classes = [IsAuthenticated]

    def post(self, request):
        data = request.data if isinstance(request.data, dict) else {}
        phone = normalize_phone(data.get("phone"))
        if phone is None:
            raise ApiError("Enter a valid phone number in international format, for example +923001234567.", 400)
        user = request.user
        if User.objects.filter(phone=phone).exclude(pk=user.pk).exists():
            raise ApiError("This phone number is already used by another account.", 400)
        if user.phone == phone and user.phone_verified_at:
            raise ApiError("This number is already confirmed.", 400)
        ip = client_ip(request)
        p_limit, p_window = settings.PHONE_OTP_LIMIT
        n_limit, n_window = settings.PHONE_OTP_NUMBER_LIMIT
        i_limit, i_window = settings.OTP_IP_LIMIT
        keys = [(f"phone_rl_user:{user.id}", p_limit, p_window), (f"phone_rl_num:{lookup_hash('phone', phone)}", n_limit, n_window), (f"phone_rl_ip:{ip}", i_limit, i_window)]
        retry = max(sliding_retry_after(k, lim, win) for k, lim, win in keys)
        if retry:
            raise ApiError("Too many codes requested. Try again later.", 429, retry_after=retry)
        if not sms.configured():
            raise ApiError("Text messages are not set up on this server yet. Ask the administrator to configure SMS.", 503)
        code = f"{secrets.randbelow(10 ** 6):06d}"
        now = timezone.now()
        with transaction.atomic():
            PhoneOTP.objects.filter(user=user, used=False).update(used=True)
            PhoneOTP.objects.create(user=user, phone=phone, code_hash=otp_hash(f"{user.id}:{phone}", code), expires_at=now + timedelta(seconds=settings.OTP_TTL_SECONDS))
        for k, _, win in keys:
            sliding_record(k, win)
        try:
            sms.send_sms(phone, f"Your MYYCHAT verification code is {code}. It expires in {settings.OTP_TTL_SECONDS // 60} minutes. Never share it with anyone.")
        except sms.SmsFailed:
            PhoneOTP.objects.filter(user=user, used=False).update(used=True)
            raise ApiError("We could not send the text message. Check the number and try again.", 502)
        return Response({"detail": "Code sent.", "expires_in": settings.OTP_TTL_SECONDS})


class PhoneVerifyView(APIView):
    permission_classes = [IsAuthenticated]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "otp_verify"

    def post(self, request):
        data = request.data if isinstance(request.data, dict) else {}
        phone = normalize_phone(data.get("phone"))
        code = data.get("code")
        code = str(code).strip() if isinstance(code, (str, int)) else ""
        if phone is None or not code:
            raise ApiError("Phone number and code are required.", 400)
        user = request.user
        invalid = ApiError("Invalid or expired code.", 400)
        failed = None
        with transaction.atomic():
            otp = PhoneOTP.objects.select_for_update().filter(user=user, phone=phone).order_by("-created_at", "-id").first()
            if otp is None or otp.used or otp.expires_at <= timezone.now():
                raise invalid
            if otp.attempts >= settings.OTP_MAX_ATTEMPTS:
                raise ApiError("Too many attempts. Request a new code.", 400)
            if not safe_equal(otp.code_hash, otp_hash(f"{user.id}:{phone}", code)):
                PhoneOTP.objects.filter(pk=otp.pk).update(attempts=F("attempts") + 1)
                if otp.attempts + 1 >= settings.OTP_MAX_ATTEMPTS:
                    PhoneOTP.objects.filter(pk=otp.pk).update(used=True)
                    failed = ApiError("Too many attempts. Request a new code.", 400)
                else:
                    failed = invalid
            else:
                otp.used = True
                otp.save(update_fields=["used"])
        if failed:
            raise failed
        if User.objects.filter(phone=phone).exclude(pk=user.pk).exists():
            raise ApiError("This phone number is already used by another account.", 400)
        user.phone = phone
        user.phone_verified_at = timezone.now()
        user.phone_prompt_done = True
        try:
            user.save(update_fields=["phone", "phone_verified_at", "phone_prompt_done"])
        except IntegrityError:
            raise ApiError("This phone number is already used by another account.", 400)
        return Response(me_payload(user))
