#!/usr/bin/env bash
# Run MYY on your own computer: backend on :8000, website on :5173. Open http://localhost:5173
set -e
cd "$(dirname "$0")"
[ -f backend/.env ] || { cp backend/.env.example backend/.env; sed -i 's/^SMS_BACKEND=.*/SMS_BACKEND=console/' backend/.env; echo "Created backend/.env (SMS in console mode: codes print below)"; }
(cd backend
 [ -d .venv ] || python3 -m venv .venv
 . .venv/bin/activate
 pip install -q -r requirements.txt
 python manage.py migrate --noinput
 echo "Backend: http://127.0.0.1:8000   (verification codes appear in this window)"
 exec daphne -b 127.0.0.1 -p 8000 config.asgi:application) &
BACK=$!
trap 'kill $BACK 2>/dev/null' EXIT
cd frontend
[ -d node_modules ] || npm install
npm run dev -- --host 127.0.0.1
