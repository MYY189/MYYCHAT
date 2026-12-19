# Paste this whole file into the PythonAnywhere WSGI configuration file (Web tab).
import os
import sys

path = "/home/myy475855/MYYCHAT/backend"
if path not in sys.path:
    sys.path.insert(0, path)

os.environ["DJANGO_SETTINGS_MODULE"] = "config.settings"

from django.core.wsgi import get_wsgi_application
application = get_wsgi_application()
