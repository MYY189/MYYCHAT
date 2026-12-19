from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.serializers import ApiError

from . import calls, services as svc
from .models import CallLog, Notification


def _int(v, what="id"):
    if isinstance(v, bool) or not isinstance(v, int):
        raise ApiError(f"{what} must be a number.")
    return v


def _before(request):
    raw = request.query_params.get("before")
    if raw in (None, ""):
        return None
    try:
        return int(raw)
    except ValueError:
        raise ApiError("before must be a number.")


class NotificationListView(APIView):
    def get(self, request):
        kind = request.query_params.get("kind") or None
        if kind and kind not in svc.KINDS:
            raise ApiError("Unknown kind.")
        unread_only = request.query_params.get("unread") in ("1", "true")
        rows, nxt = svc.list_for(request.user, kind, _before(request), unread=unread_only)
        total = svc.unread_count(request.user.id)
        return Response({"results": [svc.serialize(n) for n in rows], "next_before": nxt, "unread": total,
                         "unread_count": total, "unread_by_kind": svc.counts(request.user.id)})

    def delete(self, request):
        Notification.objects.filter(user=request.user).delete()
        return Response({"unread": 0})


class UnreadCountView(APIView):
    def get(self, request):
        return Response({"count": svc.unread_count(request.user.id)})


class ReadView(APIView):
    def post(self, request):
        d = request.data if isinstance(request.data, dict) else {}
        if d.get("all") is True:
            return Response({"unread": svc.mark_read(request.user, everything=True)})
        ids = d.get("ids")
        if not isinstance(ids, list) or len(ids) > 200:
            raise ApiError("Send ids (a list of up to 200) or all: true.")
        return Response({"unread": svc.mark_read(request.user, [_int(i) for i in ids])})


class ReadOneView(APIView):
    def post(self, request, pk):
        if not Notification.objects.filter(pk=pk, user=request.user).exists():
            raise ApiError("Notification not found.", 404)
        return Response({"unread": svc.mark_read(request.user, [pk])})


class ReadAllView(APIView):
    def post(self, request):
        return Response({"unread": svc.mark_read(request.user, everything=True)})


class NotificationDetailView(APIView):
    def delete(self, request, pk):
        n = Notification.objects.filter(pk=pk, user=request.user).first()
        if n is None:
            raise ApiError("Notification not found.", 404)
        n.delete()
        return Response({"unread": svc.unread_count(request.user.id)})


class CallListView(APIView):
    def get(self, request):
        missed = request.query_params.get("status") == "missed"
        rows, nxt = calls.list_for(request.user, _before(request), missed)
        return Response({"results": [calls.serialize(r, request.user.id) for r in rows], "next_before": nxt,
                         "missed_count": calls.missed_count(request.user.id)})


class CallDetailView(APIView):
    def delete(self, request, pk):
        log = calls.visible(request.user).filter(pk=pk).first()
        if log is None:
            raise ApiError("Call not found.", 404)
        calls.hide(request.user, log)
        return Response(status=204)


class CallClearView(APIView):
    def post(self, request):
        calls.clear(request.user)
        return Response({"missed_count": 0})


class MissedCountView(APIView):
    def get(self, request):
        calls.settle_stale()
        return Response({"count": calls.missed_count(request.user.id)})


class CallSeenView(APIView):
    def post(self, request):
        calls.mark_seen(request.user.id)
        return Response({"count": 0})
