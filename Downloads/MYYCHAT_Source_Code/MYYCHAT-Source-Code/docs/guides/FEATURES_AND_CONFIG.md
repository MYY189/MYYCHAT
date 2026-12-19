# MYY

WhatsApp-style messaging and calling SaaS. React + Django (Channels) + PostgreSQL + Redis + WebRTC.

## Features
- **Passwordless login**: Google, or email + one-time code. A captcha must be solved before any code is sent (built-in captcha by default; Cloudflare Turnstile / reCAPTCHA supported).
- **Find people** by phone number (pick a country code and type it the way you dial it) or email (exact match via HMAC hash index, privacy settings, rate-limited), contacts, block, report.
- **End-to-end encrypted chat** (1-to-1 and groups, files, images, voice notes). Keys are generated in the browser; the server stores ciphertext only. Safety numbers, passphrase-protected key backup, group key rotation on member removal.
- **1-to-1 audio/video calls** with screen share and a whiteboard (private or shared).
- **Conference calls** (mesh WebRTC, ~8 people): host controls, waiting room, hand raise queue, shared whiteboard, in-meeting chat, **automatic attendance** (join/leave sessions, total time, %, present/partial/absent, CSV export).
- **Personal AI assistant** (AI tab): chat with Claude, OpenAI, Gemini or Llama, switch model mid-conversation, editable personal memory and answer-style instructions, daily quota per plan. AI chats are **not** end-to-end encrypted (the provider must read them); normal chats never go to the AI.
- **Private notes** (Notes tab): create, read, edit (autosave), pin, search and delete. Title and text are encrypted in the browser with a key derived from your own secret key, so the server and admins only see ciphertext.
- **Voice messages**, **QR safety codes** (scan to verify a chat), selectable colour palettes, fully responsive layout.
- **Meeting pack**: add a third person during a 1:1 call (it becomes a meeting; offline contacts are shown as offline and cannot be added; calling an offline contact says so instead of ringing), **live captions** (each browser transcribes its own speech with the Web Speech API), a host-controlled **transcript** and an **AI meeting summary** (key points, decisions, action items) using the same AI providers and daily quota, and **breakout rooms** (auto or manual assignment, move people, close all).
- **Host tools**: per-person **screen-share access** (allow or block anyone, ask someone to share, stop a share) and **host-side recording**. Everyone is told before recording starts and sees a REC chip; the host's browser mixes the video grid and audio into a .webm saved on the host's device (streamed to a file you pick when the browser supports it). Nothing is uploaded.
- **Rich messaging**: attach menu with photos/videos, camera, documents, **location** and **live location** (15 min), **contacts**, **polls**, **GIFs** and voice notes; reactions; forward; full-screen **media viewer** (swipe, pinch/double-click zoom, captions, download, forward). Everything is inside the end-to-end encrypted payload except poll vote counts, which the server must tally.
- **Photo and video editor** before sending: trim (draggable handles), crop with aspect presets, rotate, filters, text, stickers, freehand drawing, caption, export and save to device. Video is re-encoded in the browser (about real time) and capped at 25 MB.
- **Cinematic video player**: thumbnail scrubbing, speed, quality menu, volume, fullscreen, double-tap seek, keyboard shortcuts (press `?`), auto-hiding controls.
- Sessions/devices list, privacy settings, data export, account deletion, Free/Pro plan limits (set in Django admin).

## Deploy

See [DEPLOYMENT.md](DEPLOYMENT.md) for Vercel (website) and PythonAnywhere (API).

## Run locally (no Docker)
Backend (SQLite, in-memory channel layer, OTP printed in the server console):
```bash
cd backend
pip install -r requirements.txt
python manage.py migrate
daphne -b 127.0.0.1 -p 8000 config.asgi:application
```
Frontend:
```bash
cd frontend
npm install
npm run dev        # http://localhost:5173 (proxies /api, /ws, /media to :8000)
```
Open http://localhost:5173, enter your email, solve the captcha, and read the 6-digit code in the backend console.
To test with two users use two browser profiles (or one normal and one incognito window).

## Run with Docker (Postgres + Redis + nginx)
```bash
cp backend/.env.docker.example backend/.env     # set DJANGO_SECRET_KEY, email, Google keys
docker compose up --build                       # app at http://localhost:8080
docker compose exec backend python manage.py createsuperuser   # for /admin (plans, moderation)
```

## Configuration
All variables are documented in `backend/.env.example`. Key ones:
- **Email OTP**: set `EMAIL_HOST`, `EMAIL_HOST_USER`, `EMAIL_HOST_PASSWORD` (Gmail app password, Resend, SendGrid...). Empty = console.
- **Google login**: create an OAuth Web client at console.cloud.google.com, add your origin, set `GOOGLE_CLIENT_ID`.
- **Captcha**: `CAPTCHA_PROVIDER=turnstile|recaptcha` with `CAPTCHA_SITE_KEY` and `CAPTCHA_SECRET`.
- **Calls over strict NATs**: run coturn and set `TURN_URL`, `TURN_USERNAME`, `TURN_CREDENTIAL`.
- Camera, microphone and screen share need **HTTPS** (or localhost) in browsers.

## Personal AI assistant
API keys stay on the server; set any subset in `backend/.env` and the matching provider turns on:
`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, and for Llama `LLAMA_BASE_URL` (Ollama `http://localhost:11434/v1`, Groq, Together, vLLM...). Model names are env-configurable (`*_MODEL`).
Endpoints: `GET /api/assistant/config/`, `GET/PATCH /api/assistant/profile/` (memory, instructions), `GET/POST/DELETE /api/assistant/threads/`, `GET/PATCH/DELETE /api/assistant/threads/{id}/`, `POST /api/assistant/threads/{id}/messages/` `{content, provider?}`.
Try it without keys: `python backend/scripts/mock_llm.py`, then start the backend with `LLAMA_BASE_URL=http://127.0.0.1:9911/v1`.
Daily limits: `ai_messages_per_day` in `PLAN_LIMITS` (free 30, pro 500).

## Tests
```bash
cd backend && python manage.py test     # 115 tests
cd backend && see scripts/README.md      # 57-check live end-to-end run (HTTP + WebSockets)
cd frontend && npm test && npm run build
```
Run `python manage.py close_stale_attendance` periodically (cron) to close attendance sessions of crashed clients.

## Known limitations (be honest before launching)
- Calls and meetings have not been tested in a real browser here; expect to polish WebRTC edge cases.
- Conference calls use a mesh; beyond ~8 people use an SFU such as LiveKit.
- Meeting chat is protected by TLS only (not E2EE). Meeting video uses WebRTC DTLS-SRTP.
- E2EE uses X25519/XSalsa20-Poly1305 (tweetnacl) without a ratchet, so no forward secrecy. Have the design reviewed before real users.
- Lost secret key without a backup means old messages cannot be decrypted.
- The AI assistant is tested end to end against a local fake OpenAI-compatible server (`backend/scripts/mock_llm.py`), not against the real vendor APIs: add your own keys and try each provider once.
- Reactions and polls now have screens. Threads, pins, bookmarks, folders, reminders and announcements exist in the backend (unit-tested) but have no web screens yet.
- Live location only updates for 15 minutes (the message edit window) and only while the sender's tab is open. Map previews load OpenStreetMap tiles, which tells OSM the approximate area; GIF search needs your own GIPHY key (`VITE_GIPHY_API_KEY`) and tells GIPHY which GIFs are loaded.
- Video editing uses MediaRecorder: it needs a current Chrome, Edge or Firefox, runs in real time, and the tab must stay open while exporting. The quality menu lists renditions you supply; a single uploaded file only has "Original".
- Live captions need Chrome, Edge or Safari (Web Speech API); the browser vendor's speech service may process the audio. Meeting captions/transcripts are TLS-only, not E2EE.
- Recordings are made in the host's browser: the tab must stay open, very long meetings need disk space (about 0.8 GB per hour), and Chrome's .webm files carry no duration, so some players cannot seek until you run `ffmpeg -i in.webm -c copy out.webm`.
- Not built yet (roadmap): voice-message transcription, scheduled messages, personal task manager, multi-device security, organization workspaces, subscriptions and payments, Automation Studio, Memory Graph.
- Push notifications, billing (Stripe) and organizations are not implemented. See `PROJECT_SPEC.md` for the roadmap.

## V3.2 Multi-device sign-in and key backup

One account, one identity key. Every signed-in device uses the same key, so old and new messages, group keys and notes decrypt the same everywhere. **No encryption code changed** (`crypto.ts`, `e2ee.ts` untouched); this only adds device limits and more places to keep the passphrase-encrypted key.

- **Up to 3 devices at once** (`MAX_DEVICES`, default 3). Signing in on one more device signs out the least recently used one. `POST /api/auth/otp/verify/` (and Google sign-in) then returns `max_devices` and, when someone was signed out, `signed_out_devices`. `GET /api/auth/config/` has `max_devices`; `GET /api/auth/sessions/` lists devices (`X-Max-Devices` header) and `DELETE /api/auth/sessions/<id>/` frees a slot.
- **First time on a new device:** after the email code, the app asks for the backup passphrase (key restore). It can come from the server copy, **Google Drive**, or a **backup file**. Wrong passphrase: refused. The restored key must match the public key published for the account.
- **Backup copies** (Settings > Encryption key backup): the passphrase backup (PBKDF2 + secretbox, as before) is kept on the server, and can also be saved to the user's **Google Drive hidden app folder** (`drive.appdata` scope, file `myy-key-backup.json`, token requested in the browser, never sent to our server) or downloaded as a file. The file holds only salt, nonce, ciphertext and the public key.
- Drive needs `GOOGLE_CLIENT_ID` on the server, the **Google Drive API** enabled in the same Google Cloud project, your site address under *Authorized JavaScript origins*, and the scope `.../auth/drive.appdata` on the consent screen. Without it the Drive button reports that Google is not set up and the file option still works.
- Limits: the key backup is only as strong as the passphrase (anyone with the backup and a weak passphrase can try to guess it). A device that never created a backup cannot be added: create one on the first device first. A new sign-in code can be requested 3 times per 15 minutes per email.

## V3.3 Optional phone number after sign-in

A new account sees "Add your phone number?" once, right after sign-in. The person can save a number (country code + number, stored as E.164) or press **Skip for now**; either answer sets `phone_prompt_done` on the user, so it is never asked again (also not on other devices). Existing accounts were marked as answered by migration `0003`. `PATCH /api/me/` accepts `phone_prompt_done: true` (it cannot be turned off) together with an optional `phone`; `GET /api/me/` returns `phone_prompt_done`. The number can still be added or changed in Settings.

## V3.4 Shared meeting notes

A **Notes** tab (and control-bar button) in every meeting: everyone in the meeting can add short note entries that all participants see live, each with the author's name and time. Authors edit their own entries; authors and hosts/co-hosts remove entries; the host or a co-host can **lock** the notes (then only hosts can add). Anyone can **download** the notes as a text file or **Save to my notes**, which stores a copy in their own end-to-end encrypted private notes. Late joiners receive the existing notes. Notes are meeting-wide (not split by breakout room), kept on the meeting (limits: 2000 characters per entry, 300 entries) and readable by admitted participants after the meeting ends. Like meeting chat they are protected by TLS but are **not end-to-end encrypted**, and the UI says so.

WebSocket frames (client to server): `notes.add {text}`, `notes.edit {id, text}`, `notes.delete {id}`, `host.notes_lock {locked}`. Server events: `notes.added {note}`, `notes.updated {note}`, `notes.removed {id}`, `notes.lock {locked, by}`; `meeting.state` carries `notes` and `notes_locked`. REST: `GET /api/meetings/<code>/notes/` (JSON, or `?format=txt` to download) for anyone who was admitted.

## V3.5 Installable app (PWA)

MYY can be installed on a computer or phone from the browser: `manifest.webmanifest` (name, standalone window, icons incl. a maskable one, Meetings and Notes shortcuts), `sw.js` and an **Install the app** card in Settings (a real Install button where the browser offers it, step-by-step instructions for iPhone Safari, Android Chrome and desktop Chrome/Edge otherwise). The service worker only keeps the app shell and built files, so the installed app window opens even without a connection; `/api`, `/ws` and `/media` (messages, notes, encrypted files) are never stored and always need the network, so you cannot read or send messages offline. It is registered only in the production build and needs **https** (or localhost). Web-push notifications are not part of this.

## V3.6 Communities and channels
A **community** is a group with posts and comments; a **channel** is broadcast-only (admins post, members read and react). Members never see each other: the member list, phone numbers and emails are visible only to admins. There can be several admins (the creator is the owner; any admin can promote or demote others and remove members). Join by invite link (`/join/CODE`) or by discovery for public spaces. Posts are protected by TLS, not end-to-end encrypted (stated in the app). Backend app: `backend/spaces/` (17 tests); UI: Groups tab in Home, `/spaces`, `/spaces/:id`. Browser test: `frontend/e2e/spaces.e2e.cjs`.

## V3.7 Large meetings (50 people)
Up to **50 people** can be in one meeting (free plan 50, pro 100, host can set a lower limit). Calls are peer to peer, so not everybody can send video at once. Instead the meeting has a **stage** and an **audience**:
- The first 8 people (`MAX_STAGE`) and all hosts and co-hosts are on stage and send audio, video and screen share. Everyone else is in the audience: they see and hear the stage, can chat, take shared notes, raise a hand and use captions.
- Audience members connect only to people on stage, never to each other, so one person receives at most 8 streams and sends none.
- The host or a co-host can **Bring on stage** (for example for a raised hand; this lowers the hand) or move someone **To audience** (their mic, camera and sharing turn off). The stage count (n/8) shows in the People panel. Hosts always stay on stage.
- The server enforces it: audience members cannot publish media state or share their screen, and signals between two audience members are refused.
- Tests: `meetings/tests_pack.py` (`BigMeetingTests`, including a 50 person join and a refused 51st) and `frontend/e2e/stage.e2e.cjs`.
- Honest limit: without an SFU (media server such as LiveKit) peer to peer cannot carry 50 cameras. For webinars of hundreds, plug in an SFU later. Each stage member uploads to everyone in the room, so keep the stage to what the connection can carry.

## V3.8 Social feed (public or private, Threads style)
A short-post platform inside MYY (`Feed` in the left rail, routes `/feed`, `/feed/u/:handle`, `/feed/post/:id`).
- **Opt in:** a person gets a social profile (an @handle made from their email name, changeable) the first time they open the Feed. People who never open it are not searchable or suggested, and their phone and email are never shown.
- **Public or private account:** public posts are visible to every signed-in user and anyone can follow. A private account shows posts only to approved followers; following it sends a request that the owner accepts or declines. Going public approves waiting requests. The owner can remove a follower at any time.
- **Posts:** up to 500 characters, threaded replies, likes, delete (replies go with it). Tabs: For you (public accounts and people you follow), Following, Discover.
- **Suggestions ("who to follow"):** scored from people followed by the people you follow (x3), people who follow you (x2), your contacts (x2) and a small popularity bonus. Each suggestion shows its reason. Private, blocked, already followed and requested accounts are skipped.
- **Safety:** blocked people cannot see or follow each other; a private post looks exactly like a missing post to strangers (404).
- Posts are not end-to-end encrypted (the UI says so). Backend app `backend/social/` (21 tests); browser test `frontend/e2e/social.e2e.cjs` (22 checks).

## V3.9 Files, polls and @tags everywhere
- **Photos, videos, audio, documents and polls** in communities, channels and the social feed (`backend/postkit/`). A post can carry up to 6 files and one poll; a post may be only a file or only a poll. Community comments can carry one file. Polls show counts only (nobody sees who voted), can allow several answers, and can close at a set time. Whoever can see a post can vote; a private account's poll cannot be voted by strangers.
- **Upload safety:** only an allow-list of types (jpg, png, gif, webp, mp4, webm, mov, mp3, m4a, ogg, wav, pdf, Office files, txt, csv, zip). Pages that a browser could run (html, svg, js) are refused, the file starts are checked against the name, files are renamed to random names, and 25 MB is the limit. These files are not end-to-end encrypted. In chats, photos, videos, files and polls were already available and stay end-to-end encrypted.
- **@tags while typing:** type `@` in a chat, a meeting chat, a post, a reply or a comment and pick a person with the arrow keys and Enter, or by tapping. Chats and meeting chat offer the people in that chat or meeting. The feed offers people you follow first, then anyone with a feed profile. Tags are highlighted (yours stronger) and in the feed they open the profile. The Feed has a **Mentions** tab with posts that tag you.
- **Privacy rule for communities and channels:** members are hidden from each other, so only admins (whose names are public) and people who already commented on that post can be tagged there. A tag is kept only if the person is allowed and "@Name" is really in the text; the name always comes from the database.
- Tests: `postkit/tests.py` (15), `lib/mentions.test.ts`, browser `frontend/e2e/extras.e2e.cjs` (24 checks).

## V3.10 Required, verified phone number
Every account must have a phone number that is confirmed by a text message code.
- **Flow:** after signing in, an account without a confirmed number sees only a "Confirm your phone number" screen (no skip). The person picks a country code, types the number and receives a 6 digit code by SMS (valid 5 minutes, 5 tries). The number is saved on the account only after the code is typed correctly, so nobody can claim a number they do not own, and unconfirmed numbers are never searchable.
- **Enforced on the server, not only in the screen:** until the number is confirmed the API answers `403 {"code":"phone_required"}` for everything except sign-in, `/api/me/` (profile) and `/api/auth/*`, and the live WebSocket connection is refused. Existing accounts that only had an unconfirmed number must confirm it too.
- **One number, one account.** A number already used by another account is refused. Changing the number (Settings, Change number) needs a new code; the old number stays until the new one is confirmed, and the number cannot be removed.
- **Abuse limits:** 3 codes per person and 10 per network address per 15 minutes, and 5 codes per phone number per hour so a number cannot be spammed from many accounts.
- **Sending SMS:** set `SMS_BACKEND=textbee` with `TEXTBEE_API_KEY` (and optional `TEXTBEE_DEVICE_ID`); see `API_SETUP.md` for every service and `python manage.py check_apis` to test them. Alternatively set `SMS_BACKEND=twilio` with `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and either `TWILIO_FROM` or `TWILIO_MESSAGING_SERVICE_SID`. In development (`DEBUG=1`) the default backend `console` prints the code to the server log. If SMS is not configured in production, asking for a code returns 503 with a clear message. To switch the requirement off (for example a classroom demo without SMS) set `PHONE_VERIFICATION_REQUIRED=false`; the older optional prompt then returns.
- Tests: `accounts/tests_phone_verify.py` (14), browser `frontend/e2e/phonegate.e2e.cjs` (15 checks; start the test server with `E2E_PHONE_REQUIRED=1`).


## V3.11 - design templates and API setup
- **Design templates:** Settings > Appearance > Design template. Six looks: Modern (default), Professional, Classic, Aurora (glass), Minimal and Bold. They combine with the four colour palettes and light/dark. Stored per device (`myy.template`, `data-template` on `<html>`); styles live in `frontend/src/templates.css`.
- **SMS via TextBee:** `SMS_BACKEND=textbee` + `TEXTBEE_API_KEY`. **`API_SETUP.md`** lists every outside service. `python manage.py check_apis` tests them all; `backend/.env` is now read automatically.
- **Phone is optional for now:** `PHONE_VERIFICATION_REQUIRED` defaults to `false` (people may skip the number and add it later). Set it to `true` to make it compulsory again.
- **Responsive pass:** checked 6 templates x 8 pages x 5 widths (320 to 1440 px) for horizontal overflow (`frontend/e2e/responsive2.e2e.cjs`, none found). On phones the Feed now keeps the bottom navigation (before, it hid it) and the profile/suggestions column opens from a button in the Feed header; the 8-item bottom bar no longer crowds; dialogs never exceed the screen width.
- **New navigation (`NavRail.tsx`, `nav.css`):** desktop sidebar with icons + names, collapsible (remembered per device); tablet slim icon rail; phone bottom bar with Chats, Groups, Feed, Meetings, AI and a **More** sheet holding Contacts, Notes and Settings (profile). Works in all six templates, light and dark. Link names for screen readers and tests are unchanged.
- **Social feed redesign:** card-style posts and composer (avatar, character ring, tools), sticky blurred header and tabs, loading skeletons, friendlier empty states, copy-link action, full date and counts on a post page, profile pages with banner, large avatar and Posts/Followers/Following stats, and a "Who to follow" card beside the feed. All styling is in `frontend/src/social.css` and follows the chosen template, palette and light/dark.
- **Search in the feed:** a search box at the top of the Feed finds people (name or @handle) and public channels (name) with All / People / Channels filters and Follow buttons; following a channel adds it to Groups and Open jumps to it. The Discover tab also lists channels to follow. Private channels and communities never appear. Test: `frontend/e2e/search.e2e.cjs` (14 checks).


## Groups upgrade
- **Invite link** (admins): create / reset / turn off in Group info. The link is `/group/<code>`. Because chats are end-to-end encrypted, joining is always a **join request**: only a member's device can wrap the group key (`wrapped_keys`, same rule as adding a member), so an admin or moderator approves from the UI. With `join_mode=open` an open admin/moderator device approves automatically; with `approval` a person clicks Approve/Deny. A declined person can ask again after 1 hour.
- **Description, rules, welcome message** (admins, plain text, NOT encrypted, the UI says so). Shown in Group info; the welcome message and rules appear once as a banner for new members.
- **Moderator role** (between admin and member): can mute and remove regular members, delete messages of regular members, and handle join requests and reports. Cannot change roles, settings, the invite link, or delete the group. Only admins change roles.
- **Mute a member** until a time (server refuses their messages with 403) and **slow mode** (seconds between messages for everyone but admins, 429 with `retry_after`).
- **Disappearing messages**: per-group `disappear_ttl` (off / 24h / 7d / 90d) stamps `expires_at` on new messages; expired messages are hidden at once and removed for good by `python manage.py purge_expired_messages` (run it every few minutes, for example from cron). Bubbles show a small clock label.
- **Scheduled messages**: the sender encrypts on their device and the server holds only ciphertext until `send_at` (max 90 days, 50 pending). Delivered by `python manage.py send_scheduled_messages` (run every minute) and lazily when the conversation list or messages are loaded. Composer > Attach > Scheduled lists and cancels them. A scheduled message uses the key version it was encrypted with.
- **Activity log** (admins): who muted, removed, changed roles/settings, handled requests, deleted messages, with time.
- **Report a message**: only the message id and a short reason are sent; admins and moderators see the list (the text is shown only if it is already decrypted on their device).
- Backend `backend/chat/groups.py`, `views_groups.py`, migration `0003_groups_pro`; tests `backend/chat/tests_groups_pro.py`; UI `GroupPanels.tsx`, `GroupChatBits.tsx`, `pages/JoinGroup.tsx`, styles `frontend/src/groups.css`.


## Spaces V2 (communities and channels)
- **Frontend** for the Spaces V2 backend. API calls and types live in `frontend/src/api/spacesPro.ts`; styles in `frontend/src/spaces.css`; UI in `frontend/src/components/spaces/` (`SpaceView`, `SpacePostCard`, `SpaceComposer`, `Moderation`, `AdminSettings`, `Notifications`, `SpaceAdmin`, `SpaceDialogs`, `bits`) plus `pages/PublicChannel.tsx` (route `/c/:id`, no sign-in).
- **Header:** verified badge, category chip, notify menu (all / mentions / none), archived banner, welcome and rules banners (rules must be accepted before commenting or posting as a member), Moderation badge (pending requests + open reports) for staff.
- **Feed:** topic chips, tabs (Posts, Events, Gallery, Files, Saved, Mentions of me, and Scheduled / Drafts for editors) and a search box. Posts have event cards (Going / Maybe / Can't go, counts, Add to calendar as a client-side `.ics`, admins see who is coming), quiz polls, Save, Report, Share to feed (public channels), Copy link, and view tracking (IntersectionObserver, batched `POST views`, once per post per session).
- **Composer:** topic picker, Schedule, Save draft, Add event, Add quiz (mark the correct option); members can post in topics that allow it.
- **Staff:** Moderation sheet (reports, join requests with answers, member mute/kick/ban for admins, bans, activity log). Admin sheet: member search, roles (member/editor/moderator, Make admin for owners), settings (category, join mode and question, welcome, rules, slow mode, banned words, retention), topics, archive, JSON/CSV export, insights.
- **Notifications:** bell in the Communities header (REST + live `notification` WebSocket frame), Mark all read, and a Saved posts button.
- **Join and discover:** approval-mode spaces ask the question and show "Request sent"; Find channels has category filter, New/Trending/Popular sort and verified badges. `/login?next=/c/<id>` returns to the page after sign-in.
- Tests: `frontend/src/api/spacesPro.test.ts` (calendar file). Not covered by e2e yet.

## Thread comments and profile background

- **Threaded replies.** Every reply on a post page has its own Reply button, an inline composer and a "View N replies" toggle, so a conversation can go several levels deep (the fourth level opens as its own thread page).
- **Profile background.** On your own profile, "Change profile background" lets you pick one of 12 styles, a custom colour, or upload a picture (stored through the media store). Visitors see it too. API: `PATCH /api/social/me/` with `banner` (`""`, `bn-0`..`bn-11`, `#rrggbb`) and `banner_media_id` (or `"remove"`). Migration `social/0003`.

## Scheduled jobs to run (cron or a PythonAnywhere scheduled task)

    python manage.py space_jobs                 # publish scheduled community posts, expire items (every 5 min)
    python manage.py send_scheduled_messages    # deliver scheduled group messages (every minute)
    python manage.py purge_expired_messages     # delete disappearing group messages (every 10 min)

## V3.12 QR device linking
Sign in a new device without the backup passphrase, like WhatsApp Web. On the Login page choose **Link with QR code**: the new device makes an ephemeral `nacl.box` key pair and shows `myy-link:<code>:<base64 public key>` as a QR code (also as copyable text). On a signed-in device open **Settings > Linked devices > Link a device**, scan (or paste) it, check the device name and approve. The signed-in device seals the identity secret key with `nacl.box` to the new device's key; the server only relays that ciphertext and never sees the key or any passphrase. The new device opens the box, checks the key matches the account's published public key, stores it like a restored key and is signed in (a normal session; the `MAX_DEVICES` rule applies and the least recently used device is signed out).
- Requests live 2 minutes, are single use (deleted when collected), approval needs a signed-in user, the poll secret is compared in constant time and only its hash is stored. Start is limited to 10 codes per IP per 10 minutes (`LINK_START_LIMIT`) plus DRF scopes `link_start`, `link_poll`, `link_approve`.
- Code: `accounts.LinkRequest` (migration 0005), `accounts/tests_link.py`, `src/lib/linking.ts`, `components/LinkWithQr.tsx`, `components/LinkedDevices.tsx`, `linking.css`. Browser test: `frontend/e2e/link.e2e.cjs`.
- Limits: anyone who can get you to approve their code gets your key, so the dialog asks you to confirm the device name and that you are holding it. The signed-in device must hold the key locally. Camera scanning needs https; the paste fallback always works.

## V3.13 Live location upgrade
- **Share live for 15 minutes, 1 hour or 8 hours** (segmented control in the Location dialog) with an optional caption. Works the same in 1:1 chats and groups: the location is a normal encrypted payload (`payload.location.live`) edited in place, so only members who can read the message see it.
- **Card + viewer**: the chat card shows an OpenStreetMap tile preview (static pin if tiles fail or you are offline). Tapping opens a full-screen "Live location" viewer (Leaflet, lazy-loaded in its own chunk, ~44 kB gzip, not in the main bundle) with a moving marker, accuracy circle, "last updated Ns ago", time left, **Open in Maps**, and **Stop sharing** for the sender. Animations respect `prefers-reduced-motion`.
- **Banner**: while you have an active share, "You are sharing your live location - Stop / Stop all" sits at the top of the app. `LiveLocationAgent` is battery-aware: updates every 15 s while you move, every 60 s when you have moved under 25 m.
- **Honest limits**: sharing only runs while MYY is open on the sender's device. Clear messages for permission denied, unsupported browser and insecure (non-HTTPS) context.
- **Tile host**: if you add a CSP, allow `img-src https://tile.openstreetmap.org` (the repo's nginx.conf sets no CSP today). OSM learns the approximate area from tile requests; follow the OSM tile usage policy for heavy use.
- **Server change (small)**: the 15 minute message edit window blocked live updates, so `PATCH /api/messages/<id>/` accepts `live: true` which extends the window to 8 h 5 min for the sender's own message. The server sees that a message is a live share and its duration bound, never the coordinates.
- Code: `lib/liveLocation.ts`, `components/chat/{LiveMap,LocationViewer,LiveShareBanner}.tsx`, `location.css`. Browser test: `frontend/e2e/location.e2e.cjs`.

## V3.14 UI polish

Global visual pass, no behaviour or accessible-name changes. A "V3.14 UI polish" layer at the end of `frontend/src/styles.css` adds shared tokens (radius scale `--r-*`, layered shadows `--sh-1..3`, focus ring, 150-220ms easing), a calmer type rhythm, consistent buttons/inputs/focus rings, rounder grouped chat bubbles with inline time and ticks, richer chat-list rows (unread emphasis, hover/active), blurred header bars, avatar sheen and presence dots, bottom-sheet dialogs on phones, AA-safe toasts and status pills, icon empty states, skeleton loaders (`RowSkeleton`, `Empty icon=...` in `components/Feedback.tsx`) and a refined login hero. `templates.css` gets per-template adjustments for all six templates. `prefers-reduced-motion` is respected.

## V3.15 Navigation redesign

The primary nav (`components/NavRail.tsx`, `nav.css`) is now a calm surface-coloured sidebar instead of a solid brand-colour bar. Items are rounded pills with a tinted active state and accent bar, split into "Menu" (Chats, Groups, Feed, Meetings, AI) and "Tools" (Contacts, Notes), with a profile card at the bottom (Settings). Wide desktop shows names and captions (collapsible, remembered), tablet a slim icon rail, and phones a bottom bar whose active tab shows a pill behind the icon, with the More sheet for the rest. Professional and Bold keep a dark rail, Aurora a frosted one. Accessible names and routes are unchanged.

## V3.16 Notifications center
One list at `/notifications` (bell item in the Tools group of the nav, with a live unread badge) for mentions, thread replies, tasks due and meeting invites. Filter chips (All, Mentions, Replies, Tasks due, Invites) show unread counts; rows are grouped Today / Yesterday / Earlier, unread rows are highlighted, clicking a row opens its link and marks it read, "Mark all read", delete by hover button or swipe left, skeleton and empty states, and new items arrive live over the websocket (`notification.new`). Missed calls (Calls feature) appear here too.
- Sources: `@mentions` and replies in the social feed, community comment mentions and comments on your post, due message reminders (`task`), meetings starting within 15 minutes (`task`), meeting invites (`invite`). `notifications.services.notify()` skips self-notifications and blocked pairs, dedupes by (user, kind, ref) and pushes the event.
- Privacy: titles and bodies are built from names, your own reminder note and post snippets only. Mentions inside end-to-end encrypted chats cannot be notified by the server (it cannot read them), so they never appear.
- The older per-community bell now lives at `/api/space-notifications/` (the old `/api/notifications/` path belongs to the unified list).
- Retention: `python manage.py notification_jobs` (run every minute; fires due reminders, meeting-soon notices, settles stale call rings) also deletes notifications older than 60 days.
- Code: `backend/notifications/`, `frontend/src/components/NotificationsPage.tsx`, `lib/notifStore.ts`, `api/notifications.ts`, `notifications.css`. Tests: `backend/notifications/tests.py`; browser test `frontend/e2e/notifications.e2e.cjs` (18 checks).

## V3.17 Calls history
- **Calls page** (`/calls`, "Calls" item in the Tools group of the nav, red badge for unseen missed calls; on phones the badge also sits on More). Tabs All | Missed, rows with avatar, name (red when missed), direction arrow, voice/video icon, relative time (exact date on hover, or on long-press on touch) and duration. Tapping a row opens Call back (voice), Video call back, Message and Remove from history. "Clear history" asks first. Opening the page marks everything seen. Live over the websocket (`call.log` frame); a toast "Missed call from X - Call back" appears when one arrives. Declined calls are listed but never raise the badge; the caller sees a cancelled call as "Cancelled", the callee as "Missed".
- Backend is the metadata-only `notifications.CallLog` (written from `chat/consumers.py` `_call`; no media), API in `notifications/calls.py` and `views.py`. A ringing call nobody settled for `STALE_SECONDS` (90 s, in `notifications/calls.py`) turns it into missed, lazily when listing and on the badge count, idempotently.
- Code: `api/calls.ts`, `lib/callsStore.ts`, `components/CallsPanel.tsx`, `calls.css`. Tests: `backend/chat/tests_calls.py`, `backend/notifications/tests.py`, browser `frontend/e2e/calls.e2e.cjs` (16 checks).

## V3.18 Confirm your name after sign-in

After the email code (also Google and QR sign-in), the app shows "Confirm your name" once per sign-in, prefilled with the current name, so it can be kept or changed before entering the app. New accounts still see "What should people call you?". The flag lives in sessionStorage (`lib/nameStep.ts`) and is cleared on logout; no backend change (`PATCH /api/me/` already saves `name`). Cron reminder: run `python manage.py notification_jobs` every minute (notifications for meetings starting soon, and cleanup of items older than 60 days).

## V3.19 Phone compulsory, one template, 16 palettes

- **Phone number is compulsory** (`PHONE_VERIFICATION_REQUIRED` now defaults to `true`). After the email code every account must enter a phone number and the 6-digit code sent by SMS (TextBee when `TEXTBEE_API_KEY` is set; see API_SETUP.md). Existing accounts without a verified number are stopped at the same screen. Set it to `false` to make it optional again. The Django test runner starts with it off, and the phone tests set it explicitly.
- **Only the Modern template remains** (template 1). The other five templates, their picker and their CSS were removed; `data-template="modern"` is always set.
- **16 colour palettes** (Indigo, Emerald, Rose, Ocean, Violet, Teal, Sunset, Crimson, Forest, Sky, Plum, Gold, Lime, Slate, Mint, Berry) in Settings > Appearance, each with light and dark.

## V3.20 Professional one-time-code screens

The email code and phone code screens use a six-box `OtpField` (`components/OtpField.tsx`): one invisible real input sits over the boxes, so typing, pasting, SMS/email autofill and screen readers work like a normal field. It shows a caret, a red shake on a wrong code, a masked email, a resend countdown and a "never share this code" note. The code email is now an HTML message (`accounts/templates/accounts/otp_email.html`) with the code in its subject and a plain-text fallback; the SMS text is unchanged so existing parsers keep working.

The code email (V3.21) is a table-based HTML message that works in Gmail, Outlook and Apple Mail: CSS-only logo (no images to block), preheader preview text, a large monospaced code, a "never share" notice, request time and IP, dark-mode colours and a phone layout. Previews: `docs/otp-email-light.png` and `docs/otp-email-dark.png`. Plain-text fallback included.
