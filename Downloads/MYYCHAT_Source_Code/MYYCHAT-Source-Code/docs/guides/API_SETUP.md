# MYY – API setup (every outside service in one place)

Everything is set with **environment variables** on the backend (Django). Locally put them in `backend/.env`
(or export them); on PythonAnywhere use the Web tab → Environment variables, or the `.env` file
(see `backend/.env.pythonanywhere.example`); on Docker put them in `docker-compose.yml` / `.env`.
The frontend needs **no** variables (except the optional GIPHY key).

After changing anything run:

```bash
cd backend
python manage.py check_apis                          # tests every service, prints OK / SKIP / FAIL
python manage.py check_apis --send-sms +923001234567 # also sends a REAL test text
python manage.py check_apis --send-email you@gmail.com
```

`OK` = works, `SKIP` = optional and not set, `FAIL` = set but broken (exit code 1).

---

## 1. SMS with Twilio (phone verification; optional for now)

The phone number is **optional by default** for now (`PHONE_VERIFICATION_REQUIRED=false`; set it to `true` to make it compulsory). **Temporary skip:** `PHONE_VERIFICATION_SKIP=true` (the default) turns the phone step off for everyone, even if `PHONE_VERIFICATION_REQUIRED=true` is set. Set it to `false` when SMS works. When compulsory: after the email code every account must enter a phone number and the 6-digit code sent by SMS before it can use the app. 

1. Create an account at <https://www.twilio.com/try-twilio> and verify your own phone number.
2. Console home → copy **Account SID** and **Auth Token**.
3. Get a sender: Phone Numbers → *Buy a number* (trial credit covers one), or create a *Messaging Service*.
4. **Trial accounts can only text numbers you verified** (Console → Phone Numbers → Verified Caller IDs). Upgrade to text anyone.
5. Some countries (for example Pakistan) need *Geo permissions* turned on: Console → Messaging → Settings → Geo permissions.
6. Set on the backend:

```env
SMS_BACKEND=twilio
TWILIO_ACCOUNT_SID=ACxxxxxxxxxxxxxxxx
TWILIO_AUTH_TOKEN=your-token
TWILIO_FROM=+1xxxxxxxxxx          # your Twilio number; or use TWILIO_MESSAGING_SERVICE_SID instead
PHONE_VERIFICATION_REQUIRED=false
```

7. Test: `python manage.py check_apis --send-sms +<your verified number>`.

Notes
- Numbers must be international format (`+923001234567`).
- When Twilio refuses a message, the reason (unverified number, geo permission, no credit) is written to the server log, never shown to users.
- The server must be able to reach `api.twilio.com` (a free PythonAnywhere account allows it only if it is on the allowed list).
- Local testing without any SMS: `SMS_BACKEND=console` prints the code in the server window.
- **Free, no signup (testing only):** `SMS_BACKEND=textbelt` uses Textbelt's free key (about 1 text per day per IP). Pakistan is not on their confirmed list, so try it with your own number first. Set `TEXTBELT_KEY` to a paid key for real use.
- TextBee is still supported as an old option (`SMS_BACKEND=textbee`, `TEXTBEE_API_KEY`).

## 2. Core server settings (required in production)

| Variable | Value |
|---|---|
| `DEBUG` | `false` in production |
| `DJANGO_SECRET_KEY` | long random string: `python -c "import secrets;print(secrets.token_urlsafe(64))"` |
| `ALLOWED_HOSTS` | comma list, e.g. `api.example.com` |
| `CORS_ALLOWED_ORIGINS` | your frontend origin(s), e.g. `https://myy.example.com` |
| `CSRF_TRUSTED_ORIGINS` | frontend + backend origins |
| `SECURE_PROXY_SSL_HEADER` / `TRUST_X_FORWARDED_FOR` | `true` behind nginx / PythonAnywhere |
| `SEARCH_HASH_KEY` | optional separate secret for hashed contact search (defaults to the secret key; do not change later) |
| `MEDIA_ROOT` | where uploads are stored (needs persistent disk) |
| `DATABASE_URL` | e.g. `postgres://user:pass@host/db`; empty = SQLite |
| `REDIS_URL` | `redis://host:6379/0`; needed when running more than one server process (WebSockets, rate limits) |
| `MAX_DEVICES` | devices signed in at once per account (default 3) |

## 3. Email (sign-in codes)

Gmail (`smtp.gmail.com`, port 587, TLS) is the default: set only your address and an App Password and the host is filled in for you
(spaces in the app password are ignored; the From address defaults to your Gmail). Make the App Password at
<https://myaccount.google.com/apppasswords> (2-Step Verification must be on). Normal Gmail passwords do not work.

```env
EMAIL_HOST=smtp.gmail.com
EMAIL_PORT=587
EMAIL_HOST_USER=you@gmail.com
EMAIL_HOST_PASSWORD=<Google App Password>   # Google account → Security → 2-Step Verification → App passwords
DEFAULT_FROM_EMAIL=MYY <you@gmail.com>
```
Without `EMAIL_HOST` codes are printed in the server log (fine for development only).
Test: `python manage.py check_apis --send-email you@gmail.com`.

## 4. Google sign-in (optional)

1. <https://console.cloud.google.com> → APIs & Services → Credentials → *Create OAuth client ID* → Web application.
2. Add your site to *Authorized JavaScript origins* (e.g. `https://myy.example.com`, `http://localhost:5173`).
3. `GOOGLE_CLIENT_ID=xxxx.apps.googleusercontent.com` in the backend `.env`, then reload the web app. The "Continue with Google" button appears automatically.
4. The origin must match exactly, with `https://` and no trailing slash or path: `https://myy475855.netlify.app`. Changes in Google can take a few minutes. Google does not accept plain IP addresses.
5. If the button shows "origin_mismatch", the origin from step 2 is missing or misspelled. If the button never appears, check that `GOOGLE_CLIENT_ID` is set, and that `netlify.toml` / `_headers` allow `accounts.google.com` (they do in this version).

## 5. AI assistant (optional, any one or several)

| Provider | Variables |
|---|---|
| Claude | `ANTHROPIC_API_KEY` (key from console.anthropic.com), optional `ANTHROPIC_MODEL` (default `claude-sonnet-5-5`), `ANTHROPIC_BASE_URL` |
| OpenAI | `OPENAI_API_KEY`, optional `OPENAI_MODEL` (`gpt-4o-mini`), `OPENAI_BASE_URL` |
| Gemini | `GEMINI_API_KEY` (or `GOOGLE_API_KEY`), optional `GEMINI_MODEL` (`gemini-2.5-flash`) |
| Llama / any OpenAI-compatible (Ollama, Groq, Together, vLLM) | `LLAMA_BASE_URL` (e.g. `http://127.0.0.1:11434/v1`), optional `LLAMA_API_KEY`, `LLAMA_MODEL` |

Also `AI_ASSISTANT_NAME` (default `Sphere`). `check_apis` makes one tiny real call per configured provider.

## 6. Voice/video calls behind strict networks – TURN (optional)

Calls use free Google STUN by default. If some people cannot connect (corporate/mobile NAT) add a TURN server
(coturn, or a hosted one such as Metered/Twilio):

```env
TURN_URL=turn:turn.example.com:3478
TURN_USERNAME=user
TURN_CREDENTIAL=secret
```

## 7. Captcha (sign-in)

Default `CAPTCHA_PROVIDER=builtin` (image captcha, no account needed). To use another provider set `CAPTCHA_PROVIDER`,
`CAPTCHA_SITE_KEY` and `CAPTCHA_SECRET` (the checker fails if a provider is chosen without a secret).

## 8. GIF search (optional, frontend build time)

`frontend/.env`: `VITE_GIPHY_API_KEY=...` (key from developers.giphy.com), then rebuild.
If the frontend is on a host that cannot proxy WebSockets (Vercel) also set `VITE_WS_URL=wss://api.example.com`.

---

## Quick start: smallest working production setup

```env
DEBUG=false
DJANGO_SECRET_KEY=...
ALLOWED_HOSTS=api.example.com
CORS_ALLOWED_ORIGINS=https://myy.example.com
CSRF_TRUSTED_ORIGINS=https://myy.example.com,https://api.example.com
EMAIL_HOST=smtp.gmail.com
EMAIL_HOST_USER=you@gmail.com
EMAIL_HOST_PASSWORD=app-password
SMS_BACKEND=textbee
TEXTBEE_API_KEY=...
```

## Our own HTTP API

All REST endpoints, request/response shapes and WebSocket frames are listed in `API_CONTRACT.md`.
Run `python manage.py test` (229 tests) to verify the backend; the SMS path is tested against a local fake of the TextBee API
(request URL, `x-api-key`, body, error handling, and the full code → verify flow).

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| "Could not send the code" (502) | TextBee key wrong, phone offline, plan limit (429) or the server cannot reach `api.textbee.dev`. Run `check_apis`, read the server log. |
| 503 on phone start | `TEXTBEE_API_KEY` not set while `SMS_BACKEND=textbee`. |
| Text never arrives but API says OK | Phone offline, battery saver killed the app, SIM has no credit, or carrier blocks bulk-looking senders. Open the TextBee app and check the message status. |
| Login says too many tries | built-in throttles; wait or raise limits only in development. |
