# MYYCHAT on Render: complete guide (backend + frontend)

Yes, the whole project can run on Render: the **backend** as a Docker *Web Service* and the **frontend** as a *Static Site*. This gives instant messages, calls and live meetings (Render supports WebSockets).

```
Browser ──► Render Static Site (frontend, https://myychat-web.onrender.com)
              ├─ /api/*, /media/*  ─ rewrite ─►  Render Web Service (backend, Docker + Daphne)
              └─ wss:// live connection ───────►        │
                                                        ├─► PostgreSQL (Neon, free)
                                                        └─► Redis (Render Key Value or Upstash, free)
```

> Facts below come from Render's public documentation (checked Dec 2026) and the project code. Menus and limits change; I have not run this against your account.

## Free-plan limits you must know
| Limit | Effect |
|---|---|
| Web service sleeps after 15 min without traffic | First request after a pause takes about a minute |
| 750 free instance hours per month | Enough for one always-awake service |
| **Disk is not permanent** | Uploaded photos, voice notes and videos disappear on every redeploy or restart. Chat text is safe in Postgres. |
| **Outbound ports 25, 465 and 587 are blocked** | **Gmail SMTP on port 587 will NOT work.** Use an email provider on port **2525** (step 5) |
| Render free Postgres expires after 30 days | Use **Neon** for a free database that does not expire |
| Render free Key Value (Redis) is in memory only | Data is lost on restart. Fine for cache and live messaging |

## Step 1: Put the code on GitHub
```bash
git add -A && git commit -m "Deploy to Render" && git push
```
`.env` must not be in the repo.

## Step 2: Database (Neon)
1. neon.com → create a project, region nearest to the Render region you will choose.
2. Copy the connection string (ends with `?sslmode=require`). This is `DATABASE_URL`.

## Step 3: Redis
Pick one:
- **Render Key Value:** Dashboard → **New + → Key Value** → Free plan, same region as the backend. Copy its **Internal Key Value URL** (starts with `redis://`). This is `REDIS_URL`.
- **Upstash:** copy the `rediss://default:PASSWORD@HOST:6379` URL from the TCP/redis-cli tab (not the REST token).

## Step 4: Backend (Web Service)
1. Dashboard → **New + → Web Service** → connect GitHub → choose your repo.
2. Fill in:
   - **Name:** `myychat-api` (your address will be `https://myychat-api.onrender.com`)
   - **Region:** the one you chose for Redis (for example Frankfurt)
   - **Branch:** `main`
   - **Root Directory:** `backend`
   - **Language / Runtime:** Docker
   - **Instance Type:** Free
   - **Health Check Path:** `/api/health/`
3. **Environment variables:**

   | Key | Value |
   |---|---|
   | `PORT` | `8000` |
   | `DEBUG` | `false` |
   | `DJANGO_SECRET_KEY` | long random text: `python -c "import secrets;print(secrets.token_urlsafe(60))"` |
   | `ALLOWED_HOSTS` | `myychat-api.onrender.com,myychat-web.onrender.com` |
   | `CORS_ALLOWED_ORIGINS` | `https://myychat-web.onrender.com` |
   | `CSRF_TRUSTED_ORIGINS` | `https://myychat-web.onrender.com,https://myychat-api.onrender.com` |
   | `SECURE_PROXY_SSL_HEADER` | `true` |
   | `TRUST_X_FORWARDED_FOR` | `true` |
   | `DATABASE_URL` | from step 2 |
   | `REDIS_URL` | from step 3 |
   | `SMS_BACKEND` | `console` |
   | `PHONE_VERIFICATION_SKIP` | `true` |
   | email, TURN, AI variables | see steps 5 to 7 |

   If your service names differ from `myychat-api` and `myychat-web`, use the real names. If Render adds a suffix to the name, copy the final address from the top of each service page, then fix these variables and redeploy.
4. Click **Create Web Service**. The Docker image runs `migrate` and starts Daphne automatically.
5. When it shows **Live**, open `https://myychat-api.onrender.com/api/health/`. It must show `{"status": "ok"}`.

## Step 5: Email for the sign-in code (important on Render)
Because port 587 is blocked on free Render, use an SMTP provider that offers **port 2525** (for example Brevo, SendGrid, Mailgun or Mailjet; check the provider's current docs for the host, login and that port 2525 is supported). Then set:
```
EMAIL_HOST=<the provider's SMTP host>
EMAIL_PORT=2525
EMAIL_HOST_USER=<login from the provider>
EMAIL_HOST_PASSWORD=<SMTP key from the provider>
DEFAULT_FROM_EMAIL=MYYCHAT <the sender address you verified with the provider>
EMAIL_USE_TLS=true
```
Most providers require you to verify the sender address first. Without working email nobody can sign in.

## Step 6: Calls on different networks (TURN)
Add `TURN_URL`, `TURN_USERNAME`, `TURN_CREDENTIAL` from a TURN provider (a free tier is enough). Without TURN, calls mostly work on the same Wi-Fi only.

## Step 7: Optional
- AI with Llama: `LLAMA_BASE_URL=https://api.groq.com/openai/v1`, `LLAMA_API_KEY`, `LLAMA_MODEL=llama-3.3-70b-versatile` (check the current model name on Groq).
- Google sign-in: `GOOGLE_CLIENT_ID`, and add the frontend address as an authorised JavaScript origin in Google Cloud.

## Step 8: Frontend (Static Site)
1. Dashboard → **New + → Static Site** → same GitHub repo.
2. Fill in:
   - **Name:** `myychat-web`
   - **Branch:** `main`
   - **Root Directory:** `frontend`
   - **Build Command:** `npm install && npm run build`
   - **Publish Directory:** `dist`
3. **Environment variables:** `NODE_VERSION` = `20`, and `VITE_WS_URL` = `wss://myychat-api.onrender.com` (no slash at the end).
4. Create the site. After the first deploy open **Redirects/Rewrites** on the site and add these rules **in this order**:

   | Source | Destination | Action |
   |---|---|---|
   | `/api/*` | `https://myychat-api.onrender.com/api/*` | Rewrite |
   | `/media/*` | `https://myychat-api.onrender.com/media/*` | Rewrite |
   | `/*` | `/index.html` | Rewrite |

   The last rule makes refreshing on `/chats` work. If a file exists at the requested path, Render serves it and skips the rules.
5. Redeploy once so the variables apply (**Manual Deploy → Clear build cache & deploy**).

(`netlify.toml` and `public/_headers` are only used by Netlify, so Render ignores them. There is no CSP blocking the live connection on Render unless you add one.)

## Step 9: Test
- [ ] `https://myychat-api.onrender.com/api/health/` shows `ok`
- [ ] The frontend opens; refresh on `/chats` shows the app, not a 404
- [ ] `https://myychat-web.onrender.com/api/health/` shows `ok` (this proves the rewrite works)
- [ ] The sign-in code email arrives
- [ ] Two accounts in two browsers: a message arrives instantly
- [ ] A voice call connects

## Keep it awake (optional)
Add a free UptimeRobot monitor on `https://myychat-api.onrender.com/api/health/` every 5 minutes. Check that this stays within your 750 free hours.

## Updating
`git push` redeploys both services automatically.

## Troubleshooting
| Problem | Fix |
|---|---|
| "no open port detected" | Add `PORT=8000` to the backend |
| "Request failed" | Test the API `/api/health/` directly, then through the frontend address. If only the second fails, the rewrite rules are wrong or missing. |
| `DisallowedHost` | Add the host to `ALLOWED_HOSTS` (no `https://`) |
| 403 on sign-in | Fix `CORS_ALLOWED_ORIGINS` / `CSRF_TRUSTED_ORIGINS` (with `https://`, no trailing slash) |
| Sign-in code email never arrives | Port 587 is blocked on free Render. Use port 2525 with a provider (step 5). |
| Live features say "Connecting…" | `VITE_WS_URL` missing or wrong, or the frontend host missing from `ALLOWED_HOSTS`. Redeploy the frontend after changing it. |
| Photos vanished after a deploy | Ephemeral disk. Upgrade to a paid instance with a persistent disk, or use object storage. |
| Very slow first load | The free backend was asleep. Wait a minute, or use the keep-awake monitor. |
