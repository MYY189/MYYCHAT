@echo off
REM Run MYY on Windows. Opens the backend in a new window, then the website. Open http://localhost:5173
cd /d "%~dp0"
if not exist backend\.env (
  copy backend\.env.example backend\.env >nul
  powershell -Command "(Get-Content backend\.env) -replace '^SMS_BACKEND=.*','SMS_BACKEND=console' | Set-Content backend\.env"
)
start "MYY backend" cmd /k "cd backend && (if not exist .venv python -m venv .venv) && .venv\Scripts\activate && pip install -q -r requirements.txt && python manage.py migrate --noinput && daphne -b 127.0.0.1 -p 8000 config.asgi:application"
cd frontend
if not exist node_modules call npm install
call npm run dev -- --host 127.0.0.1
