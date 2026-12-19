from datetime import timedelta

import jwt
from django.conf import settings
from django.utils import timezone
from rest_framework import exceptions
from rest_framework.authentication import BaseAuthentication, get_authorization_header

from .models import User


def make_access_token(user) -> str:
    now = timezone.now()
    payload = {
        "sub": str(user.id),  # PyJWT >= 2.10 requires a string subject
        "iat": int(now.timestamp()),
        "exp": int((now + settings.ACCESS_TOKEN_LIFETIME).timestamp()),
        "type": "access",
    }
    return jwt.encode(payload, settings.SECRET_KEY, algorithm="HS256")


def decode_access_token(token: str):
    """Return the user id (int) for a valid access token, else None."""
    try:
        data = jwt.decode(token, settings.SECRET_KEY, algorithms=["HS256"], options={"require": ["exp", "sub"]})
    except jwt.PyJWTError:
        return None
    if data.get("type") != "access":
        return None
    try:
        return int(data["sub"])
    except (TypeError, ValueError):
        return None


def user_from_token(token: str):
    uid = decode_access_token(token or "")
    if uid is None:
        return None
    return User.objects.filter(pk=uid, is_active=True).first()


# Until the phone number is confirmed an account can only sign in, confirm the number, edit its profile and sign out.
PHONE_FREE_PATHS = ("/api/auth/", "/api/me/", "/api/health")


def phone_missing(user) -> bool:
    return bool(settings.PHONE_VERIFICATION_REQUIRED and user.phone_verified_at is None)


class PhoneRequired(exceptions.PermissionDenied):
    default_detail = "Confirm your phone number first."
    default_code = "phone_required"
    extra = {"code": "phone_required"}


class JWTAuthentication(BaseAuthentication):
    keyword = b"bearer"

    def authenticate(self, request):
        parts = get_authorization_header(request).split()
        if not parts or parts[0].lower() != self.keyword:
            return None
        if len(parts) != 2:
            raise exceptions.AuthenticationFailed("Invalid Authorization header")
        try:
            token = parts[1].decode()
        except UnicodeError:
            raise exceptions.AuthenticationFailed("Invalid token")
        user = user_from_token(token)
        if user is None:
            raise exceptions.AuthenticationFailed("Invalid or expired token")
        if phone_missing(user) and not request.path.startswith(PHONE_FREE_PATHS):
            raise PhoneRequired()
        return (user, token)

    def authenticate_header(self, request):
        return "Bearer"
