# MYYCHAT: WhatsApp-like SaaS (Project Specification)

Stack: React (web) + Django + Django REST Framework + Django Channels + PostgreSQL + Redis + WebRTC

This file defines what the app does (functionalities) and what can be added later (future enhancements). No code is included yet.

---

## 1. Product Overview

A web-based messaging and calling SaaS similar to WhatsApp, with:
- Passwordless login (Google or email OTP) protected by a captcha
- Find people by phone number or email
- End-to-end encrypted (E2EE) chat
- Video calls with screen sharing and a personal whiteboard
- Conference calls with automatic attendance tracking and hand raise

---

## 2. Tech Stack

| Layer | Choice | Purpose |
|---|---|---|
| Frontend | React + Vite + TypeScript, Tailwind | Web UI (responsive, works on phone browsers) |
| Backend API | Django + Django REST Framework | Auth, users, contacts, groups, attendance |
| Real-time | Django Channels + Daphne/ASGI + Redis | Live messages, typing, presence, call signalling |
| Database | PostgreSQL | Users, contacts, encrypted messages, attendance |
| Cache / queue | Redis + Celery | OTP rate limits, background jobs, email sending |
| Calls (1-to-1) | WebRTC (peer-to-peer) + TURN server (coturn) | Video/audio/screen share |
| Calls (conference) | SFU such as LiveKit or mediasoup | Many participants without overloading browsers |
| Captcha | Cloudflare Turnstile or Google reCAPTCHA v3 | Block bots before OTP is sent |
| Email | SMTP (Gmail / Resend / SendGrid) | OTP delivery (console print in development) |
| Google login | Google OAuth 2.0 / OpenID Connect | One-click sign in |
| Encryption | libsodium (tweetnacl) in the browser | Client-side E2EE |
| Whiteboard | tldraw or Excalidraw, synced over WebSocket | Shared drawing during calls |
| Deployment | Docker Compose, Nginx, HTTPS | Production setup |

---

## 3. Functionalities

### 3.1 Authentication (no passwords)

**Login with Google**
- "Continue with Google" button, backend verifies the Google ID token.
- New users are created automatically; existing users are matched by email.

**Login with Email + OTP**
1. User enters email.
2. Captcha is solved on the page (required before any OTP is sent).
3. Backend verifies the captcha token server-side.
4. Backend generates a 6-digit OTP, stores only its hash, expires it in 5 minutes, and emails it.
5. User enters the OTP; on success the backend issues JWT access + refresh tokens (refresh token in httpOnly cookie).

**OTP security rules**
- Max 3 OTP requests per email per 15 minutes, and limits per IP.
- Max 5 wrong attempts, then the OTP is invalidated and a cooldown applies.
- OTP is single-use.
- Same response whether the email exists or not (prevents account enumeration).
- In development, the OTP is printed in the Django console; production uses SMTP.

**Profile setup (first login)**
- Name, profile photo, about/status, phone number (verified by OTP if SMS is added later).

**Session management**
- List active devices/sessions, log out one or all.

### 3.2 Contacts and User Search

- Search a user by **phone number** or **email address** (exact match).
- Result shows name, photo, and an "Add contact" / "Message" button.
- Privacy settings: who can find me by phone/email (Everyone / Contacts only / Nobody).
- Phone numbers are stored in E.164 format; emails are lower-cased.
- To protect privacy, lookups use a hashed index (for example HMAC of phone/email) so raw values are not exposed in logs.
- Contact requests with accept/decline (optional mode), block and unblock, report user.
- Rate limit search to prevent harvesting of the user database.
- Optional later: sync phone address book (hashed) to discover friends.

### 3.3 Messaging

- 1-to-1 chats and group chats (admins, members, group name/photo).
- Text, emoji, images, video, audio notes, documents (files encrypted before upload).
- Message status: sent, delivered, read.
- Typing indicator, online / last seen (with privacy controls).
- Reply, forward, delete for me / delete for everyone, edit within a time window.
- Message search (client-side over decrypted data).
- Unread counters, pinned chats, mute, archive.
- Offline delivery: encrypted messages queue on the server until the recipient connects.

### 3.4 End-to-End Encryption

- Each device generates an identity key pair in the browser; the **private key never leaves the device**.
- Public keys are uploaded to the server (key directory).
- 1-to-1: shared secret via X25519 key exchange, messages encrypted with XChaCha20-Poly1305 (libsodium). Recommended upgrade path: Signal Protocol (X3DH + Double Ratchet) for forward secrecy.
- Groups: per-group symmetric key, distributed to each member encrypted with their public key; rotate the key when members leave.
- Media: encrypt the file on the client with a random key, upload ciphertext, send the key inside the E2EE message.
- Server stores and relays **ciphertext only**; it cannot read content.
- Safety number / QR code to verify a contact's key.
- Private key backup: optional passphrase-encrypted backup so users can restore on a new device (otherwise history cannot be recovered).
- Calls: WebRTC media is encrypted with DTLS-SRTP by default; 1-to-1 calls are peer-to-peer. For SFU conferences, add insertable-streams E2EE if full end-to-end privacy is needed.

### 3.5 Video and Audio Calls (1-to-1)

- Start audio or video call from a chat.
- Signalling (offer/answer/ICE) through Django Channels WebSocket.
- Incoming-call ring, accept, decline, missed-call record in chat.
- Mute mic, turn camera on/off, switch camera/mic device.
- **Screen sharing** during a call (getDisplayMedia), with stop-sharing control.
- **Personal whiteboard**: a drawing canvas shown during the call, either private (just for me) or shared and live-synced with the other person. Tools: pen, shapes, text, eraser, colors, undo/redo, export as PNG.
- Network quality indicator and automatic reconnect.
- TURN server for users behind strict NATs.

### 3.6 Conference Calls

- Create a scheduled or instant meeting with a join link / meeting code.
- Host, co-host, and participant roles.
- Participant grid / speaker view, pin a participant.
- Host controls: mute participant, remove participant, lock meeting, end for all.
- Screen share by participants (host can limit who may share).
- Shared whiteboard for the whole meeting (host can allow or restrict editing).
- In-meeting chat.
- Waiting room (host admits people).

**Hand raise**
- Participant clicks "Raise hand"; a hand icon shows next to their name.
- Host sees an ordered queue of raised hands (first raised, first listed).
- Host or the participant can lower the hand.

**Attendance tracking**
- On join, record `joined_at`; on leave, record `left_at`.
- Supports multiple join/leave sessions per user (reconnects); total time is the sum of all sessions.
- Heartbeat every ~30 seconds so crashes and closed tabs still close the session correctly.
- Attendance rule (configurable by host): present if attended at least X% of the meeting duration, otherwise partial or absent.
- Attendance report per meeting: name, first join, last leave, total minutes, percentage, status.
- Export report as CSV or PDF; host-only access.

### 3.7 Notifications

- Browser push notifications (Web Push) for new messages and incoming calls.
- Email notification for missed calls or scheduled-meeting reminders.

### 3.8 Settings and Privacy

- Profile visibility, last seen, read receipts on/off.
- Blocked users list.
- Theme: light / dark.
- Delete account and export my data.

### 3.9 Admin / SaaS Features

- Django admin for support and moderation (no access to message content because it is encrypted).
- Plans: Free and Pro (limits on meeting size, duration, storage, recording).
- Subscription billing via Stripe (or local gateways such as JazzCash/Easypaisa if needed).
- Usage dashboard: active users, call minutes, storage used.
- Organizations/workspaces for teams and schools (multi-tenant).

---

## 4. Data Model (main tables)

- **User**: id, email, phone, name, photo, about, google_id, is_active, created_at
- **OTPRequest**: id, email, otp_hash, expires_at, attempts, used, ip
- **Device**: id, user, public_identity_key, last_active, user_agent
- **Contact**: owner, contact_user, status (pending/accepted/blocked)
- **Conversation**: id, type (direct/group), name, photo, created_by
- **ConversationMember**: conversation, user, role, joined_at
- **Message**: id, conversation, sender, ciphertext, nonce, type, created_at, status
- **Attachment**: id, message, encrypted_file_url, size, mime
- **Meeting**: id, host, title, code, scheduled_at, started_at, ended_at, settings
- **MeetingParticipant**: id, meeting, user, role
- **AttendanceSession**: id, meeting, user, joined_at, left_at, last_heartbeat
- **HandRaise**: id, meeting, user, raised_at, lowered_at
- **Subscription**: id, user/org, plan, status, renewed_at

---

## 5. API and WebSocket Outline

**REST**
- `POST /auth/google/`
- `POST /auth/otp/request/` (email + captcha token)
- `POST /auth/otp/verify/`
- `POST /auth/token/refresh/`, `POST /auth/logout/`
- `GET /users/search/?phone=` or `?email=`
- `GET/POST /contacts/`, `POST /contacts/{id}/block/`
- `GET/POST /conversations/`, `GET /conversations/{id}/messages/`
- `POST /keys/` (upload public key), `GET /keys/{user_id}/`
- `POST /meetings/`, `POST /meetings/{code}/join/`
- `GET /meetings/{id}/attendance/` and `/attendance/export/`

**WebSocket events**
- `message.send`, `message.delivered`, `message.read`, `typing`
- `presence.update`
- `call.offer`, `call.answer`, `call.ice`, `call.end`
- `meeting.join`, `meeting.leave`, `meeting.heartbeat`
- `meeting.hand_raise`, `meeting.hand_lower`
- `whiteboard.update`

---

## 6. Security Checklist

- HTTPS and WSS only; HSTS enabled.
- Captcha verified server-side before sending OTP.
- Hash OTPs; rate limit by email and IP.
- JWT with short expiry; refresh tokens in httpOnly, Secure, SameSite cookies.
- CSRF and CORS configured correctly; strict Content Security Policy.
- Input validation and file-type/size limits on uploads.
- Secrets in environment variables, never in the repository.
- Regular dependency updates and security audits.
- Have the cryptography design reviewed by a security professional before handling real user data.

---

## 7. Suggested Build Phases

1. **Foundation**: project setup, Docker, PostgreSQL, user model, Google login, email OTP + captcha.
2. **Contacts and chat**: search by phone/email, contacts, 1-to-1 chat over WebSocket.
3. **E2EE**: key generation, key directory, encrypted messages, safety numbers.
4. **Groups and media**: group chats, encrypted file sharing, read receipts.
5. **1-to-1 calls**: WebRTC signalling, TURN, screen share, whiteboard.
6. **Conferences**: SFU integration, roles, hand raise, attendance and reports.
7. **SaaS layer**: plans, billing, admin dashboard, notifications.
8. **Hardening and launch**: load testing, security review, monitoring, deployment.

---

## 8. Future Enhancements

**Messaging**
- Status/Stories (24-hour updates)
- Channels / broadcast lists and communities
- Voice message transcription
- Disappearing messages and view-once media
- Message reactions, polls, scheduled messages
- Starred messages and chat export
- Link previews generated on the client to protect privacy
- Multi-device sync with linked devices
- Phone-number verification via SMS/WhatsApp OTP
- Passkeys (WebAuthn) as an extra passwordless option

**Calls and meetings**
- Cloud or local recording with consent notice
- Live captions and translation
- Background blur and virtual backgrounds
- Noise cancellation
- Breakout rooms
- Polls, Q&A, and reactions in meetings
- Calendar integration (Google/Outlook) and automatic reminders
- Webinar mode with large audiences (view-only attendees)
- Meeting notes and AI summaries
- Attendance integrations (LMS, HR systems) and automatic grading rules
- Auto-generated attendance certificates

**Platform**
- Mobile apps (React Native or Flutter) and desktop app (Electron/Tauri)
- Progressive Web App with offline support
- Bots and a public API / webhooks for businesses
- Business profiles, catalogs, and a verified badge
- In-app payments
- Multi-language support (including Urdu, RTL layout)
- Admin analytics and abuse detection (without reading message content)
- Self-hosted / on-premise enterprise edition
- Compliance features: audit logs, data retention policies, GDPR tools

---

## 9. Key Decisions to Revisit

- **Signal Protocol vs simple X25519 box**: start simple, move to Double Ratchet for forward secrecy.
- **P2P mesh vs SFU for groups**: mesh is fine up to about 4 people; use an SFU beyond that.
- **Phone discovery privacy**: balance easy discovery with anti-scraping rules.
- **Key backup**: convenience vs strict security.
