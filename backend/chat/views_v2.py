"""REST endpoints for the V2 features (see API_CONTRACT.md, V2.1-V2.10)."""
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from . import features, services


def _data(request):
    return request.data if isinstance(request.data, dict) else {}


class WriteView(APIView):
    """Non-GET requests use the existing "write" throttle scope."""

    throttle_scope = "write"

    def get_throttles(self):
        if self.request.method in ("GET", "HEAD", "OPTIONS"):
            return []
        return [ScopedRateThrottle()]


class ReactionView(WriteView):
    def put(self, request, pk):
        result, events = features.set_reaction(request.user, pk, _data(request))
        services.dispatch(events)
        return Response(result)


class ThreadView(WriteView):
    def get(self, request, pk):
        return Response(features.thread(request.user, pk, request.query_params))


class PinView(WriteView):
    def put(self, request, pk):
        result, events = features.set_pin(request.user, pk, _data(request))
        services.dispatch(events)
        return Response(result)


class PinsListView(WriteView):
    def get(self, request, pk):
        return Response(features.list_pins(request.user, pk))


class BookmarkView(WriteView):
    def put(self, request, pk):
        result, events = features.set_bookmark(request.user, pk, _data(request))
        services.dispatch(events)
        return Response(result)


class BookmarksListView(WriteView):
    def get(self, request):
        return Response(features.list_bookmarks(request.user, request.query_params))


class VoteView(WriteView):
    def put(self, request, pk):
        result, events = features.vote_poll(request.user, pk, _data(request))
        services.dispatch(events)
        return Response(result)


class PollCloseView(WriteView):
    def post(self, request, pk):
        result, events = features.close_poll(request.user, pk)
        services.dispatch(events)
        return Response(result)


class AnnouncementsView(WriteView):
    def get(self, request, pk):
        return Response(features.list_announcements(request.user, pk, request.query_params))


class FolderListView(WriteView):
    def get(self, request):
        return Response(features.folders_json(request.user))

    def post(self, request):
        result, events = features.create_folder(request.user, _data(request))
        services.dispatch(events)
        return Response(result, status=201)


class FolderDetailView(WriteView):
    def patch(self, request, pk):
        result, events = features.update_folder(request.user, pk, _data(request))
        services.dispatch(events)
        return Response(result)

    def delete(self, request, pk):
        services.dispatch(features.delete_folder(request.user, pk))
        return Response(status=204)


class ReminderListView(WriteView):
    def get(self, request):
        return Response(features.list_reminders(request.user, request.query_params))

    def post(self, request):
        result, events = features.create_reminder(request.user, _data(request))
        services.dispatch(events)
        return Response(result, status=201)


class ReminderDetailView(WriteView):
    def delete(self, request, pk):
        services.dispatch(features.delete_reminder(request.user, pk))
        return Response(status=204)


class ReminderSnoozeView(WriteView):
    def post(self, request, pk):
        result, events = features.snooze_reminder(request.user, pk, _data(request))
        services.dispatch(events)
        return Response(result)


class SearchView(APIView):
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "search"

    def get(self, request):
        return Response(features.search_messages(request.user, request.query_params))
