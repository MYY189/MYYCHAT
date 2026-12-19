import logging

from django.db import transaction
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from accounts.serializers import ApiError

from . import providers, services
from .models import AssistantMessage, AssistantThread

logger = logging.getLogger(__name__)


def _data(request):
    return request.data if isinstance(request.data, dict) else {}


def _iso(dt):
    return dt.isoformat().replace("+00:00", "Z") if dt else None


def _provider_list():
    return [
        {"id": p.id, "label": p.label, "model": p.model if p.available else None, "available": p.available}
        for p in providers.PROVIDERS.values()
    ]


def _default_provider(profile, thread=None):
    avail = [p.id for p in providers.PROVIDERS.values() if p.available]
    for candidate in (getattr(thread, "provider", ""), profile.default_provider, *avail):
        if candidate and candidate in avail:
            return candidate
    return None


def ser_message(m):
    return {
        "id": m.id,
        "thread_id": m.thread_id,
        "role": m.role,
        "content": m.content,
        "provider": m.provider or None,
        "model": m.model or None,
        "created_at": _iso(m.created_at),
    }


def ser_thread(t):
    return {"id": t.id, "title": t.title, "provider": t.provider or None, "created_at": _iso(t.created_at), "updated_at": _iso(t.updated_at)}


def ser_profile(p):
    return {
        "memory": p.memory,
        "memory_enabled": p.memory_enabled,
        "instructions": p.instructions,
        "default_provider": p.default_provider or None,
    }


class _Throttled(APIView):
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "assistant"


class ConfigView(APIView):
    def get(self, request):
        profile = services.get_profile(request.user)
        return Response(
            {
                "providers": _provider_list(),
                "default_provider": _default_provider(profile),
                "quota": services.quota(request.user),
                "encrypted": False,
            }
        )


class ProfileView(APIView):
    def get(self, request):
        return Response(ser_profile(services.get_profile(request.user)))

    def patch(self, request):
        d = _data(request)
        p = services.get_profile(request.user)
        if "memory" in d:
            if not isinstance(d["memory"], str) or len(d["memory"]) > services.MAX_MEMORY:
                raise ApiError(f"Memory must be text up to {services.MAX_MEMORY} characters.")
            p.memory = d["memory"]
        if "instructions" in d:
            if not isinstance(d["instructions"], str) or len(d["instructions"]) > services.MAX_INSTRUCTIONS:
                raise ApiError(f"Instructions must be text up to {services.MAX_INSTRUCTIONS} characters.")
            p.instructions = d["instructions"]
        if "memory_enabled" in d:
            if not isinstance(d["memory_enabled"], bool):
                raise ApiError("memory_enabled must be true or false.")
            p.memory_enabled = d["memory_enabled"]
        if "default_provider" in d:
            v = d["default_provider"] or ""
            if v and v not in providers.PROVIDERS:
                raise ApiError("Unknown AI provider.")
            p.default_provider = v
        p.save()
        return Response(ser_profile(p))


class ThreadListView(APIView):
    def get(self, request):
        return Response([ser_thread(t) for t in AssistantThread.objects.filter(user=request.user)[:200]])

    def post(self, request):
        d = _data(request)
        provider = d.get("provider") or ""
        if provider and provider not in providers.PROVIDERS:
            raise ApiError("Unknown AI provider.")
        title = str(d.get("title") or "New chat").strip()[:120] or "New chat"
        t = AssistantThread.objects.create(user=request.user, title=title, provider=provider)
        return Response(ser_thread(t), status=201)

    def delete(self, request):
        AssistantThread.objects.filter(user=request.user).delete()
        return Response(status=204)


def _thread(request, pk):
    try:
        return AssistantThread.objects.get(pk=pk, user=request.user)
    except AssistantThread.DoesNotExist:
        raise ApiError("Not found.", 404)


class ThreadDetailView(APIView):
    def get(self, request, pk):
        t = _thread(request, pk)
        return Response({**ser_thread(t), "messages": [ser_message(m) for m in t.messages.all()]})

    def patch(self, request, pk):
        t = _thread(request, pk)
        d = _data(request)
        if "title" in d:
            title = str(d["title"] or "").strip()[:120]
            if not title:
                raise ApiError("Title cannot be empty.")
            t.title = title
        if "provider" in d:
            v = d["provider"] or ""
            if v and v not in providers.PROVIDERS:
                raise ApiError("Unknown AI provider.")
            t.provider = v
        t.save()
        return Response(ser_thread(t))

    def delete(self, request, pk):
        _thread(request, pk).delete()
        return Response(status=204)


class ThreadMessagesView(_Throttled):
    def post(self, request, pk):
        user = request.user
        thread = _thread(request, pk)
        d = _data(request)
        content = d.get("content")
        if not isinstance(content, str) or not content.strip():
            raise ApiError("Write a message first.")
        content = content.strip()
        if len(content) > services.MAX_CONTENT:
            raise ApiError(f"Message is too long (max {services.MAX_CONTENT} characters).")

        profile = services.get_profile(user)
        provider_id = d.get("provider") or _default_provider(profile, thread)
        if not provider_id:
            raise ApiError("No AI provider is configured on this server yet.", 503)
        if provider_id not in providers.PROVIDERS:
            raise ApiError("Unknown AI provider.")
        if not providers.PROVIDERS[provider_id].available:
            raise ApiError(f"{providers.PROVIDERS[provider_id].label} is not configured on this server.")

        q = services.quota(user)
        if q["used"] >= q["limit"]:
            raise ApiError("You have reached today's AI message limit.", 429, quota=q)

        history = list(thread.messages.order_by("-id")[: services.MAX_HISTORY])[::-1]
        convo = [{"role": m.role, "content": m.content} for m in history] + [{"role": "user", "content": content}]
        system = services.build_system_prompt(user, profile)

        try:
            reply = providers.complete(provider_id, system, convo)
        except providers.ProviderError as exc:
            raise ApiError(str(exc), exc.status)

        model = providers.PROVIDERS[provider_id].model
        with transaction.atomic():
            user_msg = AssistantMessage.objects.create(thread=thread, role="user", content=content)
            ai_msg = AssistantMessage.objects.create(
                thread=thread, role="assistant", content=reply, provider=provider_id, model=model
            )
            if thread.title == "New chat" and not history:
                thread.title = (content[:60] + ("…" if len(content) > 60 else "")).replace("\n", " ")
            thread.provider = provider_id
            thread.save()
        services.record_usage(user)
        return Response(
            {
                "user_message": ser_message(user_msg),
                "assistant_message": ser_message(ai_msg),
                "thread": ser_thread(thread),
                "quota": services.quota(user),
            },
            status=201,
        )
