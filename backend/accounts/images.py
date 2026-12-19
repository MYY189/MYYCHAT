"""Shared image upload checks: size, declared type and real file signature."""
import uuid

from django.core.files.base import ContentFile

from .serializers import ApiError

_EXT = {"image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp"}


def read_image(request, max_bytes, label="Image"):
    """Return (ext, bytes) for the uploaded multipart field `file`, or raise a friendly ApiError."""
    f = request.FILES.get("file")
    if f is None:
        raise ApiError("file is required", 400)
    if f.size > max_bytes:
        raise ApiError(f"{label} must be {max_bytes // (1024 * 1024)}MB or smaller", 400)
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
    if f.content_type not in _EXT or not sniff:
        raise ApiError("File must be a PNG, JPEG, GIF or WebP image", 400)
    return sniff, f.read()


def store(field, ext, data):
    """Replace the file in an ImageField/FileField with a randomly named copy (caller saves the model)."""
    if field:
        field.delete(save=False)
    field.save(f"{uuid.uuid4().hex}.{ext}", ContentFile(data), save=False)
