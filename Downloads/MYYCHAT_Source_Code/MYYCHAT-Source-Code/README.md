<div align="center">

# 💬 MYYCHAT

### Chat, call and meet — privately.

End-to-end encrypted messaging, voice and video calls, meetings for up to 50 people, an AI assistant, private notes and a social feed, all in one free app that runs in any browser.

![React](https://img.shields.io/badge/React_18-087EA4?logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-646CFF?logo=vite&logoColor=white)
![Django](https://img.shields.io/badge/Django_5-092E20?logo=django&logoColor=white)
![WebRTC](https://img.shields.io/badge/WebRTC-333333?logo=webrtc&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-green)

**[🌐 Live demo](https://myy475855.netlify.app)** · **[⚙️ API](https://myy475855.pythonanywhere.com)** · **[📖 Docs](docs/guides)**

</div>

---

![MYYCHAT chat screen](docs/screenshots/02-chat.jpg)

## 📑 Table of contents
1. [About](#-about)
2. [Features](#-features)
3. [Screenshots](#-screenshots)
4. [Tech stack](#-tech-stack)
5. [How it works](#-how-it-works)
6. [Project structure](#-project-structure)
7. [Getting started](#-getting-started)
8. [Environment variables](#-environment-variables)
9. [Running tests](#-running-tests)
10. [Deployment](#-deployment)
11. [Roadmap](#-roadmap)
12. [Author](#-author)
13. [License](#-license)

## 📌 About
Most chat apps are closed boxes: their servers can read your messages, and chat, meetings and groups are spread over several apps. MYYCHAT puts them in **one private app** that a student or small team can host for free. Messages are encrypted **in the browser**, so the server stores only ciphertext.

This project was built for the **Web Technologies** course (BS Computer Science, 5th semester).

## ✨ Features

| Area | What you get |
|---|---|
| 🔐 **Sign in** | Passwordless: email one-time code with captcha, Google sign-in, or scan a QR code to link another device |
| 🔒 **Encrypted chat** | 1-to-1 and group chats, keys created in the browser (tweetnacl), safety codes (QR or numbers) to verify a chat |
| 📎 **Rich messages** | Photos, videos, files, voice notes, polls, location and live location, contact cards, reactions, replies, forward, edit and delete |
| 🖼️ **Photo and video editor** | Crop, rotate, filters, drawing, text and stickers before sending |
| 📞 **Calls** | Voice and video calls over WebRTC, screen share, whiteboard, and a call card saved in the chat |
| 👥 **Meetings** | Up to 50 people: waiting room, hand raise, live captions, breakout rooms, host controls, recording, attendance report (CSV) and AI summary |
| 🤖 **AI assistant** | Chat with Claude, OpenAI, Gemini or Llama, with memory and daily quotas per plan |
| 📝 **Private notes** | Notes encrypted in the browser, so even admins only see ciphertext |
| 🌐 **Community** | Groups, channels and a Threads-style feed with public or private accounts |
| 🎨 **Design** | 16 colour themes, light and dark mode, responsive phone layout, installable as a PWA |

## 🖼️ Screenshots

| Sign in | Chat | Calls |
|---|---|---|
| ![](docs/screenshots/01-login.jpg) | ![](docs/screenshots/02-chat.jpg) | ![](docs/screenshots/03-calls.jpg) |

| Photo editor | Meeting room | AI assistant |
|---|---|---|
| ![](docs/screenshots/04-photo-editor.jpg) | ![](docs/screenshots/05-meeting-room.jpg) | ![](docs/screenshots/06-ai-assistant.jpg) |

| Private notes | Feed | Dark mode |
|---|---|---|
| ![](docs/screenshots/07-notes.jpg) | ![](docs/screenshots/08-feed.jpg) | ![](docs/screenshots/09-dark-mode.jpg) |

**On mobile**

<img src="docs/screenshots/11-mobile-chats.jpg" width="240"> <img src="docs/screenshots/10-mobile-chat.jpg" width="240">

## 🛠️ Tech stack

| Layer | Technology |
|---|---|
| Frontend | React 18, TypeScript, Vite, React Router |
| Backend | Python, Django 5, Django REST Framework, Channels (Daphne) |
| Real time | WebSockets (Channels) and WebRTC (STUN/TURN) |
| Database | SQLite (development), PostgreSQL (production), Redis (rate limits and channel layer) |
| Encryption | tweetnacl: X25519 key exchange, XSalsa20-Poly1305 |
| Hosting | Netlify (website) and PythonAnywhere (API), both free tiers |
| Testing | Django test suite (335 tests), Vitest, Playwright browser scripts |

## 🧠 How it works

```
 ┌──────────────┐     /api       ┌──────────────┐    ┌──────────────────────┐
 │   Browser    │ ─────────────► │   Netlify    │ ─► │  Django API (DRF)    │
 │ React + keys │ ◄───────────── │ site + proxy │    │  Channels, Postgres  │
 └──────┬───────┘                └──────────────┘    │  Redis               │
        │   WebRTC (peer to peer audio / video)      └──────────────────────┘
        └──────────────────────────────────────────► other browser
```

- **Encryption:** every user has a key pair made in the browser. Messages are sealed before they leave the device, and the server stores only ciphertext. Group keys rotate when a member is removed.
- **Calls:** media goes directly between browsers with WebRTC. The server only passes the signalling messages.
- **Free hosting note:** PythonAnywhere free accounts do not support WebSockets, so the app falls back to polling there.

## 📂 Project structure

```
MYYCHAT/
├── backend/               Django project
│   ├── accounts/          users, login, contacts, devices
│   ├── chat/              conversations, messages, calls
│   ├── meetings/          meetings, attendance, breakout rooms
│   ├── notes/  social/  spaces/  assistant/  notifications/
│   ├── config/            settings, ASGI, URLs
│   └── scripts/           live test server and mock AI
├── frontend/              React + TypeScript app
│   ├── src/               pages, components, crypto, API client
│   ├── public/            icons, manifest, service worker
│   └── e2e/               Playwright browser test scripts
├── docs/
│   ├── guides/            API contract, setup and deployment guides
│   └── screenshots/       images used in this README
├── docker-compose.yml
├── .env.example           environment variables (no real values)
├── LICENSE
└── README.md
```

## 🚀 Getting started

**You need:** Python 3.11+ and Node.js 18+ (Docker is optional).

### 1. Clone
```bash
git clone https://github.com/MYY189/MYYCHAT1.git
cd MYYCHAT1
```

### 2. Backend
```bash
cd backend
python -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env               # Windows: copy .env.example .env
python manage.py migrate
daphne -b 127.0.0.1 -p 8000 config.asgi:application
```
For local testing set `SMS_BACKEND=console` in `backend/.env`. One-time codes are then printed in the backend terminal.

### 3. Frontend (new terminal)
```bash
cd frontend
npm install
npm run dev
```
Open **http://localhost:5173**, enter your email, solve the captcha, and type the 6-digit code shown in the backend terminal. Use two browser profiles to chat between two users.

### Run with Docker (Postgres + Redis + nginx)
```bash
cp backend/.env.docker.example backend/.env
docker compose up --build          # app at http://localhost:8080
docker compose exec backend python manage.py createsuperuser
```

> Camera, microphone and screen share need **HTTPS** (or `localhost`) in browsers.

## 🔧 Environment variables
Copy `.env.example` to `backend/.env` and fill in only what you need. **Never commit your `.env` file.**

| Variable | Purpose |
|---|---|
| `DJANGO_SECRET_KEY`, `DEBUG`, `ALLOWED_HOSTS`, `CORS_ALLOWED_ORIGINS` | Core Django settings |
| `EMAIL_HOST`, `EMAIL_HOST_USER`, `EMAIL_HOST_PASSWORD` | Send login codes by email (empty = print in console) |
| `GOOGLE_CLIENT_ID` | Google sign-in |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `LLAMA_BASE_URL` | AI assistant providers (any subset) |
| `TURN_URL`, `TURN_USERNAME`, `TURN_CREDENTIAL` | Calls through strict firewalls |
| `DATABASE_URL`, `REDIS_URL` | PostgreSQL and Redis in production |
| `SMS_BACKEND`, `TWILIO_*` | Optional phone verification |

Full explanations are in [`docs/guides/API_SETUP.md`](docs/guides/API_SETUP.md).

## ✅ Running tests
```bash
cd backend  && python manage.py test        # 335 back-end tests
cd frontend && npm test                     # unit tests (Vitest)
```
Browser test scripts are in `frontend/e2e/` and run with Playwright against a local server (see `backend/scripts/README.md`).

## ☁️ Deployment
Step-by-step guide for **Netlify + PythonAnywhere**: [`docs/guides/DEPLOY_NETLIFY_PYTHONANYWHERE.md`](docs/guides/DEPLOY_NETLIFY_PYTHONANYWHERE.md). Other options are in [`docs/guides/DEPLOYMENT.md`](docs/guides/DEPLOYMENT.md).

## 🗺️ Roadmap
- [ ] WebSocket delivery on a host that supports it
- [ ] Push notifications
- [ ] Native mobile apps
- [ ] Media server for large group video calls

## 👤 Author
**Muhammad Yousaf Yamin**
BS Computer Science, 5th semester · Reg. no. 2024-BS-CS-324 · Web Technologies
GitHub: [@MYY189](https://github.com/MYY189)

## 📄 License
Released under the [MIT License](LICENSE).
