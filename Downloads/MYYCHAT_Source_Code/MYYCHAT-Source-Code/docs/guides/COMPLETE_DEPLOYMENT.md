# MYYCHAT: Complete Deployment Guide

Two ways to put MYYCHAT online. Pick one.

| | **Track A: Demo** | **Track B: Full (recommended for the final demo)** |
|---|---|---|
| Website | Netlify | Netlify |
| API | PythonAnywhere (free) | Render (free Docker web service) |
| Database | SQLite | PostgreSQL on Neon (free) |
| Redis | none (in-memory) | Upstash (free) |
| Instant messages, calls, live meetings | **No** (PythonAnywhere has no WebSockets) | **Yes** |
| Cost | $0 | $0 (free tiers sleep when idle) |
| Time | 30 min | 60 min |

> Free-tier limits and menu names change. Check each provider's page if a screen looks different. This guide was written from the project's code and the providers' public documentation, not tested against your accounts.

---

## Part 0: Before you start (both tracks)

1. **GitHub:** push the project so each host can read it. Make sure `.env` is **not** uploaded.
   ```bash
   cd MYYCHAT-Source-Code
   git add -A && git commit -m "Deploy" && git push
   ```
2. **Secret key** (used later): `python -c "import secrets;print(secrets.token_urlsafe(60))"`
3. **Gmail App Password** (for the sign-in code email): Google Account → Security → turn on 2-Step Verification → App passwords → create one for "Mail". It is 16 letters.
4. Have these ready: GitHub, Netlify, and (Track B) Render, Neon and Upstash accounts. Sign up with GitHub where offered.

---

## Track A: Netlify + PythonAnywhere (works today)

### A1. Backend on PythonAnywhere
1. **Files / Bash console:**
   ```bash
   cd ~ && git clone https://github.com/MYY189/MYYCHAT1.git MYYCHAT
   mkvirtualenv myy --python=python3.12
   cd ~/MYYCHAT/backend && pip install -r requirements.txt
   ```
2. Create `~/MYYCHAT/backend/.env` (use `.env.pythonanywhere.example` as the template):
   ```
   DEBUG=false
   DJANGO_SECRET_KEY=<your key>
   ALLOWED_HOSTS=myy475855.pythonanywhere.com
   CORS_ALLOWED_ORIGINS=https://myy475855.netlify.app
   CSRF_TRUSTED_ORIGINS=https://myy475855.netlify.app,https://myy475855.pythonanywhere.com
   SECURE_PROXY_SSL_HEADER=true
   TRUST_X_FORWARDED_FOR=true
   MEDIA_ROOT=/home/myy475855/MYYCHAT/backend/media
   EMAIL_HOST=smtp.gmail.com
   EMAIL_PORT=587
   EMAIL_HOST_USER=you@gmail.com
   EMAIL_HOST_PASSWORD=<app password>
   DEFAULT_FROM_EMAIL=MYYCHAT <you@gmail.com>
   SMS_BACKEND=console
   PHONE_VERIFICATION_SKIP=true
   DATABASE_URL=
   REDIS_URL=
   ```
   Keep `DATABASE_URL` and `REDIS_URL` **empty** on a free PythonAnywhere account: it cannot reach outside databases.
3. Prepare the app:
   ```bash
   workon myy && cd ~/MYYCHAT/backend
   python manage.py migrate
   python manage.py collectstatic --noinput
   python manage.py createsuperuser
   mkdir -p media
   ```
4. **Web** tab → *Add a new web app* → *Manual configuration* (same Python version). Set source code and working directory to `/home/myy475855/MYYCHAT/backend`, virtualenv to `/home/myy475855/.virtualenvs/myy`.
5. Open the **WSGI file**, replace everything with:
   ```python
   import os, sys
   sys.path.insert(0, "/home/myy475855/MYYCHAT/backend")
   os.environ["DJANGO_SETTINGS_MODULE"] = "config.settings"
   from config.wsgi import application
   ```
6. **Static files** rows: `/static/` → `/home/myy475855/MYYCHAT/backend/staticfiles` and `/media/` → `/home/myy475855/MYYCHAT/backend/media`.
7. Click **Reload**. Open `https://myy475855.pythonanywhere.com/api/health/`. It should say `ok`.

### A2. Website on Netlify
1. Netlify → **Add new site → Import from Git** → pick `MYY189/MYYCHAT1`.
2. Base directory `frontend`, build command `npm run build`, publish directory `dist` (also set in `frontend/netlify.toml`).
3. Deploy. In **Site settings → Change site name**, use `myy475855` to get `https://myy475855.netlify.app`.
4. `frontend/netlify.toml` already forwards `/api/*` and `/media/*` to PythonAnywhere.

### A3. Test
Open the Netlify site, sign up with your email, enter the code. Track A ends here. Instant delivery, calls and live meetings need Track B.

---

## Track B: Netlify + Render + Neon + Upstash (all features)

```
Browser ──► Netlify (website) ──┬─ /api, /media ─► Render (Docker: Django + Daphne)
        └── wss:// (live) ───────────────────────►        │
                                                          ├─► Neon (PostgreSQL)
                                                          └─► Upstash (Redis)
```

### B1. PostgreSQL on Neon
1. neon.com → create a project (pick the region nearest your users).
2. Copy the **connection string**. It looks like  
   `postgres://USER:PASSWORD@ep-xxxx.region.aws.neon.tech/neondb?sslmode=require`
3. Save it as `DATABASE_URL`.

### B2. Redis on Upstash
1. upstash.com → **Create database** (Redis), same region family if possible, TLS on.
2. In the **TCP / redis-cli** section (not REST) copy the endpoint and password. Build:  
   `rediss://default:PASSWORD@ENDPOINT:6379` (two `s`).
3. Save it as `REDIS_URL`. The REST token is not used.

### B3. API on Render
1. render.com → **New + → Web Service** → connect GitHub → pick `MYY189/MYYCHAT1`.
2. Settings:
   - **Root Directory:** `backend`
   - **Runtime / Language:** Docker (it uses `backend/Dockerfile`)
   - **Instance type:** Free
   - **Health Check Path:** `/api/health/`
3. **Environment variables** (Add each):

   | Name | Value |
   |---|---|
   | `PORT` | `8000` (the Dockerfile listens on 8000) |
   | `DEBUG` | `false` |
   | `DJANGO_SECRET_KEY` | your generated key |
   | `ALLOWED_HOSTS` | `YOUR-API.onrender.com,myy475855.netlify.app` (the Netlify host is needed for the WebSocket origin check) |
   | `CORS_ALLOWED_ORIGINS` | `https://myy475855.netlify.app` |
   | `CSRF_TRUSTED_ORIGINS` | `https://myy475855.netlify.app,https://YOUR-API.onrender.com` |
   | `SECURE_PROXY_SSL_HEADER` | `true` |
   | `TRUST_X_FORWARDED_FOR` | `true` |
   | `DATABASE_URL` | from Neon |
   | `REDIS_URL` | from Upstash |
   | `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_HOST_USER`, `EMAIL_HOST_PASSWORD`, `DEFAULT_FROM_EMAIL` | Gmail values (as in Track A) |
   | `SMS_BACKEND` / `PHONE_VERIFICATION_SKIP` | `console` / `true` for a demo |
   | `TURN_URL`, `TURN_USERNAME`, `TURN_CREDENTIAL` | see B6 |
   | `LLAMA_BASE_URL`, `LLAMA_API_KEY`, `LLAMA_MODEL` | optional AI, see B7 |

   Replace `YOUR-API` with the name Render gives you (shown at the top of the service page after creation; you may need to create the service first, then edit these two values and redeploy).
4. Click **Create Web Service**. The container runs `migrate` automatically (`docker-entrypoint.sh`) and starts Daphne.
5. When it is **Live**, open `https://YOUR-API.onrender.com/api/health/`. It should say `ok`.
6. Create the admin user: Render **Shell** tab (may need a paid plan) → `python manage.py createsuperuser`. Without shell access, skip it; it is not needed for normal use.

> **Free-plan behaviour:** the service sleeps after about 15 minutes without traffic, and the first request then takes up to a minute. The free disk is not permanent, so uploaded photos and voice notes are lost on each redeploy. A paid instance with a persistent disk, or object storage, fixes that.

### B4. Website on Netlify
1. Edit `frontend/netlify.toml` (two places) and push:
   - Redirects: replace `https://myy475855.pythonanywhere.com` with `https://YOUR-API.onrender.com` in the `/api/*` and `/media/*` rules.
   - **Content-Security-Policy → `connect-src`:** add `https://YOUR-API.onrender.com wss://YOUR-API.onrender.com`. Without this the browser blocks the live connection.
2. Also update `frontend/public/_redirects` the same way if you keep that file.
3. In Netlify → **Site configuration → Environment variables**, add:
   `VITE_WS_URL` = `wss://YOUR-API.onrender.com`
4. **Deploys → Trigger deploy → Clear cache and deploy site.**

### B5. Update the backend with the final addresses
If you created Render before knowing the final names, edit `ALLOWED_HOSTS`, `CORS_ALLOWED_ORIGINS` and `CSRF_TRUSTED_ORIGINS` on Render now and let it redeploy.

### B6. Calls across different networks (TURN)
Without a TURN server, calls work mostly on the same Wi-Fi. Get free TURN credentials (for example from a TURN provider's free tier such as Metered or Open Relay) and set `TURN_URL`, `TURN_USERNAME`, `TURN_CREDENTIAL` on Render.

### B7. Optional: AI assistant with Llama (Groq)
```
LLAMA_BASE_URL=https://api.groq.com/openai/v1
LLAMA_API_KEY=gsk_...
LLAMA_MODEL=llama-3.3-70b-versatile
```
Check the current model name on the Groq console. Other providers: Gemini (`GEMINI_API_KEY`), OpenAI (`OPENAI_API_KEY`).

### B8. Optional: Google sign-in
Create an OAuth Web client in Google Cloud Console, add `https://myy475855.netlify.app` as an authorized JavaScript origin, and set `GOOGLE_CLIENT_ID` on Render.

---

## Final test checklist
- [ ] `/api/health/` shows `ok` on the API host
- [ ] Website opens; refreshing on `/chats` does not give 404
- [ ] Captcha shows and the email code arrives; sign-in works
- [ ] A second account (other browser) finds the first by email
- [ ] (Track B) a message arrives instantly with no refresh
- [ ] (Track B) a voice call connects between two browsers
- [ ] (Track B) a meeting shows two people
- [ ] Postgres check: in the API shell, `python manage.py shell -c "from django.db import connection; print(connection.vendor)"` prints `postgresql`

## Keeping the free servers awake
Create a free monitor at uptimerobot.com for `https://YOUR-API.onrender.com/api/health/` every 5 minutes (also keeps Neon from sleeping as it is queried). Ping it manually a minute before a live demo.

## Updating after a code change
```bash
git add -A && git commit -m "Update" && git push
```
Netlify and Render rebuild automatically. On PythonAnywhere run `git pull`, `python manage.py migrate`, then **Reload**.

## Troubleshooting

| Problem | Fix |
|---|---|
| "Request failed" | Open the API's `/api/health/`. On Render check **Logs**; on PythonAnywhere check the **Error log**. |
| `DisallowedHost` | The host is missing in `ALLOWED_HOSTS` (no `https://`). |
| CORS or 403 on a POST | Check `CORS_ALLOWED_ORIGINS` and `CSRF_TRUSTED_ORIGINS` (with `https://`, no trailing slash). |
| "no open port detected" on Render | Add environment variable `PORT=8000`. |
| `connection timed out` to Neon or Upstash | Wrong URL, missing `?sslmode=require`, or a PythonAnywhere free account blocking the host (use Track B). |
| Live features stuck on "Connecting…" | `VITE_WS_URL` not set, CSP `connect-src` missing the `wss://` host, or the API host not in `ALLOWED_HOSTS`. |
| Very slow first load | Free servers are asleep. Wake them (see keep-awake). |
| Sign-in code never arrives | Wrong Gmail App Password, or `EMAIL_HOST` empty. |
| Images vanish after redeploy (Render free) | No persistent disk. Add one (paid) or use object storage. |
| Calls fail between different networks | Add a TURN server (B6). |
