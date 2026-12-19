import os
import uuid

from django.conf import settings
from django.core.files.base import ContentFile
from django.utils import timezone
from django.utils.dateparse import parse_datetime

from accounts.models import User
from accounts.serializers import ApiError
from accounts.utils import iso

from .models import Media, Mention, Poll, PollVote

MAX_MEDIA = 6

# extension -> (kind, mime). Anything that a browser could run as a page (html, svg, js, xml) is deliberately missing.
ALLOWED = {
    "jpg": ("image", "image/jpeg"), "jpeg": ("image", "image/jpeg"), "png": ("image", "image/png"),
    "gif": ("image", "image/gif"), "webp": ("image", "image/webp"),
    "mp4": ("video", "video/mp4"), "m4v": ("video", "video/mp4"), "webm": ("video", "video/webm"), "mov": ("video", "video/quicktime"),
    "mp3": ("audio", "audio/mpeg"), "m4a": ("audio", "audio/mp4"), "ogg": ("audio", "audio/ogg"), "wav": ("audio", "audio/wav"),
    "pdf": ("file", "application/pdf"), "txt": ("file", "text/plain"), "csv": ("file", "text/csv"),
    "doc": ("file", "application/msword"),
    "docx": ("file", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
    "xls": ("file", "application/vnd.ms-excel"),
    "xlsx": ("file", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
    "ppt": ("file", "application/vnd.ms-powerpoint"),
    "pptx": ("file", "application/vnd.openxmlformats-officedocument.presentationml.presentation"),
    "zip": ("file", "application/zip"),
}
MAGIC = {"png": b"\x89PNG", "jpg": b"\xff\xd8\xff", "jpeg": b"\xff\xd8\xff", "gif": b"GIF8", "pdf": b"%PDF"}


# ---- media -----------------------------------------------------------------------------------------------
def save_upload(user, f):
    if f is None:
        raise ApiError("file is required.")
    if f.size == 0:
        raise ApiError("File is empty.")
    if f.size > settings.MAX_ATTACHMENT_BYTES:
        raise ApiError("File is too large (25MB max).")
    name = os.path.basename(f.name or "file")[:120] or "file"
    ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
    if ext not in ALLOWED:
        raise ApiError("This file type is not allowed. Use a photo, video, audio file, PDF, Office document, text or zip.")
    data = f.read()
    if ext in MAGIC and not data.startswith(MAGIC[ext]):
        raise ApiError("The file does not look like a real ." + ext + " file.")
    if ext == "webp" and data[8:12] != b"WEBP":
        raise ApiError("The file does not look like a real .webp file.")
    kind, mime = ALLOWED[ext]
    m = Media(uploader=user, kind=kind, mime=mime, name=name, size=len(data))
    m.file.save(f"{uuid.uuid4().hex}.{ext}", ContentFile(data), save=False)
    m.save()
    return m


def media_payload(m):
    return {"id": m.id, "url": m.file.url, "kind": m.kind, "mime": m.mime, "name": m.name, "size": m.size}


def claim_media(user, ids):
    """Checks the ids belong to `user` and are unused, marks them used and returns them in order."""
    if ids in (None, ""):
        return []
    if not isinstance(ids, list) or any(not isinstance(i, int) or isinstance(i, bool) for i in ids):
        raise ApiError("media must be a list of ids.")
    if len(set(ids)) != len(ids):
        raise ApiError("Duplicate media.")
    if len(ids) > MAX_MEDIA:
        raise ApiError(f"At most {MAX_MEDIA} files per post.")
    rows = {m.id: m for m in Media.objects.filter(pk__in=ids, uploader=user, attached=False)}
    if len(rows) != len(ids):
        raise ApiError("One of the files was not found. Upload it again.", 400)
    Media.objects.filter(pk__in=ids).update(attached=True)
    return ids


def media_for(ids):
    if not ids:
        return []
    rows = {m.id: m for m in Media.objects.filter(pk__in=ids)}
    return [media_payload(rows[i]) for i in ids if i in rows]


def delete_media(ids):
    for m in Media.objects.filter(pk__in=ids or []):
        m.file.delete(save=False)
        m.delete()


# ---- polls -----------------------------------------------------------------------------------------------
def create_poll(kind, ref_id, spec):
    if not isinstance(spec, dict):
        raise ApiError("poll must be an object.")
    q = str(spec.get("question") or "").strip()
    opts = spec.get("options")
    if not q or len(q) > 200:
        raise ApiError("A poll needs a question of up to 200 characters.")
    if not isinstance(opts, list):
        raise ApiError("options must be a list.")
    opts = [str(o).strip() for o in opts if str(o).strip()]
    if not 2 <= len(opts) <= 10 or any(len(o) > 80 for o in opts) or len({o.lower() for o in opts}) != len(opts):
        raise ApiError("A poll needs 2 to 10 different options of up to 80 characters.")
    closes = None
    if spec.get("closes_at"):
        closes = parse_datetime(str(spec["closes_at"]))
        if closes is None:
            raise ApiError("Invalid closing time.")
        if timezone.is_naive(closes):
            closes = timezone.make_aware(closes)
        if closes <= timezone.now():
            raise ApiError("The closing time must be in the future.")
    correct = spec.get("correct")
    if correct is not None:
        if isinstance(correct, bool) or not isinstance(correct, int) or not 0 <= correct < len(opts):
            raise ApiError("The correct answer must be one of the options.")
        if spec.get("multiple"):
            raise ApiError("A quiz has exactly one correct option, so it cannot allow several picks.")
    return Poll.objects.create(kind=kind, ref_id=ref_id, question=q, options=opts, multiple=bool(spec.get("multiple")), closes_at=closes, correct=correct)


def polls_for(kind, ref_ids, viewer):
    polls = list(Poll.objects.filter(kind=kind, ref_id__in=list(ref_ids)))
    if not polls:
        return {}
    votes = PollVote.objects.filter(poll__in=polls).values_list("poll_id", "option", "user_id")
    tally, mine, voters = {}, {}, {}
    for pid, opt, uid in votes:
        tally.setdefault(pid, {}).setdefault(opt, 0)
        tally[pid][opt] += 1
        voters.setdefault(pid, set()).add(uid)
        if viewer and uid == viewer.id:
            mine.setdefault(pid, []).append(opt)
    now = timezone.now()
    out = {}
    for p in polls:
        t = tally.get(p.id, {})
        out[p.ref_id] = {
            "id": p.id, "question": p.question, "multiple": p.multiple, "closes_at": iso(p.closes_at),
            "closed": bool(p.closes_at and p.closes_at <= now),
            "options": [{"text": o, "votes": t.get(i, 0)} for i, o in enumerate(p.options)],
            "voters": len(voters.get(p.id, ())), "my_votes": sorted(mine.get(p.id, [])),
            "quiz": p.correct is not None,
            # the right answer is shown only after you have voted or the quiz is closed
            "correct": p.correct if p.correct is not None and (mine.get(p.id) or (p.closes_at and p.closes_at <= now)) else None,
        }
    return out


def vote(poll, user, options):
    if poll.closes_at and poll.closes_at <= timezone.now():
        raise ApiError("This poll is closed.", 400)
    if not isinstance(options, list) or any(not isinstance(o, int) or isinstance(o, bool) for o in options):
        raise ApiError("options must be a list of option numbers.")
    options = sorted(set(options))
    if any(o < 0 or o >= len(poll.options) for o in options):
        raise ApiError("Unknown option.")
    if len(options) > 1 and not poll.multiple:
        raise ApiError("Pick one option.")
    PollVote.objects.filter(poll=poll, user=user).delete()  # a vote can be changed or withdrawn (empty list)
    PollVote.objects.bulk_create([PollVote(poll=poll, user=user, option=o) for o in options])


# ---- mentions --------------------------------------------------------------------------------------------
def clean_mentions(text, raw, allowed_ids):
    """Keeps only people who are allowed to be mentioned and whose '@Name' really is in the text.
    Names come from the database, never from the client, so a mention cannot be forged."""
    if raw in (None, ""):
        return []
    if not isinstance(raw, list) or len(raw) > 30:
        raise ApiError("mentions must be a short list.")
    ids = []
    for m in raw:
        i = m.get("id") if isinstance(m, dict) else m
        if isinstance(i, int) and not isinstance(i, bool) and i not in ids:
            ids.append(i)
    out = []
    for u in User.objects.filter(pk__in=ids, is_active=True):
        if u.id in allowed_ids and f"@{u.name}" in text:
            out.append({"id": u.id, "name": u.name})
    return out


def set_mention_rows(kind, ref_id, mentions):
    Mention.objects.filter(kind=kind, ref_id=ref_id).delete()
    Mention.objects.bulk_create([Mention(kind=kind, ref_id=ref_id, user_id=m["id"]) for m in mentions])


def drop_post_extras(kind, ref_id, media_ids):
    Poll.objects.filter(kind=kind, ref_id=ref_id).delete()
    Mention.objects.filter(kind=kind, ref_id=ref_id).delete()
    delete_media(media_ids)
