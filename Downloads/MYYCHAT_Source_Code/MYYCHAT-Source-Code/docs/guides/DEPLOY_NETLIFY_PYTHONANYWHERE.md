# Deploy MYY: backend on PythonAnywhere, website on Netlify

Your addresses
- Backend (API): https://myy475855.pythonanywhere.com
- Website: https://myy475855.netlify.app

Netlify forwards `/api/*` and `/media/*` to PythonAnywhere (see `frontend/netlify.toml`), so the browser only talks to the Netlify address.

**What works on this combination:** sign-in, contacts, search, sending and loading messages, notes, AI assistant, feed, communities (after reload), notifications list, settings.
**What does not work:** PythonAnywhere has no WebSockets, so there is no instant delivery, typing, online status, calls, live meetings or live location updates. For those, run the backend on a host with ASGI/WebSockets (see DEPLOYMENT.md, "Full version").

## Part 1: Backend on PythonAnywhere
1. Open a **Bash console**. Upload the project (zip upload in the Files tab, then `unzip MYY_project.zip`), or `git clone` your repository. Assume it is in `~/MYYCHAT`.
2. Create the environment and install:
   ```bash
   mkvirtualenv myy --python=python3.13
   cd ~/MYYCHAT/backend
   pip install -r requirements.txt
   ```
3. Create `~/MYYCHAT/backend/.env` (copy `.env.full.example`, then edit) with at least:
   ```
   DEBUG=false
   DJANGO_SECRET_KEY=<long random string>
   ALLOWED_HOSTS=myy475855.pythonanywhere.com
   CORS_ALLOWED_ORIGINS=https://myy475855.netlify.app
   CSRF_TRUSTED_ORIGINS=https://myy475855.netlify.app,https://myy475855.pythonanywhere.com
   SECURE_PROXY_SSL_HEADER=true
   TRUST_X_FORWARDED_FOR=true
   MEDIA_ROOT=/home/myy475855/MYYCHAT/backend/media
   EMAIL_HOST=smtp.gmail.com
   EMAIL_HOST_USER=you@gmail.com
   EMAIL_HOST_PASSWORD=<Gmail app password>
   DEFAULT_FROM_EMAIL=MYY <you@gmail.com>
   SMS_BACKEND=textbee
   TEXTBEE_API_KEY=<key>
   PHONE_VERIFICATION_REQUIRED=true
   ```
   (If your PythonAnywhere username is not `myy475855`, change the `/home/...` path.)
4. Prepare the database:
   ```bash
   workon myy
   cd ~/MYYCHAT/backend
   python manage.py migrate
   python manage.py collectstatic --noinput
   python manage.py createsuperuser
   mkdir -p media
   python manage.py check_apis
   ```
5. **Web** tab, Add a new web app, Manual configuration (same Python version). Set:
   - Source code and Working directory: `/home/myy475855/MYYCHAT/backend`
   - Virtualenv: `/home/myy475855/.virtualenvs/myy`
6. Open the **WSGI configuration file** and replace everything with:
   ```python
   import os, sys
   path = "/home/myy475855/MYYCHAT/backend"
   if path not in sys.path:
       sys.path.insert(0, path)
   os.environ["DJANGO_SETTINGS_MODULE"] = "config.settings"
   from config.wsgi import application
   ```
   (The settings file reads `backend/.env` by itself.)
7. Static files rows: `/static/` -> `/home/myy475855/MYYCHAT/backend/staticfiles` and `/media/` -> `/home/myy475855/MYYCHAT/backend/media`.
8. Turn on **Force HTTPS**, press **Reload**, then open https://myy475855.pythonanywhere.com/api/health/ . It should show `{"status": "ok"}`.

### Free-account warnings
- Free accounts can only reach whitelisted sites. `smtp.gmail.com` works; SMS providers (Twilio, Textbelt, TextBee) are blocked unless you have a paid plan. Keep `PHONE_VERIFICATION_SKIP=true` (the default) so people can finish sign-up without a phone code.
- Extend the free web app every ~3 months with the button on the Web tab.
- Back up `db.sqlite3` and `media/` before deleting anything.

## Part 2: Website on Netlify
1. Put the whole project on GitHub (folders `frontend/` and `backend/`). Do not upload `.env`.
2. Netlify: Add new site, Import an existing project, pick the repository.
3. Build settings:
   - Base directory: `frontend`
   - Build command: `npm run build`
   - Publish directory: `dist`
   (They are also in `frontend/netlify.toml`.)
4. Optional environment variable: `VITE_GIPHY_API_KEY` for GIF search. Do not set `VITE_WS_URL` on this setup.
5. Deploy. If your site name is `myy475855`, the address is https://myy475855.netlify.app (Site settings > Change site name).
6. Open the site, sign in with your real email, and read the code from your inbox.

### Without GitHub (manual upload)
No `.env.production` and no `VITE_API_URL` are needed: the site talks to `/api` on its own address and Netlify forwards it to PythonAnywhere.
1. Unzip the project, then in a terminal: `cd MYYCHAT/frontend && npm install && npm run build`.
2. Netlify: **Add new site, Deploy manually**, and drag the **`dist`** folder onto the page. The build already contains `_redirects` (API proxy and page routing) and `_headers` (security headers), copied from `frontend/public/`.
3. To update the site later, rebuild and drag the new `dist` onto the **Deploys** tab.
4. Or with the CLI: `npm i -g netlify-cli`, `netlify deploy --prod --dir=dist`.

If you change the PythonAnywhere address, edit `frontend/public/_redirects` and the `connect-src` entries in `frontend/public/_headers` (and `netlify.toml`) before building.

## Part 3: Backend without GitHub (upload the zip)
1. PythonAnywhere **Files** tab: upload `MYY_project.zip` to `/home/YOUR-USERNAME/`.
2. **Bash** console:
   ```
   cd ~ && unzip -o MYY_project.zip
   workon myy || mkvirtualenv myy --python=python3.13
   cd MYYCHAT/backend
   pip install -r requirements.txt
   python manage.py migrate
   python manage.py collectstatic --noinput
   ```
3. Create `MYYCHAT/backend/.env` from `.env.pythonanywhere.example` (the zip never contains your real `.env`).
4. **Web** tab: check the source folder, virtualenv and WSGI file, then click **Reload**.
5. To update later: upload the new zip, run `unzip -o` again (your `.env`, `db.sqlite3` and `media/` are kept because they are not in the zip), run `migrate`, and click **Reload**.

## Troubleshooting
| Problem | Fix |
|---|---|
| Blank page or 404 when you reload a page | The `/*` rule is missing; check `netlify.toml` or `_redirects`. |
| "Network error" or 400 on sign-in | `ALLOWED_HOSTS`, `CORS_ALLOWED_ORIGINS` or `CSRF_TRUSTED_ORIGINS` is wrong; they must match exactly, with `https://` and no trailing slash. Reload the web app after editing `.env`. |
| 502 or 504 on `/api/...` | PythonAnywhere app crashed or timed out; read the **error log** on the Web tab. |
| Sign-in code never arrives | Check Gmail app password and the error log; run `python manage.py check_apis --send-email`. |
| SMS never arrives | TextBee key, or the free-account whitelist (see above). |
| Large video upload fails | Netlify limits proxied request sizes; use the full version with direct API uploads. |
| "Connecting..." for ever, calls fail | Expected: PythonAnywhere has no WebSockets. |
| Google sign-in error `origin_mismatch` | Add https://myy475855.netlify.app to Authorized JavaScript origins. |
