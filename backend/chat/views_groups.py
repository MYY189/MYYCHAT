"""Groups upgrade endpoints (invite links, join requests, moderation, scheduled messages, reports)."""
from django.db import transaction
from django.utils import timezone
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.serializers import ApiError

from . import features, groups, services
from .models import ConversationMember, ScheduledMessage
from .views import _clean_wrapped, _data, _valid_wrapped


class InviteView(APIView):
    """Admins: GET current code, POST create/reset, DELETE revoke."""

    def get(self, request, pk):
        m = groups.group_member(request.user, pk, admin=True)
        return Response({"invite_code": m.conversation.invite_code, "join_mode": m.conversation.join_mode})

    def post(self, request, pk):
        m = groups.group_member(request.user, pk, admin=True)
        code = groups.reset_invite(m.conversation, request.user)
        services.dispatch(services.conversation_events(m.conversation, only_user_ids=groups.staff_ids(m.conversation)))
        return Response({"invite_code": code, "join_mode": m.conversation.join_mode}, status=201)

    def delete(self, request, pk):
        m = groups.group_member(request.user, pk, admin=True)
        groups.revoke_invite(m.conversation, request.user)
        services.dispatch(services.conversation_events(m.conversation, only_user_ids=groups.staff_ids(m.conversation)))
        return Response(status=204)


class JoinByCodeView(APIView):
    def get(self, request, code):
        return Response(groups.preview(request.user, code))

    def post(self, request, code):
        body, status, events = groups.request_join(request.user, code)
        services.dispatch(events)
        return Response(body, status=status)


class RequestsView(APIView):
    def get(self, request, pk):
        m = groups.group_member(request.user, pk, staff=True)
        return Response(groups.list_requests(m.conversation))


class RequestDecideView(APIView):
    def post(self, request, pk, req_id, action):
        m = groups.group_member(request.user, pk, staff=True)
        conv = m.conversation
        data = _data(request)
        entry = None
        if action == "approve":
            wk = data.get("wrapped_keys")
            entry = wk.get(str(conv.key_version)) if isinstance(wk, dict) else None
            if entry is not None and _valid_wrapped(entry):
                entry = _clean_wrapped(entry)
        user = groups.decide_request(m, conv, req_id, action == "approve", entry, _valid_wrapped)
        events = services.conversation_events(conv)
        services.dispatch(events)
        return Response(
            {
                "status": "approved" if user else "denied",
                "welcome_message": conv.welcome_message,
                "conversation": services.serialize_conversation(conv, request.user),
            }
        )


class AuditView(APIView):
    def get(self, request, pk):
        m = groups.group_member(request.user, pk, admin=True)
        return Response(groups.audit_page(m.conversation, request.query_params))


class ReportListView(APIView):
    def get(self, request, pk):
        m = groups.group_member(request.user, pk, staff=True)
        qs = m.conversation.reports.filter(resolved_at__isnull=True).select_related("reporter", "message")
        return Response([groups.report_json(r) for r in qs[:200]])


class ReportResolveView(APIView):
    def post(self, request, pk, report_id):
        m = groups.group_member(request.user, pk, staff=True)
        r = m.conversation.reports.filter(pk=report_id).first()
        if r is None:
            raise ApiError("Report not found.", 404)
        r.resolved_at, r.resolved_by = timezone.now(), request.user
        r.save(update_fields=["resolved_at", "resolved_by"])
        return Response(status=204)


class MessageReportView(APIView):
    def post(self, request, pk):
        rep, created = groups.report_message(request.user, pk, _data(request))
        return Response({"id": rep.id, "created": created}, status=201 if created else 200)


class ScheduledListView(APIView):
    def get(self, request, pk):
        m = services.get_member(request.user, pk)
        qs = ScheduledMessage.objects.filter(
            conversation=m.conversation, sender=request.user, delivered_at__isnull=True, cancelled_at__isnull=True
        )
        return Response([groups.scheduled_json(s) for s in qs])

    def post(self, request, pk):
        s = groups.create_scheduled(request.user, pk, _data(request))
        return Response(groups.scheduled_json(s), status=201)


class ScheduledDetailView(APIView):
    def delete(self, request, pk):
        groups.cancel_scheduled(request.user, pk)
        return Response(status=204)
