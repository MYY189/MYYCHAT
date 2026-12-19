from chat.routing import websocket_urlpatterns as chat_ws
from meetings.routing import websocket_urlpatterns as meeting_ws

websocket_urlpatterns = chat_ws + meeting_ws
