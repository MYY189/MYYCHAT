import csv

from django.http import HttpResponse
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from accounts.serializers import ApiError
from accounts.utils import ice_servers

from . import services as svc
from . import summary as summ
from .models import Meeting, MeetingParticipant


def _data(request):
    return request.data if isinstance(request.data, dict) else {}


class IceServersView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]

    def get(self, request):
        return Response({"ice_servers": ice_servers()})


class MeetingListView(APIView):
    def get(self, request):
        ids = set(MeetingParticipant.objects.filter(user=request.user, admitted=True).values_list("meeting_id", flat=True))
        qs = Meeting.objects.select_related("host").filter(pk__in=ids) | Meeting.objects.select_related("host").filter(host=request.user)
        return Response([svc.serialize_meeting(m, request.user) for m in qs.distinct().order_by("-created_at", "-id")])

    def post(self, request):
        m = svc.create_meeting(request.user, _data(request))
        return Response(svc.serialize_meeting(m, request.user), status=201)


class MeetingDetailView(APIView):
    def get(self, request, code):
        return Response(svc.serialize_meeting(svc.get_meeting(code), request.user))


class MeetingJoinView(APIView):
    def post(self, request, code):
        meeting, p = svc.join_meeting(request.user, code)
        return Response({
            "meeting": svc.serialize_meeting(meeting, request.user, role=p.role),
            "role": p.role,
            "admitted": p.admitted,
            "ice_servers": ice_servers(),
        })


class MeetingInviteView(APIView):
    def post(self, request, code):
        return Response(svc.invite_people(request.user, code, _data(request).get("user_ids")))


class MeetingEndView(APIView):
    def post(self, request, code):
        meeting = svc.get_meeting(code)
        if meeting.host_id != request.user.id:
            raise ApiError("Only the host can end the meeting.", 403)
        if meeting.status != Meeting.ENDED:
            svc.dispatch(meeting.code, svc.end_meeting(meeting))
        return Response(status=204)


def _require_host_like(request, code, what="attendance"):
    meeting = svc.get_meeting(code)
    p = MeetingParticipant.objects.filter(meeting=meeting, user=request.user).first()
    if meeting.host_id != request.user.id and not (p and p.is_host_like):
        raise ApiError(f"Only the host or a co-host can view {what}.", 403)
    return meeting


class AttendanceView(APIView):
    def get(self, request, code):
        return Response(svc.attendance_report(_require_host_like(request, code), request.user))


def _csv_safe(v):
    v = "" if v is None else str(v)
    return "'" + v if v[:1] in ("=", "+", "-", "@", "\t", "\r") else v


class AttendanceExportView(APIView):
    def get(self, request, code):
        fmt = request.query_params.get("format", "csv")
        if fmt != "csv":
            raise ApiError("Only format=csv is supported.")
        meeting = _require_host_like(request, code)
        report = svc.attendance_report(meeting, request.user)
        resp = HttpResponse(content_type="text/csv; charset=utf-8")
        resp["Content-Disposition"] = f'attachment; filename="attendance-{meeting.code}.csv"'
        w = csv.writer(resp)
        w.writerow(["name", "email", "first_join", "last_leave", "total_minutes", "percentage", "status", "hand_raises"])
        for r in report["rows"]:
            w.writerow([
                _csv_safe(r["user"]["name"]), _csv_safe(r["user"].get("email")), r["first_join"] or "",
                r["last_leave"] or "", round(r["total_seconds"] / 60, 2), r["percentage"], r["status"], r["hand_raises"],
            ])
        return resp


def _summary_json(meeting, extra=None):
    out = {
        "summary": meeting.summary,
        "generated_at": svc.iso(meeting.summary_at),
        "provider": meeting.summary_provider or None,
        "transcript_on": meeting.transcript_on,
        "lines": meeting.transcript_lines.count(),
    }
    out.update(extra or {})
    return out


class SummaryView(APIView):
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "assistant"

    def get(self, request, code):
        return Response(_summary_json(_require_host_like(request, code, "the summary")))

    def post(self, request, code):
        meeting = _require_host_like(request, code, "the summary")
        d = _data(request)
        r = summ.generate(meeting, request.user, d.get("provider") or None)
        meeting.refresh_from_db()
        return Response(_summary_json(meeting, {"truncated": r["truncated"]}))


class TranscriptView(APIView):
    def get(self, request, code):
        meeting = _require_host_like(request, code, "the transcript")
        text, n, _ = summ.transcript_text(meeting)
        if not n:
            raise ApiError("No transcript was saved for this meeting.", 404)
        resp = HttpResponse(f"{meeting.title or 'Meeting'} ({meeting.code})\n\n{text}\n", content_type="text/plain; charset=utf-8")
        resp["Content-Disposition"] = f'attachment; filename="transcript-{meeting.code}.txt"'
        return resp


class NotesView(APIView):
    """Shared notes of a meeting, for anyone who was admitted to it (also after it ended). ?format=txt downloads text."""

    def get(self, request, code):
        meeting = svc.get_meeting(code)
        ok = meeting.host_id == request.user.id or MeetingParticipant.objects.filter(
            meeting=meeting, user=request.user, admitted=True, banned=False).exists()
        if not ok:
            raise ApiError("You were not part of this meeting.", 403)
        if request.query_params.get("format") == "txt":
            resp = HttpResponse(svc.notes_text(meeting), content_type="text/plain; charset=utf-8")
            resp["Content-Disposition"] = f'attachment; filename="notes-{meeting.code}.txt"'
            return resp
        return Response({"notes": meeting.notes or [], "locked": meeting.notes_locked, "title": meeting.title})
