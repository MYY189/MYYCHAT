"""WSGI entry point for hosts that cannot run ASGI/WebSockets (for example PythonAnywhere).
REST API, sign-in, notes, AI and admin work; live updates, calls and meetings do not (they need WebSockets)."""
import os

from django.core.wsgi import get_wsgi_application

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
application = get_wsgi_application()
