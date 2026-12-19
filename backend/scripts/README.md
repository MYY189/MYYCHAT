# Live end-to-end test

Drives a REAL running server over HTTP + WebSockets: captcha gate, email OTP, search, E2EE chat relay,
call signalling, meetings, hand raise, attendance + CSV, and the AI assistant (against a fake Llama server).

```bash
mkdir -p /tmp/chatsphere-live && rm -f db.sqlite3 && python manage.py migrate
# terminal 1 (test-only launcher: records captcha answers so the script can solve them)
NO_PROXY=127.0.0.1 LLAMA_BASE_URL=http://127.0.0.1:8999/v1 DEBUG=1 python scripts/live_server.py > /tmp/chatsphere-live/daphne.log 2>&1
# terminal 2
NO_PROXY=127.0.0.1 python scripts/live_e2e.py        # pip install websockets requests
```
Never run `live_server.py` in production; it exposes captcha answers. Start from an empty database for a clean run.
Add `REDIS_URL=redis://127.0.0.1:6379/0` to test against Redis.
