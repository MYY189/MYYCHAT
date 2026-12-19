from urllib.parse import parse_qs

from channels.db import database_sync_to_async
from channels.middleware import BaseMiddleware
from django.contrib.auth.models import AnonymousUser

from .authentication import phone_missing, user_from_token


class TokenAuthMiddleware(BaseMiddleware):
    """Reads ?token=<access jwt> from the WebSocket query string into scope['user']."""

    async def __call__(self, scope, receive, send):
        scope = dict(scope)
        qs = parse_qs(scope.get("query_string", b"").decode(errors="ignore"))
        token = (qs.get("token") or [""])[0]
        user = await database_sync_to_async(user_from_token)(token) if token else None
        if user is not None and await database_sync_to_async(phone_missing)(user):
            user = None  # live connections need a confirmed phone number
        scope["user"] = user or AnonymousUser()
        return await super().__call__(scope, receive, send)
