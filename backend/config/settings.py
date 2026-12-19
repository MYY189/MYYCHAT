"""MYYCHAT settings. Everything is configured through environment variables
(see .env.example). Defaults give a zero-config dev setup: SQLite, in-memory
channel layer, local-memory cache, console e-mail, builtin captcha.

Media files: Django/daphne only serve /media/ when DEBUG=1. In production serve
MEDIA_ROOT through nginx (location /media/ { alias /app/media/; }) - the files are
opaque encrypted blobs, but still add `Content-Disposition: attachment`.
"""
import os
import sys
from datetime import timedelta
from pathlib import Path

import dj_database_url

BASE_DIR = Path(__file__).resolve().parent.parent


def _load_dotenv(path):
    """Tiny .env reader (no extra package). Real environment variables win; blank values are ignored."""
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except OSError:
        return
    for line in lines:
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, _, v = line.partition("=")
        v = v.split(" #")[0].strip().strip('"').strip("'")
        if v:
            os.environ.setdefault(k.strip(), v)


if "test" not in sys.argv:
    _load_dotenv(BASE_DIR / ".env")


def env_bool(name, default=False):
    val = os.environ.get(name)
    if val is None or val == "":
        return default
    return val.strip().lower() in ("1", "true", "yes", "on")


def env_list(name, default=""):
    return [x.strip() for x in os.environ.get(name, default).split(",") if x.strip()]


DEBUG = env_bool("DEBUG", True)
SECRET_KEY = os.environ.get("DJANGO_SECRET_KEY") or "dev-insecure-secret-key-change-me-0123456789abcdef"
if not DEBUG and SECRET_KEY.startswith("dev-insecure"):
    raise RuntimeError("Set DJANGO_SECRET_KEY when DEBUG is off")

ALLOWED_HOSTS = env_list("ALLOWED_HOSTS", "localhost,127.0.0.1,[::1],testserver")

INSTALLED_APPS = [
    "daphne",
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "rest_framework",
    "corsheaders",
    "channels",
    "accounts",
    "chat",
    "meetings",
    "assistant",
    "notes",
    "spaces",
    "social",
    "postkit",
    "notifications",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "corsheaders.middleware.CorsMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = None
ASGI_APPLICATION = "config.asgi.application"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ]
        },
    }
]

AUTH_USER_MODEL = "accounts.User"
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# ---- Database -------------------------------------------------------------
if os.environ.get("DATABASE_URL"):
    DATABASES = {"default": dj_database_url.config(conn_max_age=60)}
else:
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.sqlite3",
            "NAME": BASE_DIR / "db.sqlite3",
            "OPTIONS": {"timeout": 20},
        }
    }

# ---- Redis / channels / cache --------------------------------------------
REDIS_URL = os.environ.get("REDIS_URL", "")
if REDIS_URL:
    CHANNEL_LAYERS = {
        "default": {"BACKEND": "channels_redis.core.RedisChannelLayer", "CONFIG": {"hosts": [REDIS_URL]}}
    }
    CACHES = {"default": {"BACKEND": "django.core.cache.backends.redis.RedisCache", "LOCATION": REDIS_URL}}
else:
    CHANNEL_LAYERS = {"default": {"BACKEND": "channels.layers.InMemoryChannelLayer"}}
    CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache", "LOCATION": "chatsphere"}}

# ---- Static / media -------------------------------------------------------
STATIC_URL = "/static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
WHITENOISE_USE_FINDERS = DEBUG
MEDIA_URL = "/media/"
MEDIA_ROOT = Path(os.environ.get("MEDIA_ROOT") or (BASE_DIR / "media"))
STORAGES = {
    "default": {"BACKEND": "django.core.files.storage.FileSystemStorage"},
    "staticfiles": {"BACKEND": "whitenoise.storage.CompressedStaticFilesStorage"},
}
DATA_UPLOAD_MAX_MEMORY_SIZE = 30 * 1024 * 1024
FILE_UPLOAD_MAX_MEMORY_SIZE = 5 * 1024 * 1024
MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024
MAX_AVATAR_BYTES = 2 * 1024 * 1024

# ---- CORS / CSRF ----------------------------------------------------------
CORS_ALLOWED_ORIGINS = env_list("CORS_ALLOWED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173")
CORS_ALLOW_CREDENTIALS = True
CSRF_TRUSTED_ORIGINS = env_list("CSRF_TRUSTED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173")
SESSION_COOKIE_SECURE = not DEBUG
CSRF_COOKIE_SECURE = not DEBUG
if env_bool("SECURE_PROXY_SSL_HEADER", False):
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
# HTTPS hardening for production (only meaningful when the site is served over TLS).
SECURE_HSTS_SECONDS = int(os.environ.get("SECURE_HSTS_SECONDS", "0"))
SECURE_HSTS_INCLUDE_SUBDOMAINS = SECURE_HSTS_SECONDS > 0
SECURE_SSL_REDIRECT = env_bool("SECURE_SSL_REDIRECT", False)
SECURE_CONTENT_TYPE_NOSNIFF = True
TRUST_X_FORWARDED_FOR = env_bool("TRUST_X_FORWARDED_FOR", False)

# ---- Email ----------------------------------------------------------------
_mail_user = os.environ.get("EMAIL_HOST_USER", "")
# Gmail is the default mail server: just set EMAIL_HOST_USER + EMAIL_HOST_PASSWORD (a Google App Password).
_mail_host = os.environ.get("EMAIL_HOST") or ("smtp.gmail.com" if _mail_user and os.environ.get("EMAIL_HOST_PASSWORD") else "")
DEFAULT_FROM_EMAIL = os.environ.get("DEFAULT_FROM_EMAIL") or (f"MYYCHAT <{_mail_user}>" if _mail_host and _mail_user else "MYYCHAT <no-reply@myy.local>")
if _mail_host:
    EMAIL_BACKEND = "django.core.mail.backends.smtp.EmailBackend"
    EMAIL_HOST = _mail_host
    EMAIL_PORT = int(os.environ.get("EMAIL_PORT", "587"))
    EMAIL_HOST_USER = os.environ.get("EMAIL_HOST_USER", "")
    EMAIL_HOST_PASSWORD = os.environ.get("EMAIL_HOST_PASSWORD", "").replace(" ", "")  # Google shows app passwords with spaces
    EMAIL_USE_TLS = env_bool("EMAIL_USE_TLS", True)
else:
    EMAIL_BACKEND = "django.core.mail.backends.console.EmailBackend"

# ---- MYYCHAT specifics -------------------------------------------------
CAPTCHA_PROVIDER = os.environ.get("CAPTCHA_PROVIDER", "builtin").lower()
CAPTCHA_SECRET = os.environ.get("CAPTCHA_SECRET", "")
CAPTCHA_SITE_KEY = os.environ.get("CAPTCHA_SITE_KEY", "")
GOOGLE_CLIENT_ID = os.environ.get("GOOGLE_CLIENT_ID", "")
SEARCH_HASH_KEY = os.environ.get("SEARCH_HASH_KEY") or SECRET_KEY
STUN_URLS = env_list("STUN_URLS", "stun:stun.l.google.com:19302")
TURN_URL = os.environ.get("TURN_URL", "")
TURN_USERNAME = os.environ.get("TURN_USERNAME", "")
TURN_CREDENTIAL = os.environ.get("TURN_CREDENTIAL", "")

ACCESS_TOKEN_LIFETIME = timedelta(minutes=15)
REFRESH_TOKEN_LIFETIME = timedelta(days=30)
MAX_DEVICES = int(os.environ.get("MAX_DEVICES", "3"))  # devices signed in at the same time
REFRESH_COOKIE_NAME = "refresh_token"
REFRESH_COOKIE_PATH = "/api/auth/"

OTP_TTL_SECONDS = 300
# Phone number: required for every account and confirmed with a code sent by text message.
# Unit tests turn it off (they create hundreds of users); the dedicated phone tests turn it on again.
# Optional by default for now (set PHONE_VERIFICATION_REQUIRED=true to make it compulsory). Phone tests set it explicitly.
# TEMPORARY SKIP: while PHONE_VERIFICATION_SKIP is true (the default) the phone step is never compulsory, even if an old .env says
# PHONE_VERIFICATION_REQUIRED=true. When SMS works, set PHONE_VERIFICATION_SKIP=false (and REQUIRED=true) to enforce it again.
PHONE_VERIFICATION_SKIP = os.environ.get("PHONE_VERIFICATION_SKIP", "true").lower() in ("1", "true", "yes")
PHONE_VERIFICATION_REQUIRED = (not PHONE_VERIFICATION_SKIP) and os.environ.get("PHONE_VERIFICATION_REQUIRED", "false").lower() in ("1", "true", "yes")
PHONE_OTP_LIMIT = (3, 15 * 60)       # codes per person per window
PHONE_OTP_NUMBER_LIMIT = (5, 60 * 60)  # codes per phone number per hour, so nobody can spam a number
# How text messages go out: "console" prints the code to the server log (development only), "twilio" sends for real.
TEXTBEE_API_KEY = os.environ.get("TEXTBEE_API_KEY", "")
TEXTBEE_DEVICE_ID = os.environ.get("TEXTBEE_DEVICE_ID", "")  # optional: which phone sends; empty = your default device
TEXTBEE_BASE_URL = os.environ.get("TEXTBEE_BASE_URL", "https://api.textbee.dev/api/v1")
# Default: Twilio when its credentials are set, else TextBee when its key is set, else console in DEBUG, else twilio.
SMS_BACKEND = os.environ.get("SMS_BACKEND") or (
    "twilio" if os.environ.get("TWILIO_ACCOUNT_SID") and os.environ.get("TWILIO_AUTH_TOKEN")
    else "textbee" if TEXTBEE_API_KEY
    else "console" if os.environ.get("DEBUG", "").lower() in ("1", "true", "yes")
    else "twilio"
)
TEXTBELT_KEY = os.environ.get("TEXTBELT_KEY", "textbelt")  # "textbelt" = free key (about 1 SMS a day); a paid key lifts the limit
TWILIO_ACCOUNT_SID = os.environ.get("TWILIO_ACCOUNT_SID", "")
TWILIO_AUTH_TOKEN = os.environ.get("TWILIO_AUTH_TOKEN", "")
TWILIO_FROM = os.environ.get("TWILIO_FROM", "")  # a Twilio number, or leave empty and set the messaging service below
TWILIO_MESSAGING_SERVICE_SID = os.environ.get("TWILIO_MESSAGING_SERVICE_SID", "")
OTP_MAX_ATTEMPTS = 5
OTP_EMAIL_LIMIT = (3, 15 * 60)  # requests, window seconds
LINK_START_LIMIT = (10, 10 * 60)  # QR link codes per IP, window seconds
OTP_IP_LIMIT = (10, 15 * 60)
CAPTCHA_TTL_SECONDS = 300
HEARTBEAT_STALE_SECONDS = 90
MESSAGE_EDIT_WINDOW_SECONDS = 15 * 60
# V2.9: how often each connected socket checks the user's due reminders (seconds)
REMINDER_POLL_SECONDS = float(os.environ.get("REMINDER_POLL_SECONDS", "15"))

PLAN_LIMITS = {
    "free": {"max_meeting_participants": 50, "max_meeting_minutes": 60, "ai_messages_per_day": 30},
    "pro": {"max_meeting_participants": 100, "max_meeting_minutes": 600, "ai_messages_per_day": 500},
}

# ---- Personal AI assistant -------------------------------------------------
# Keys stay on the server. A provider is "available" when its key (or, for Llama, base URL) is set.
AI_ASSISTANT_NAME = os.environ.get("AI_ASSISTANT_NAME", "Sphere")
AI_PROVIDERS = {
    "claude": {
        "api_key": os.environ.get("ANTHROPIC_API_KEY", ""),
        "model": os.environ.get("ANTHROPIC_MODEL", "claude-sonnet-5-5"),
        "base_url": os.environ.get("ANTHROPIC_BASE_URL", "https://api.anthropic.com"),
    },
    "openai": {
        "api_key": os.environ.get("OPENAI_API_KEY", ""),
        "model": os.environ.get("OPENAI_MODEL", "gpt-4o-mini"),
        "base_url": os.environ.get("OPENAI_BASE_URL", "https://api.openai.com/v1"),
    },
    "gemini": {
        "api_key": os.environ.get("GEMINI_API_KEY", "") or os.environ.get("GOOGLE_API_KEY", ""),
        "model": os.environ.get("GEMINI_MODEL", "gemini-2.5-flash"),
        "base_url": os.environ.get("GEMINI_BASE_URL", "https://generativelanguage.googleapis.com/v1beta"),
    },
    # Llama through any OpenAI-compatible server: Ollama (http://localhost:11434/v1), Groq, Together, vLLM...
    "llama": {
        "api_key": os.environ.get("LLAMA_API_KEY", ""),
        "model": os.environ.get("LLAMA_MODEL", "llama3.1"),
        "base_url": os.environ.get("LLAMA_BASE_URL", ""),
    },
}

# ---- DRF ------------------------------------------------------------------
REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": ["accounts.authentication.JWTAuthentication"],
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.IsAuthenticated"],
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "DEFAULT_THROTTLE_RATES": {
        "search": "30/min",
        "auth": "60/min",
        "otp_verify": "30/min",
        "link_start": "20/min",
        "link_poll": "90/min",
        "link_approve": "30/min",
        "upload": "60/min",
        "write": "300/min",
        "assistant": "20/min",
        "public": "120/min",
    },
    "EXCEPTION_HANDLER": "accounts.exceptions.api_exception_handler",
    "URL_FORMAT_OVERRIDE": None,  # we use ?format=csv ourselves
    "UNAUTHENTICATED_USER": None,
}

LANGUAGE_CODE = "en-us"
TIME_ZONE = "UTC"
USE_I18N = False
USE_TZ = True

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {"simple": {"format": "%(levelname)s %(name)s: %(message)s"}},
    "handlers": {"console": {"class": "logging.StreamHandler", "formatter": "simple"}},
    "root": {"handlers": ["console"], "level": "INFO"},
    "loggers": {"django.server": {"level": "INFO"}, "daphne": {"level": "INFO"}},
}
