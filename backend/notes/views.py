from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.serializers import ApiError

from .models import Note

MAX_NOTES = 500
MAX_CIPHERTEXT = 120_000  # base64 chars; roughly 80 KB of text
MAX_NONCE = 64


def _iso(dt):
    return dt.isoformat().replace("+00:00", "Z") if dt else None


def ser(n):
    return {
        "id": n.id,
        "ciphertext": n.ciphertext,
        "nonce": n.nonce,
        "pinned": n.pinned,
        "created_at": _iso(n.created_at),
        "updated_at": _iso(n.updated_at),
    }


def _data(request):
    return request.data if isinstance(request.data, dict) else {}


def _sealed(d, required):
    """Validate ciphertext+nonce. They must arrive together."""
    has_c, has_n = "ciphertext" in d, "nonce" in d
    if has_c != has_n:
        raise ApiError("Send ciphertext and nonce together.")
    if not has_c:
        if required:
            raise ApiError("ciphertext and nonce are required.")
        return None
    c, n = d["ciphertext"], d["nonce"]
    if not isinstance(c, str) or not c or len(c) > MAX_CIPHERTEXT:
        raise ApiError("This note is too large or empty.")
    if not isinstance(n, str) or not n or len(n) > MAX_NONCE:
        raise ApiError("Invalid nonce.")
    return c, n


def _get(request, pk):
    try:
        return Note.objects.get(pk=pk, user=request.user)
    except Note.DoesNotExist:
        raise ApiError("Not found.", 404)


class NoteListView(APIView):
    def get(self, request):
        return Response([ser(n) for n in Note.objects.filter(user=request.user)[:MAX_NOTES]])

    def post(self, request):
        d = _data(request)
        c, n = _sealed(d, required=True)
        pinned = d.get("pinned", False)
        if not isinstance(pinned, bool):
            raise ApiError("pinned must be true or false.")
        if Note.objects.filter(user=request.user).count() >= MAX_NOTES:
            raise ApiError(f"You can keep up to {MAX_NOTES} notes.")
        return Response(ser(Note.objects.create(user=request.user, ciphertext=c, nonce=n, pinned=pinned)), status=201)

    def delete(self, request):
        """Delete every note (used by 'delete all')."""
        Note.objects.filter(user=request.user).delete()
        return Response(status=204)


class NoteDetailView(APIView):
    def get(self, request, pk):
        return Response(ser(_get(request, pk)))

    def patch(self, request, pk):
        note = _get(request, pk)
        d = _data(request)
        sealed = _sealed(d, required=False)
        if sealed is None and "pinned" not in d:
            raise ApiError("Nothing to update.")
        if sealed:
            note.ciphertext, note.nonce = sealed
        if "pinned" in d:
            if not isinstance(d["pinned"], bool):
                raise ApiError("pinned must be true or false.")
            note.pinned = d["pinned"]
        note.save()
        return Response(ser(note))

    def delete(self, request, pk):
        _get(request, pk).delete()
        return Response(status=204)
