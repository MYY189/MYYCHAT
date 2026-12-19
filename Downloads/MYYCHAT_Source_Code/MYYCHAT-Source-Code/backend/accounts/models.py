from django.conf import settings
from django.contrib.auth.models import AbstractBaseUser, BaseUserManager, PermissionsMixin
from django.db import models
from django.utils import timezone

from .security import lookup_hash

DEFAULT_PRIVACY = {
    "find_by_phone": "everyone",
    "find_by_email": "everyone",
    "show_last_seen": True,
    "read_receipts": True,
}


class UserManager(BaseUserManager):
    use_in_migrations = True

    def create_user(self, email, name="", password=None, **extra):
        if not email:
            raise ValueError("Email required")
        email = email.strip().lower()
        user = self.model(email=email, name=name or email.split("@")[0], **extra)
        if password:
            user.set_password(password)
        else:
            user.set_unusable_password()
        user.save()
        return user

    def create_superuser(self, email, name="", password=None, **extra):
        extra.setdefault("is_staff", True)
        extra.setdefault("is_superuser", True)
        return self.create_user(email, name, password, **extra)


class User(AbstractBaseUser, PermissionsMixin):
    PLAN_CHOICES = [("free", "Free"), ("pro", "Pro")]

    email = models.EmailField(unique=True)
    name = models.CharField(max_length=100)
    phone = models.CharField(max_length=16, unique=True, null=True, blank=True)
    phone_hash = models.CharField(max_length=64, null=True, blank=True, db_index=True)
    email_hash = models.CharField(max_length=64, blank=True, db_index=True)
    about = models.CharField(max_length=500, blank=True, default="Hey there! I am using MYYCHAT.")
    avatar = models.FileField(upload_to="avatars/", blank=True)
    avatar_link = models.CharField(max_length=500, blank=True, help_text="External avatar URL (e.g. Google)")
    google_id = models.CharField(max_length=64, unique=True, null=True, blank=True)
    privacy = models.JSONField(default=dict, blank=True)
    plan = models.CharField(max_length=10, choices=PLAN_CHOICES, default="free")
    plan_expires_at = models.DateTimeField(null=True, blank=True, help_text="Pro plan lapses to free after this time")
    last_seen = models.DateTimeField(null=True, blank=True)
    # E2EE identity (public key + passphrase-encrypted secret key backup)
    public_key = models.CharField(max_length=64, blank=True)
    key_backup = models.JSONField(null=True, blank=True)
    keys_updated_at = models.DateTimeField(null=True, blank=True)
    # The optional "add your phone number" step after first sign-in has been answered (saved or skipped).
    phone_prompt_done = models.BooleanField(default=False)
    # The "What should people call you?" step after sign-in has been confirmed (V3.17).
    name_prompt_done = models.BooleanField(default=False)
    # Set when the person typed the code that was texted to `phone`. Unverified numbers are never searchable.
    phone_verified_at = models.DateTimeField(null=True, blank=True)

    is_active = models.BooleanField(default=True)
    is_staff = models.BooleanField(default=False)
    created_at = models.DateTimeField(default=timezone.now)

    objects = UserManager()
    USERNAME_FIELD = "email"
    REQUIRED_FIELDS = ["name"]

    def save(self, *args, **kwargs):
        self.email = (self.email or "").strip().lower()
        self.email_hash = lookup_hash("email", self.email)
        self.phone_hash = lookup_hash("phone", self.phone) if self.phone else None
        if not self.phone:
            self.phone = None
        if not self.name:
            self.name = self.email.split("@")[0]
        uf = kwargs.get("update_fields")
        if uf is not None:
            kwargs["update_fields"] = set(uf) | {"email_hash", "phone_hash"} if ("email" in uf or "phone" in uf) else uf
        super().save(*args, **kwargs)

    def __str__(self):
        return self.email

    @property
    def effective_plan(self):
        if self.plan == "pro" and self.plan_expires_at and self.plan_expires_at < timezone.now():
            return "free"
        return self.plan if self.plan in settings.PLAN_LIMITS else "free"

    @property
    def limits(self):
        return dict(settings.PLAN_LIMITS[self.effective_plan])

    def get_privacy(self):
        p = dict(DEFAULT_PRIVACY)
        if isinstance(self.privacy, dict):
            p.update({k: v for k, v in self.privacy.items() if k in DEFAULT_PRIVACY})
        return p

    @property
    def avatar_url(self):
        if self.avatar:
            return self.avatar.url
        return self.avatar_link or None


class OTPRequest(models.Model):
    email = models.EmailField(db_index=True)
    code_hash = models.CharField(max_length=64)
    created_at = models.DateTimeField(default=timezone.now)
    expires_at = models.DateTimeField()
    attempts = models.PositiveSmallIntegerField(default=0)
    used = models.BooleanField(default=False)
    ip = models.GenericIPAddressField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"OTP for {self.email} ({self.created_at:%Y-%m-%d %H:%M})"


class PhoneOTP(models.Model):
    """A code texted to a number the person wants to use. The number is saved on the account only after it is confirmed."""
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="phone_otps")
    phone = models.CharField(max_length=16)
    code_hash = models.CharField(max_length=64)
    created_at = models.DateTimeField(default=timezone.now)
    expires_at = models.DateTimeField()
    attempts = models.PositiveSmallIntegerField(default=0)
    used = models.BooleanField(default=False)

    class Meta:
        ordering = ["-created_at"]


class RefreshSession(models.Model):
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="refresh_sessions")
    token_hash = models.CharField(max_length=64, unique=True)
    prev_token_hash = models.CharField(max_length=64, blank=True, db_index=True)
    device = models.CharField(max_length=120, blank=True)
    ip = models.GenericIPAddressField(null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now)
    last_used_at = models.DateTimeField(default=timezone.now)
    expires_at = models.DateTimeField()
    revoked_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-last_used_at"]

    @property
    def active(self):
        return self.revoked_at is None and self.expires_at > timezone.now()


class Contact(models.Model):
    owner = models.ForeignKey(User, on_delete=models.CASCADE, related_name="contacts")
    contact = models.ForeignKey(User, on_delete=models.CASCADE, related_name="contacted_by")
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["owner", "contact"], name="uniq_contact")]
        ordering = ["-created_at"]


class Block(models.Model):
    blocker = models.ForeignKey(User, on_delete=models.CASCADE, related_name="blocks")
    blocked = models.ForeignKey(User, on_delete=models.CASCADE, related_name="blocked_by")
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["blocker", "blocked"], name="uniq_block")]


class Report(models.Model):
    reporter = models.ForeignKey(User, on_delete=models.CASCADE, related_name="reports_made")
    reported = models.ForeignKey(User, on_delete=models.CASCADE, related_name="reports_received")
    reason = models.TextField(blank=True)
    created_at = models.DateTimeField(default=timezone.now)
    resolved = models.BooleanField(default=False)


class LinkRequest(models.Model):
    """A new device waiting to be linked to an account by a signed-in device (QR linking).

    The server only ever stores the new device's ephemeral PUBLIC key and, after approval, an opaque
    nacl.box ciphertext of the identity key. It is deleted as soon as the new device collects it.
    """

    code = models.CharField(max_length=24, unique=True)
    secret_hash = models.CharField(max_length=64)  # sha256 of the poll secret (only the new device knows it)
    public_key = models.CharField(max_length=64)  # new device's ephemeral nacl.box public key (base64)
    device_label = models.CharField(max_length=80, blank=True)
    ip = models.GenericIPAddressField(null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now)
    expires_at = models.DateTimeField(db_index=True)
    user = models.ForeignKey(User, null=True, blank=True, on_delete=models.CASCADE, related_name="link_requests")
    approved_at = models.DateTimeField(null=True, blank=True)
    eph_public = models.CharField(max_length=64, blank=True)
    nonce = models.CharField(max_length=40, blank=True)
    box = models.CharField(max_length=120, blank=True)

    class Meta:
        ordering = ["-created_at"]
