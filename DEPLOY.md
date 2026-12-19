# MYYCHAT: complete deployment guide

**Backend:** https://myy475855.pythonanywhere.com  (PythonAnywhere, folder `backend/`)
**Frontend:** https://myy475855.netlify.app  (Netlify, ready build in `netlify-dist-ready/`)

Names used below (keep them exactly, so every path matches):

| Item | Value |
|---|---|
| App name | MYYCHAT |
| PythonAnywhere username | `myy475855` |
| Project folder on the server | `~/MYYCHAT` |
| Virtualenv | `myenv` (Python 3.13) |
| Netlify site | `myy475855` |

## What is in this zip

| Path | Use |
|---|---|
| `backend/` | Django API for PythonAnywhere |
| `backend/.env.template` | Settings file, already filled with your two addresses |
| `pythonanywhere_wsgi.py` | Paste into the Web tab's WSGI file |
| `netlify-dist-ready/` | Finished website, drag into Netlify |
| `frontend/` | Website source, only if you deploy from GitHub |

## Free-plan limits (read once)
- Free PythonAnywhere blocks Neon (Postgres) and Upstash (Redis). Keep `DATABASE_URL=` and `REDIS_URL=` **empty**. The app then uses SQLite and in-memory cache.
- No WebSockets on free PythonAnywhere: messages show after a refresh; live calls need a host with WebSockets.
- The free web app expires after 3 months. Open the Web tab and click **Run until 3 months from today**.

---

## PART 1. Backend on PythonAnywhere

### Step 1. Upload and unzip
1. Log in to PythonAnywhere as `myy475855`.
2. **Files** tab → go to `/home/myy475855` → **Upload a file** → choose `MYYCHAT_Deploy.zip`.
3. Open a **Bash console** and run:
   ```bash
   cd ~
   rm -rf MYYCHAT
   unzip MYYCHAT_Deploy.zip
   mv MYYCHAT-Deploy MYYCHAT
   ls ~/MYYCHAT/backend/manage.py
   ```
   The last command must print `manage.py`.

### Step 2. Virtualenv and packages
```bash
rmvirtualenv myenv 2>/dev/null
mkvirtualenv myenv --python=python3.13
cd ~/MYYCHAT/backend
pip install --upgrade pip
pip install -r requirements.txt
```

### Step 3. Settings file (`.env`)
```bash
cd ~/MYYCHAT/backend
cp .env.template .env
python -c "import secrets;print(secrets.token_urlsafe(60))"
nano .env
```
In `nano`:
1. Replace `PASTE-A-LONG-RANDOM-KEY` with the key printed above.
2. Fill `EMAIL_HOST_USER` and `EMAIL_HOST_PASSWORD` (a 16-letter Gmail App Password; Google Account → Security → 2-Step Verification → App passwords).
3. Leave `DATABASE_URL=` and `REDIS_URL=` empty.
4. Save: `Ctrl+O`, `Enter`, `Ctrl+X`.

### Step 4. Database and files
```bash
workon myenv
cd ~/MYYCHAT/backend
python manage.py migrate
python manage.py collectstatic --noinput
mkdir -p media
python manage.py check
```
The last line must say `System check identified no issues`.

### Step 5. Web tab
1. **Web → Add a new web app → Manual configuration → Python 3.13.**
2. Set these three fields:
   - **Source code:** `/home/myy475855/MYYCHAT/backend`
   - **Working directory:** `/home/myy475855/MYYCHAT/backend`
   - **Virtualenv:** `/home/myy475855/.virtualenvs/myenv`
3. Click the **WSGI configuration file** link. Delete everything and paste the content of `pythonanywhere_wsgi.py`:
   ```python
   import os
   import sys

   path = "/home/myy475855/MYYCHAT/backend"
   if path not in sys.path:
       sys.path.insert(0, path)

   os.environ["DJANGO_SETTINGS_MODULE"] = "config.settings"

   from django.core.wsgi import get_wsgi_application
   application = get_wsgi_application()
   ```
   Click **Save**.
4. **Static files** table: exactly two rows.

   | URL | Directory |
   |---|---|
   | `/static/` | `/home/myy475855/MYYCHAT/backend/staticfiles` |
   | `/media/` | `/home/myy475855/MYYCHAT/backend/media` |

   Do **not** add an `/api/` row. It hides the API and causes "Request failed".
5. Click **Reload**.

### Step 6. Test the backend
Open `https://myy475855.pythonanywhere.com/api/health/`. It must show `{"status": "ok"}`.

---

## PART 2. Frontend on Netlify

### Option A. Drag and drop (easiest)
1. On your PC unzip `MYYCHAT_Deploy.zip`.
2. Netlify → **Sites → Add new site → Deploy manually**.
3. Drag the folder **`netlify-dist-ready`** into the box.
4. Netlify → **Site configuration → Change site name** → `myy475855`, so the address is `https://myy475855.netlify.app`.

The folder holds `_redirects`, which forwards `/api/*` and `/media/*` to `https://myy475855.pythonanywhere.com`. Check that the file is there after upload (Deploys → open the deploy → Deploy summary).

### Option B. From GitHub
1. Push the unzipped `MYYCHAT-Deploy` folder to your GitHub repository.
2. Netlify → **Add new site → Import from GitHub** → choose the repository.
3. **Base directory:** `frontend` · **Build command:** `npm run build` · **Publish directory:** `dist` · **Environment variable:** `NODE_VERSION=20`
4. **Deploy.** After any later change use **Deploys → Trigger deploy → Clear cache and deploy site**.

---

## PART 3. Final checks
1. `https://myy475855.pythonanywhere.com/api/health/` shows `ok`.
2. `https://myy475855.netlify.app/api/health/` shows `ok` (this proves the forwarding works).
3. Open `https://myy475855.netlify.app` in a **private tab**. The title must read **MYYCHAT**.
4. Register with your email, enter the code you receive, and send a test message.

---

## PART 4. Updating later
Upload the new zip and repeat Step 1, but keep your `.env` and `db.sqlite3` first:
```bash
cp ~/MYYCHAT/backend/.env ~/env.backup
cp ~/MYYCHAT/backend/db.sqlite3 ~/db.backup 2>/dev/null
```
Then unzip, copy `~/env.backup` back to `~/MYYCHAT/backend/.env` (and the database), run `pip install -r requirements.txt`, `migrate`, `collectstatic`, and click **Reload**.

---

## PART 5. Troubleshooting

| What you see | Cause | Fix |
|---|---|---|
| "Request failed" on login | API error or Netlify not forwarding | Test both `/api/health/` addresses in Part 3 |
| `502-backend` page | App failed to start | In the console run `python manage.py check` and read the last lines; check the WSGI path and virtualenv name |
| `Connection refused ... neon.tech` | `DATABASE_URL` is set | Make it empty, run `migrate`, Reload |
| `Connection refused ... upstash.io` | `REDIS_URL` is set | Make it empty, Reload |
| "wrong Python version" | Web tab and virtualenv differ | Make both 3.13 |
| `DisallowedHost` | A domain is missing in `ALLOWED_HOSTS` | Add both domains in `.env`, Reload |
| Old name or old design shows | Cached copy | Clear site data (F12 → Application), use a private tab, redeploy with "Clear cache" |
| No sign-in email | Wrong App Password | Create a new 16-letter App Password |
| Changed `.env` but nothing changes | Reload missing | Click **Reload** in the Web tab |

The Error log keeps old entries. Only lines newer than your last Reload matter, and its times are UTC (5 hours behind Pakistan time).
