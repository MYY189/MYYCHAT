from rest_framework.views import exception_handler


def api_exception_handler(exc, context):
    response = exception_handler(exc, context)
    extra = getattr(exc, "extra", None)
    if response is not None and extra and isinstance(response.data, dict):
        response.data.update(extra)
    if response is not None and getattr(exc, "status_code", None) == 429 and "retry_after" not in (response.data or {}):
        wait = getattr(exc, "wait", None)
        if wait is not None and isinstance(response.data, dict):
            response.data["retry_after"] = int(wait)
    return response
