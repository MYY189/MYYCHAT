# MYYCHAT: complete deployment on PythonAnywhere + Netlify

**Backend (Django API)** runs on PythonAnywhere. **Frontend (React website)** runs on Netlify. Netlify forwards `/api/*` and `/media/*` to PythonAnywhere, so the browser only ever talks to one address.

```
Phone / PC ──► https://myy475855.netlify.app  (Netlify: the website)
                       │  /api/*  and  /media/*  (forwarded by netlify.toml)
                       ▼
               https://myy475855.pythonanywhere.com  (PythonAnywhere: Django API + SQLite)
```

Replace `myy475855` with your own PythonAnywhere username and Netlify site name if they differ.

**What works / what does not (free accounts)**
| Works | Does not work |
|---|---|
| Sign-in, chats, photos, voice notes, polls, notes, feed, groups, AI (if the provider is reachable), meetings list | Instant WebSocket delivery (the app falls back to refreshing every few seconds), live calls and live meeting video |

Postgres and Redis cannot be reached from a free PythonAnywhere account. Leave `DATABASE_URL` and `REDIS_URL` empty (the app then uses SQLite). For instant messages, calls and live meetings use `RENDER_DEPLOYMENT.md`.

---

## PART 1. GitHub
1. Push the project: `git add -A`, `git commit -m "Deploy"`, `git push`.
2. Check on github.com that `backend/`, `frontend/` and `docs/` are there and that **no `.env` file** is uploaded.

---

## PART 2. Backend on PythonAnywhere

### 2.1 Account and Python version
1. Sign up at pythonanywhere.com (free "Beginner" account). Your username becomes the address `USERNAME.pythonanywhere.com`.
2. **Decide one Python version and use it everywhere.** This guide uses **3.12**. The version you pick in the Web tab (step 2.5) and the version of the virtualenv (step 2.2) must be the same. A mismatch gives: *"This virtualenv seems to have the wrong Python version"*.

### 2.2 Get the code and create the virtualenv
Open **Consoles → Bash** and run:
```bash
cd ~
git clone https://github.com/MYY189/MYYCHAT1.git MYYCHAT      # use your own repo address
mkvirtualenv myy --python=python3.12
cd ~/MYYCHAT/backend
pip install -r requirements.txt
```
If the repo is private, use a personal access token in the URL: `https://MYY189:TOKEN@github.com/MYY189/MYYCHAT1.git`.

Check the folder: `ls ~/MYYCHAT/backend` must show `manage.py`. If the repo's top folder holds another folder (for example `MYYCHAT-Source-Code/backend`), use that longer path everywhere below.

### 2.3 The `.env` file
Open the **Files** tab → `/home/USERNAME/MYYCHAT/backend/` → type `.env` in "New file" → **Save** with this content (change the marked parts):
```
DEBUG=false
DJANGO_SECRET_KEY=PASTE_A_LONG_RANDOM_KEY
ALLOWED_HOSTS=myy475855.pythonanywhere.com
CORS_ALLOWED_ORIGINS=https://myy475855.netlify.app
CSRF_TRUSTED_ORIGINS=https://myy475855.netlify.app,https://myy475855.pythonanywhere.com
SECURE_PROXY_SSL_HEADER=true
TRUST_X_FORWARDED_FOR=true
MEDIA_ROOT=/home/myy475855/MYYCHAT/backend/media

EMAIL_HOST=smtp.gmail.com
EMAIL_PORT=587
EMAIL_HOST_USER=you@gmail.com
EMAIL_HOST_PASSWORD=your16letterapppassword
DEFAULT_FROM_EMAIL=MYYCHAT <you@gmail.com>

SMS_BACKEND=console
PHONE_VERIFICATION_SKIP=true
PHONE_VERIFICATION_REQUIRED=false

DATABASE_URL=
REDIS_URL=
```
- Make a secret key: in the console run `python -c "import secrets;print(secrets.token_urlsafe(60))"`.
- Gmail App Password: Google Account → Security → 2-Step Verification on → App passwords → create one for "Mail".
- Optional lines (add only if you use them): `GOOGLE_CLIENT_ID`, `LLAMA_BASE_URL`, `LLAMA_API_KEY`, `LLAMA_MODEL`, `GEMINI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `TURN_URL`, `TURN_USERNAME`, `TURN_CREDENTIAL`.
- No spaces around `=` and no quotes.

### 2.4 Prepare the database and files
In the Bash console:
```bash
workon myy
cd ~/MYYCHAT/backend
python manage.py migrate
python manage.py collectstatic --noinput
mkdir -p media
python manage.py createsuperuser        # optional admin login
python manage.py check
```
`check` must say "System check identified no issues".

### 2.5 Create the web app
1. **Web** tab → **Add a new web app** → *Next* → **Manual configuration** → pick **Python 3.12** (the same version as in 2.2).
2. Under **Code**:
   - **Source code:** `/home/myy475855/MYYCHAT/backend`
   - **Working directory:** `/home/myy475855/MYYCHAT/backend`
3. Under **Virtualenv** enter: `/home/myy475855/.virtualenvs/myy`
4. Click the **WSGI configuration file** link and replace the whole content with:
   ```python
   import os, sys
   sys.path.insert(0, "/home/myy475855/MYYCHAT/backend")
   os.environ["DJANGO_SETTINGS_MODULE"] = "config.settings"
   from config.wsgi import application
   ```
   Save.
5. Under **Static files** add two rows:
   | URL | Directory |
   |---|---|
   | `/static/` | `/home/myy475855/MYYCHAT/backend/staticfiles` |
   | `/media/` | `/home/myy475855/MYYCHAT/backend/media` |
6. Turn **Force HTTPS** on.
7. Click the green **Reload** button.

### 2.6 Test the backend
Open `https://myy475855.pythonanywhere.com/api/health/`. It must show `{"status": "ok"}`.
Then open `https://myy475855.pythonanywhere.com/api/auth/config/` (this page uses the database). If it shows JSON, the backend is healthy. If it shows an error, read the **Error log** link on the Web tab.

### 2.7 Keep the app alive
Free PythonAnywhere web apps stop after a period unless you extend them. Open the **Web** tab every few months and click the **"Run until ... months from today"** button.

---

## PART 3. Frontend on Netlify

### 3.1 Check the forwarding file
Open `frontend/netlify.toml`. The two `to =` lines must use **your** PythonAnywhere address:
```
to = "https://myy475855.pythonanywhere.com/api/:splat"
to = "https://myy475855.pythonanywhere.com/media/:splat"
```
Do the same in `frontend/public/_redirects`. If you changed anything, `git push`.

### 3.2 Create the site
1. app.netlify.com → **Add new site → Import an existing project → GitHub** → choose your repo (allow Netlify to access it if it isn't listed).
2. Settings:
   | Field | Value |
   |---|---|
   | Base directory | `frontend` |
   | Build command | `npm run build` |
   | Publish directory | `dist` (or `frontend/dist`) |
3. Environment variables: **leave `VITE_WS_URL` unset** (PythonAnywhere has no WebSockets). Add `VITE_GIPHY_API_KEY` only if you want GIF search.
4. **Deploy site** (about 2 to 3 minutes).
5. **Site configuration → Change site name** → `myy475855` to get `https://myy475855.netlify.app`.

### 3.3 Tell the backend the final website address
In the PythonAnywhere `.env`, `CORS_ALLOWED_ORIGINS` and `CSRF_TRUSTED_ORIGINS` must hold exactly the Netlify address (with `https://`, no trailing slash). Press **Reload** after any change.

---

## PART 4. Final test
- [ ] `https://myy475855.netlify.app` shows the login page
- [ ] `https://myy475855.netlify.app/api/health/` shows `ok` (proves Netlify reaches PythonAnywhere)
- [ ] Refreshing on `/chats` does not give "Page not found"
- [ ] The sign-in code email arrives (check spam)
- [ ] A second account in another browser can find the first by email, and a message arrives after a refresh

## Updating later
- **Website:** `git push`; Netlify rebuilds by itself. On phones do a hard refresh (or clear the site data) to drop the old cached version.
- **Backend:** in the Bash console:
  ```bash
  workon myy && cd ~/MYYCHAT && git pull
  cd backend && pip install -r requirements.txt
  python manage.py migrate && python manage.py collectstatic --noinput
  ```
  then **Reload** on the Web tab.

## Troubleshooting
| Problem | Fix |
|---|---|
| "Request failed" on the login page | Open `/api/health/` on the Netlify address. If it fails but the PythonAnywhere address works, `netlify.toml` / `_redirects` has the wrong address, or Netlify's Base directory is not `frontend`. If both fail, read the PythonAnywhere **Error log**. |
| `/api/health/` works but sign-in says "Request failed" | The database call fails: make sure `DATABASE_URL=` and `REDIS_URL=` are empty, run `migrate`, **Reload**. |
| "wrong Python version" | The Web tab version and the virtualenv version must match (see 2.1). |
| `DisallowedHost` | `ALLOWED_HOSTS` must be exactly `myy475855.pythonanywhere.com` (no `https://`). |
| 403 or CSRF error | Fix `CORS_ALLOWED_ORIGINS` and `CSRF_TRUSTED_ORIGINS`. |
| `ModuleNotFoundError` | `workon myy`, then `pip install -r requirements.txt`, then Reload. |
| Sign-in code does not arrive | Wrong Gmail App Password, or `EMAIL_HOST_USER` empty. Test with `python manage.py check_apis`. |
| AI answers fail | Run `python manage.py check_apis`. A free account can only reach some outside sites. |
| Changes do not show | You forgot **Reload** (backend) or the browser cache is old (website). |
| Images show broken | The `/media/` row is missing in the Static files table. |
