# Deploying MYY on Vercel and PythonAnywhere

**Layout:** the React app goes on **Vercel** (static hosting). The Django API goes on **PythonAnywhere**. Vercel forwards `/api/*` and `/media/*` to PythonAnywhere, so the browser only ever talks to one address and no cookie or CORS tricks are needed.

```
Browser ──► https://myy.vercel.app ──┬─ pages, JS, CSS (Vercel)
                                     ├─ /api/*   ─► https://NAME.pythonanywhere.com/api/*
                                     └─ /media/* ─► https://NAME.pythonanywhere.com/media/*
```

## Read this first: what works and what does not

PythonAnywhere runs Python through **WSGI only. It does not support WebSockets**, on free or paid plans. Vercel cannot proxy WebSockets either. MYY uses WebSockets for live features, so on this combination:

| Works | Does not work |
|---|---|
| Sign-in (captcha + email code), contacts and search, sending and loading messages, photos/files/polls/locations (after you reload or reopen the chat), notes, AI assistant, QR safety code, meeting list, admin panel | Instant message delivery, typing, online status, **voice/video calls, meetings (live), captions, breakout rooms, host controls, whiteboard sync** |

This is fine for a lab demo of the REST side (login, contacts, encryption, notes, AI). For **everything**, use the "Full version" section at the end: it keeps Vercel for the website and moves only the backend to a host that supports ASGI.

---

## Part 1: Backend on PythonAnywhere

### 1. Account and files
1. Create an account at pythonanywhere.com (a free "Beginner" account is enough to demo). Your site will be `https://YOURNAME.pythonanywhere.com`.
2. Zip the project folder on your computer **without** `node_modules`, `db.sqlite3` and `frontend/dist`.
3. **Files** tab → upload the zip to your home folder.
4. Open a **Bash console** and run:
   ```bash
   cd ~ && unzip myy.zip -d myy        # adjust to your zip name
   ls ~/myy/backend/manage.py          # should exist; if it is inside another folder, move it up
   ```
   (Or `git clone` your GitHub repository instead.)

### 2. Virtualenv and packages
```bash
mkvirtualenv myy --python=python3.12     # use any version PythonAnywhere offers from 3.10 upward
cd ~/myy/backend
pip install -r requirements.txt
```
The Redis and Daphne packages install but are simply unused here.

### 3. Settings (environment variables)
The app reads everything from environment variables. Copy `backend/.env.pythonanywhere.example` and fill it in:

| Variable | Value |
|---|---|
| `DEBUG` | `false` |
| `DJANGO_SECRET_KEY` | a long random string. Make one with `python -c "import secrets;print(secrets.token_urlsafe(60))"` |
| `ALLOWED_HOSTS` | `YOURNAME.pythonanywhere.com` |
| `CORS_ALLOWED_ORIGINS` | `https://YOUR-APP.vercel.app` |
| `CSRF_TRUSTED_ORIGINS` | `https://YOUR-APP.vercel.app,https://YOURNAME.pythonanywhere.com` |
| `SECURE_PROXY_SSL_HEADER` | `true` |
| `TRUST_X_FORWARDED_FOR` | `true` |
| `MEDIA_ROOT` | `/home/YOURNAME/myy/backend/media` |
| `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_HOST_USER`, `EMAIL_HOST_PASSWORD`, `DEFAULT_FROM_EMAIL` | your SMTP details. With Gmail, turn on 2-step verification and create an **App Password**. Without `EMAIL_HOST` the sign-in code is only printed to a log, so nobody can sign in. |
| `SMS_BACKEND=textbee`, `TEXTBEE_API_KEY`, `TEXTBEE_DEVICE_ID` | text message codes through your own Android phone (see `API_SETUP.md`). Alternative: `SMS_BACKEND`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` (or `TWILIO_MESSAGING_SERVICE_SID`) | text message codes for the required phone number. Create a Twilio account and use `SMS_BACKEND=twilio`. Without it nobody can finish sign-up; for a demo without SMS set `PHONE_VERIFICATION_REQUIRED=false`. On a free PythonAnywhere account check that api.twilio.com is on the allowed list. |
| `MAX_DEVICES` | optional, devices signed in at once (default `3`) |
| `GOOGLE_CLIENT_ID` | optional, enables Google sign-in and the **Google Drive key backup** (enable the Drive API and add your Vercel address as an authorized JavaScript origin) |
| `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` / `GEMINI_API_KEY` | optional, for the AI assistant |

You will paste these into the WSGI file in step 5.

### 4. Database, static files, admin user
```bash
cd ~/myy/backend
export $(grep -v '^#' .env.pythonanywhere | xargs)    # only if you saved the values in a file named .env.pythonanywhere
python manage.py migrate
python manage.py collectstatic --noinput
python manage.py createsuperuser
mkdir -p media
```
SQLite is used automatically (no `DATABASE_URL`). To use PostgreSQL later, set `DATABASE_URL`.

### 5. Create the web app
1. **Web** tab → **Add a new web app** → *Manual configuration* → choose the same Python version.
2. Fill in:
   - **Source code:** `/home/YOURNAME/myy/backend`
   - **Working directory:** `/home/YOURNAME/myy/backend`
   - **Virtualenv:** `/home/YOURNAME/.virtualenvs/myy`
3. Click the **WSGI configuration file** link and replace everything with:
   ```python
   import os, sys

   path = "/home/YOURNAME/myy/backend"
   if path not in sys.path:
       sys.path.insert(0, path)

   # --- environment variables (see the table above) ---
   os.environ["DEBUG"] = "false"
   os.environ["DJANGO_SECRET_KEY"] = "PASTE-YOUR-LONG-RANDOM-STRING"
   os.environ["ALLOWED_HOSTS"] = "YOURNAME.pythonanywhere.com"
   os.environ["CORS_ALLOWED_ORIGINS"] = "https://YOUR-APP.vercel.app"
   os.environ["CSRF_TRUSTED_ORIGINS"] = "https://YOUR-APP.vercel.app,https://YOURNAME.pythonanywhere.com"
   os.environ["SECURE_PROXY_SSL_HEADER"] = "true"
   os.environ["TRUST_X_FORWARDED_FOR"] = "true"
   os.environ["MEDIA_ROOT"] = "/home/YOURNAME/myy/backend/media"
   os.environ["EMAIL_HOST"] = "smtp.gmail.com"
   os.environ["EMAIL_HOST_USER"] = "you@gmail.com"
   os.environ["EMAIL_HOST_PASSWORD"] = "your-app-password"
   os.environ["DEFAULT_FROM_EMAIL"] = "MYY <you@gmail.com>"
   # os.environ["ANTHROPIC_API_KEY"] = "..."

   os.environ["DJANGO_SETTINGS_MODULE"] = "config.settings"
   from config.wsgi import application
   ```
4. In **Static files** add two rows:
   | URL | Directory |
   |---|---|
   | `/static/` | `/home/YOURNAME/myy/backend/staticfiles` |
   | `/media/` | `/home/YOURNAME/myy/backend/media` |
5. Turn on **Force HTTPS**, then press the green **Reload** button.
6. Check `https://YOURNAME.pythonanywhere.com/api/health/`: it should show `{"status": "ok"}`.

### Free-account notes
- A free web app must be **extended** (button on the Web tab) before it expires, about every 3 months.
- The free plan allows outgoing connections only to a whitelist of sites. If the AI assistant or email fails, check the whitelist; paid plans have unrestricted access.
- Free accounts get little CPU and one web worker. That is fine for a demo.
- Uploaded files (`media/`) and `db.sqlite3` live on PythonAnywhere's disk. Download backups before you delete anything.

---

## Part 2: Frontend on Vercel

1. Put the project on **GitHub** (the whole repository, with `frontend/` and `backend/`).
2. Open `frontend/vercel.json` and replace both `YOUR-BACKEND-HOST` with `YOURNAME.pythonanywhere.com` (no `https://`, it is already in the text). Commit and push.
3. On vercel.com: **Add New → Project** → import the repository.
4. Settings on the import screen:
   - **Root Directory:** `frontend`
   - **Framework Preset:** Vite (build `npm run build`, output `dist`; these are already in `vercel.json`)
   - **Environment variables (optional):** `VITE_GIPHY_API_KEY` for GIF search. `VITE_WS_URL` is used only in the full version below.
5. **Deploy.** You get `https://YOUR-APP.vercel.app` (or your own domain).
6. Go back to PythonAnywhere and make sure `CORS_ALLOWED_ORIGINS` and `CSRF_TRUSTED_ORIGINS` contain exactly that Vercel address, then **Reload**.
7. Open the Vercel address, sign up with a real email, and receive the code.

**Uploads:** Vercel limits request sizes when it proxies. Small photos, voice notes and avatars should work, but a 25 MB video upload may be refused. Test one. If it fails, use the full version below, which can send uploads straight to the API host.

---

## Full version: every feature (recommended for the final demo)

Keep the website on Vercel and run the backend on a host that supports ASGI/WebSockets and Redis (Render, Railway, Fly.io, a VPS, or any Docker host). The repository already contains `backend/Dockerfile`, `docker-compose.yml` and `docker-entrypoint.sh` (it runs migrations and starts Daphne).

1. Deploy `backend/` from its Dockerfile, with a **PostgreSQL** database (`DATABASE_URL`) and **Redis** (`REDIS_URL`). Add a persistent disk or object storage for `MEDIA_ROOT`.
2. Set the same variables as in Part 1, with these differences:
   - `ALLOWED_HOSTS=api.yourdomain.com,YOUR-APP.vercel.app` (the Vercel host must be listed because the WebSocket origin check uses this list)
   - `CORS_ALLOWED_ORIGINS` and `CSRF_TRUSTED_ORIGINS` = your Vercel address
3. In `frontend/vercel.json` point the rewrites to the new API host.
4. In Vercel add the environment variable `VITE_WS_URL=wss://api.yourdomain.com` and redeploy. The browser then opens live connections directly to the backend.
5. **Calls across different networks need a TURN server.** Set `TURN_URL`, `TURN_USERNAME`, `TURN_CREDENTIAL` on the backend (a free tier from a TURN provider works). Without it, calls usually work on the same Wi-Fi only.
6. Camera, microphone and screen sharing need **HTTPS**. Vercel and the API host both provide it.

---

## Large meetings (up to 50 people)

Meetings take up to 50 people. Eight people at a time are on stage (they send video); everyone else listens and watches, and the host can bring people on stage. Calls are peer to peer, so each stage member uploads their video to every viewer: plan for roughly 1 to 2 Mbit/s of upload per viewer, and use a TURN server (see above) or many people will fail to connect. For bigger webinars, add a media server (SFU) later.

---

## Installing the app on a phone or PC

Once the site is on https (Vercel gives you that), open it in Chrome or Edge and use the install icon in the address bar (Android Chrome: menu, *Install app*; iPhone Safari: Share, *Add to Home Screen*). Settings has an "Install the app" card with the same steps. After you deploy a new version, the installed app picks it up the next time it is opened online.

---

## Checklist

- [ ] `/api/health/` on the backend shows `ok`
- [ ] Vercel site loads, refreshing on `/chats` does not give a 404
- [ ] Captcha shows, the email code arrives, sign-in works
- [ ] A second account can be found by email and messaged
- [ ] (Full version) message arrives instantly; a call connects; a meeting shows two people

## Troubleshooting

| Symptom | Fix |
|---|---|
| Sign-in code never arrives | `EMAIL_HOST` not set or wrong App Password. On PythonAnywhere, check the **error log** (Web tab). |
| `DisallowedHost` / 400 | Add the host to `ALLOWED_HOSTS`. |
| 403 on a POST | Add the Vercel address to `CSRF_TRUSTED_ORIGINS`, reload the backend. |
| 500 on the API | Web tab → **Error log**. Usually a missing environment variable or `migrate` not run. |
| Images or voice notes do not load | The `/media/` static row is missing or `MEDIA_ROOT` differs from the folder. |
| Blank page after deploy | The Vercel **Root Directory** must be `frontend`. |
| "Connecting…" forever, calls fail | Expected on PythonAnywhere (no WebSockets). Use the full version. |
| API calls return Vercel 404 | `YOUR-BACKEND-HOST` in `vercel.json` was not replaced. |

> Netlify instead of Vercel: see `DEPLOY_NETLIFY_PYTHONANYWHERE.md` and `frontend/netlify.toml`.
