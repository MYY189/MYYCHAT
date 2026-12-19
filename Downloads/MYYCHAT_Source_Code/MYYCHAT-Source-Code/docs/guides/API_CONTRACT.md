# MYYCHAT API Contract (source of truth for backend + frontend)

Base: REST under `/api/`, WebSockets under `/ws/`. In dev the Vite server proxies `/api`, `/ws`, `/media` to Django (Daphne) on `127.0.0.1:8000`, so everything is same-origin (cookies work).
All JSON. Timestamps are ISO-8601 UTC strings. IDs are integers unless stated. Errors: HTTP 4xx with `{"detail": "message"}` (DRF default; validation errors may be `{"field": ["msg"]}`).
Auth: `Authorization: Bearer <access>` on all endpoints except `/api/auth/*` (noted) and `/api/ice-servers/`.

## 0. Environment / settings (backend)
- `DATABASE_URL` (postgres) else SQLite `db.sqlite3`.
- `REDIS_URL` else in-memory channel layer + local-memory cache (single process dev).
- `DJANGO_SECRET_KEY`, `DEBUG` (default 1 in dev), `ALLOWED_HOSTS`, `CORS_ALLOWED_ORIGINS`/`CSRF_TRUSTED_ORIGINS`.
- Email: if `EMAIL_HOST` set -> SMTP (`EMAIL_PORT`, `EMAIL_HOST_USER`, `EMAIL_HOST_PASSWORD`, `EMAIL_USE_TLS`, `DEFAULT_FROM_EMAIL`), else console backend (OTP printed in server console, AND logged with `logger.warning("DEV OTP for %s: %s")`).
- `CAPTCHA_PROVIDER` = `builtin` (default; server-generated SVG captcha, no keys needed) | `turnstile` | `recaptcha`; `CAPTCHA_SECRET`, `CAPTCHA_SITE_KEY`.
- `GOOGLE_CLIENT_ID` (empty => Google login endpoint returns 503 `{"detail":"Google login not configured"}`).
- `SEARCH_HASH_KEY` (HMAC key for phone/email lookup hashes; defaults to SECRET_KEY).
- `STUN_URLS` (default `stun:stun.l.google.com:19302`), optional `TURN_URL`, `TURN_USERNAME`, `TURN_CREDENTIAL`.
- Access token lifetime 15 min, refresh 30 days. Refresh token is an httpOnly cookie `refresh_token` (Path `/api/auth/`, SameSite=Lax, Secure when not DEBUG). Access token returned in JSON and kept in memory by the frontend.
- Media uploads in `MEDIA_ROOT`, served at `/media/` (encrypted blobs only).

## 1. Auth (no password)

### GET /api/auth/config/  (public)
`{"google_client_id": "...", "captcha": {"provider": "builtin|turnstile|recaptcha", "site_key": "..."}}`

### GET /api/auth/captcha/  (public, builtin captcha only)
Returns `{"captcha_id": "uuid", "svg": "<svg ...>...</svg>"}`. 5 distorted alphanumeric chars (no 0/O/1/I), case-insensitive, valid 5 min, single use, stored in cache. 404 if provider != builtin.

### POST /api/auth/otp/request/  (public)
Body: `{"email": "a@b.com", "captcha_id": "...", "captcha_answer": "..."}` for builtin, or `{"email": "...", "captcha_token": "..."}` for turnstile/recaptcha.
Captcha is verified FIRST; failure -> 400 `{"detail":"Captcha failed"}` and no OTP is sent/generated.
Then: lowercases email; max 3 requests / email / 15 min and 10 / IP / 15 min (429 `{"detail": "...", "retry_after": seconds}`); creates 6-digit OTP (secrets), stores HMAC hash, expires in 5 min, invalidates earlier unused OTPs for that email; sends email. Response always `200 {"detail": "If the email is valid, a code has been sent."}` (identical whether or not the user exists).

### POST /api/auth/otp/verify/  (public)
Body `{"email": "...", "otp": "123456"}`. Constant-time compare. 5 wrong attempts invalidates the OTP (400 `{"detail":"Too many attempts. Request a new code."}`). Single use. Creates the user if new (name defaults to the email local part).
200: `{"access": "<jwt>", "user": <Me>, "is_new": true|false}` + sets `refresh_token` cookie. Creates a `RefreshSession` (device label from User-Agent, ip).

### POST /api/auth/google/  (public)
Body `{"credential": "<Google ID token>"}`. Verify with google-auth against `GOOGLE_CLIENT_ID`, require `email_verified`. Match by `google_id` then by email; create otherwise (name/avatar from Google). Same 200 shape as otp/verify.

### POST /api/auth/refresh/  (public; uses cookie)
200 `{"access": "<jwt>", "user": <Me>}`; rotates the refresh cookie. 401 if missing/invalid/revoked.

### POST /api/auth/logout/  -> 204, revokes current refresh session, clears cookie.
### POST /api/auth/logout-all/  (auth) -> 204, revokes all of the user's sessions.
### GET /api/auth/sessions/  (auth)
`[{"id": 1, "device": "Chrome on Linux", "ip": "1.2.3.4", "created_at": "...", "last_used_at": "...", "current": true}]`
### DELETE /api/auth/sessions/{id}/  (auth) -> 204

JWT claims: `sub` user id, `exp`, `type: "access"`. HS256 with SECRET_KEY (PyJWT).

## 2. Profile

`<Me>` = `{"id", "email", "name", "phone": "+923001234567"|null, "about", "avatar_url": string|null, "privacy": {"find_by_phone": "everyone|contacts|nobody", "find_by_email": "everyone|contacts|nobody", "show_last_seen": bool, "read_receipts": bool}, "plan": "free|pro", "limits": {"max_meeting_participants": 8, "max_meeting_minutes": 60}, "created_at"}`
(free: 8 participants / 60 minutes; pro: 50 / 600; limits enforced for participants at join; minutes informational.)
`<UserPublic>` = `{"id", "name", "avatar_url", "about", "is_contact": bool, "email"?: only if viewer is a contact}`

### GET /api/me/ -> Me
### PATCH /api/me/  body any of `name, about, phone, avatar_url, privacy{...}`; phone normalized to E.164 (regex `^\+[1-9]\d{7,14}$`, strip spaces/dashes, 400 if invalid; 400 if taken by another user). Updates the hashed lookup columns.
### POST /api/me/avatar/  multipart `file` (image <=2MB) -> Me (avatar_url set).
### DELETE /api/me/  -> 204 deletes account and data.
### GET /api/me/export/  -> JSON download of the user's profile, contacts, conversation list (ciphertext only).

## 3. User search & contacts

### GET /api/users/search/?phone=<E.164 or national with +>  or  ?email=<email>
Exact match through HMAC hash columns (`phone_hash`, `email_hash`), never LIKE. Exactly one param required (400 otherwise). Excludes self, users who blocked the requester, and users whose privacy for that field is `nobody`, or `contacts` unless the searcher is already in their contacts. Throttle 30/min/user. -> `{"results": [<UserPublic>]}` (0 or 1 item).

### Contacts (one-directional list, instantly "accepted")
- GET /api/contacts/ -> `[{"user": <UserPublic>, "created_at"}]`
- POST /api/contacts/ `{"user_id": 5}` -> 201 same item (400 if self/blocked)
- DELETE /api/contacts/{user_id}/ -> 204
- POST /api/contacts/{user_id}/block/ -> 204 (also removes contact); POST /api/contacts/{user_id}/unblock/ -> 204
- GET /api/contacts/blocked/ -> `[<UserPublic>]`
- POST /api/users/{user_id}/report/ `{"reason": "..."}` -> 201

## 4. End-to-end encryption (client-side crypto; server stores ciphertext/keys only)
Primitives (tweetnacl in the browser): identity key pair = `nacl.box.keyPair()` (X25519). 1-to-1 message: `nacl.box(msg, nonce, theirPublic, mySecret)`. Group/meeting chat: random 32-byte group key, `nacl.secretbox`. Group key wrapped per member with `nacl.box` using the creator's secret and the member's public key (wrapper stores the wrapper's public key). All binary values are base64 strings. Server never sees plaintext or private keys.

### PUT /api/keys/me/  (auth)
Body `{"public_key": "<b64 32 bytes>", "backup": {"salt": "<b64>", "nonce": "<b64>", "ciphertext": "<b64>", "iterations": 310000} | null}`.
`backup` = secret key encrypted client-side with a passphrase-derived key (PBKDF2-SHA256 via WebCrypto -> `nacl.secretbox`); optional. Replaces the stored key. -> `{"public_key", "has_backup": bool, "updated_at"}`
### GET /api/keys/me/ -> `{"public_key": ...|null, "backup": {...}|null}`
### GET /api/keys/{user_id}/ -> `{"user_id", "public_key", "updated_at"}` (404 if none). Requires shared conversation or contact relation or successful search (keep simple: any authenticated user).

## 5. Conversations & messages

`<Message>` = `{"id", "conversation_id", "sender_id", "type": "text|image|file|audio|call|system", "ciphertext": "<b64>"|"" (when deleted), "nonce": "<b64>", "key_version": 1, "attachment": {"id", "url", "size", "mime"}|null, "reply_to": id|null, "client_id": string|null, "created_at", "edited_at": null|ts, "deleted": bool}`
(For direct chats, `ciphertext` is a nacl.box with sender=`sender_id`'s key, recipient=other member's key. For groups, secretbox under the group key of `key_version`. Anything private — text, file names, attachment keys — lives inside the ciphertext JSON.)

`<Conversation>` = `{"id", "type": "direct|group", "name": string|null (group), "avatar_url": null, "key_version": 1, "members": [{"user": <UserPublic>, "role": "admin|member", "wrapped_keys": {"1": {"nonce","ciphertext","sender_public_key"}} (only the REQUESTER'S own wrapped_keys are included; others `{}`), "last_read_message_id": int|null, "last_delivered_message_id": int|null}], "last_message": <Message>|null, "unread_count": int, "muted": bool, "pinned": bool, "archived": bool, "updated_at"}`

- GET /api/conversations/ -> `[<Conversation>]` ordered by last activity desc.
- POST /api/conversations/ direct: `{"type":"direct","user_id":5}` -> get-or-create (200/201), 400 if blocked either way.
- POST /api/conversations/ group: `{"type":"group","name":"Team","member_ids":[5,6],"wrapped_keys":{"<user_id incl. creator>":{"nonce","ciphertext","sender_public_key"}}}` -> 201 (version 1 key). Creator = admin.
- GET /api/conversations/{id}/ -> Conversation
- PATCH /api/conversations/{id}/ `{"name"?, "muted"?, "pinned"?, "archived"?}` (name: admin only; flags are per-member)
- POST /api/conversations/{id}/members/ `{"user_id", "wrapped_keys": {"<current version>": {...}}}` admin only; new member gets current key only.
- DELETE /api/conversations/{id}/members/{user_id}/ admin removes someone, or user leaves (own id). Body optional `{"key_version": N+1, "wrapped_keys": {"<uid>": {...}}}` — rotation: when provided, bumps `key_version` and stores wrapped key N+1 for each remaining member in the map.
- GET /api/conversations/{id}/messages/?before=<message_id>&limit=50 -> `{"results": [<Message>], "has_more": bool}` ascending order within the page; page is the newest 50 before `before`.
- POST /api/conversations/{id}/messages/ REST fallback with same body as ws `message.send` (minus `type` key) -> 201 Message; also broadcasts.
- POST /api/conversations/{id}/read/ `{"message_id": int}` -> 204 (also done via ws).
- DELETE /api/messages/{id}/ -> 204; sender only; sets deleted=true, empties ciphertext; broadcasts `message.deleted`.
- PATCH /api/messages/{id}/ `{"ciphertext","nonce"}` sender only within 15 min -> Message (edited_at set); broadcasts `message.edited`.
- POST /api/attachments/ multipart `file` (already encrypted blob, <=25MB, any content type stored as application/octet-stream) -> 201 `{"id", "url", "size", "mime": "application/octet-stream"}`. Message then references `attachment_id`; the real name/mime/key/nonce are inside the message ciphertext.

Delivery/read status is derived by clients: a message with id <= member.last_delivered_message_id is delivered; <= last_read_message_id is read (for groups use min across other members).

## 6. Main WebSocket: `/ws/?token=<access jwt>`
Reject (close 4401) if token invalid. On connect: join group `user_<id>`, mark online (presence), mark all pending messages for the user as delivered and broadcast `message.status` to senders. On last disconnect: update `last_seen`, broadcast presence to contacts/conversation partners.
All frames are JSON objects with a `type` field.

Client -> server:
- `{"type":"message.send","conversation_id":1,"msg_type":"text","ciphertext":"..","nonce":"..","key_version":1,"attachment_id":null,"reply_to":null,"client_id":"uuid"}` -> sender gets `message.ack`, all members (incl. sender's other tabs) get `message.new`.
- `{"type":"typing","conversation_id":1,"is_typing":true}`
- `{"type":"message.read","conversation_id":1,"message_id":42}`
- `{"type":"ping"}` -> `{"type":"pong"}`
- Call signaling (1-to-1), all carry `to_user_id` and `call_id` (uuid): `call.invite` (+`video` bool), `call.accept`, `call.reject`, `call.offer` (+`sdp`), `call.answer` (+`sdp`), `call.ice` (+`candidate`), `call.end`, `call.media` (+`audio`,`video`,`screen` bools), `call.whiteboard` (+`action`: `add|remove|clear` , `stroke`, `id`). Server adds `from_user_id` (and `from_name`) and forwards to `user_<to_user_id>` only if the two users share a conversation or are contacts and neither blocked the other; if the target has no live connection for `call.invite`, reply `{"type":"call.unavailable","call_id":..}`.

Server -> client:
- `message.new` `{"type":"message.new","message":<Message>}`
- `message.ack` `{"type":"message.ack","client_id":"uuid","message":<Message>}`
- `message.status` `{"type":"message.status","conversation_id":1,"user_id":5,"last_delivered_message_id":42|null,"last_read_message_id":40|null}`
- `message.deleted` `{"type":"message.deleted","conversation_id":1,"message_id":42}`; `message.edited` `{"type":"message.edited","message":<Message>}`
- `conversation.updated` `{"type":"conversation.updated","conversation":<Conversation>}` (new group, member changes, key rotation)
- `typing` `{"type":"typing","conversation_id":1,"user_id":5,"is_typing":true}`
- `presence` `{"type":"presence","user_id":5,"online":true,"last_seen":"..."|null}` (last_seen null when user hides it)
- `call.*` forwarded frames as above plus `from_user_id`, `from_name`; `call.unavailable`
- `error` `{"type":"error","detail":"..."}` (non-fatal)

## 7. Meetings (conference calls) — mesh WebRTC, signaling via Channels

`<Meeting>` = `{"id","code":"abc-defg-hij","title","host": <UserPublic>,"status":"scheduled|live|ended","scheduled_at":null|ts,"started_at":null|ts,"ended_at":null|ts,"settings":{"waiting_room":bool,"allow_screen_share":"all|host","allow_whiteboard_edit":"all|host","attendance_threshold_pct":75,"max_participants":8},"created_at","my_role":"host|cohost|participant"|null,"link":"/meet/<code>"}`

- POST /api/meetings/ `{"title","scheduled_at"?,"settings"?{...}}` -> 201 Meeting (host = creator; max_participants clamped to plan limit).
- GET /api/meetings/ -> meetings I host or participated in, newest first.
- GET /api/meetings/{code}/ -> Meeting (any authenticated user with the code).
- POST /api/meetings/{code}/join/ -> `{"meeting": <Meeting>, "role": "...", "admitted": bool, "ice_servers": [...]}`. 403 if ended / locked (non-host) / full. Creates `MeetingParticipant` if absent. If `waiting_room` and user is not host/cohost -> `admitted=false` until host admits via ws (the ws still connects but receives limited frames). The first host join sets status `live` and `started_at`.
- POST /api/meetings/{code}/end/ host -> 204 (closes all attendance sessions, broadcasts `ended`).
- GET /api/meetings/{code}/attendance/ host/cohost ->
 `{"meeting": <Meeting>, "duration_seconds": N, "threshold_pct": 75, "rows": [{"user": <UserPublic with email>, "first_join": ts, "last_leave": ts|null, "total_seconds": N, "percentage": 0-100 float, "sessions": N, "status": "present|partial|absent", "hand_raises": N}]}`
 Duration = (ended_at or now) - started_at. A user's total is the sum of their session intervals clipped to the meeting window; sessions with `left_at` null and a stale heartbeat (>90 s) are closed at `last_heartbeat`; sessions of an ended meeting closed at `ended_at`. status = `present` if percentage >= threshold, `partial` if > 0, else `absent`. Percentage capped at 100.
- GET /api/meetings/{code}/attendance/export/?format=csv -> CSV download (`name,email,first_join,last_leave,total_minutes,percentage,status,hand_raises`).
- GET /api/ice-servers/ (public) -> `{"ice_servers":[{"urls":["stun:..."]}, {"urls":"turn:..","username":"..","credential":".."}]}`

### Meeting WebSocket: `/ws/meeting/<code>/?token=<access jwt>`
On connect (must have a participant row and meeting not ended; else close 4403): creates `AttendanceSession(joined_at=now,last_heartbeat=now)` and announces. On disconnect: closes the session (`left_at=now`), lowers that user's hand, broadcasts `participant.left`. Heartbeat every 30 s keeps `last_heartbeat` fresh.

Client -> server:
- `{"type":"heartbeat"}`
- `{"type":"hand.raise"}` / `{"type":"hand.lower","user_id"?}` (user_id lets host/cohost lower anyone; omitted = self). Persists `HandRaise(raised_at,lowered_at)`.
- `{"type":"signal","to_user_id":5,"kind":"offer|answer|ice","data":{...}}` -> forwarded as `signal` with `from_user_id`.
- `{"type":"media.state","audio":bool,"video":bool}`
- `{"type":"screenshare.state","sharing":bool}` (rejected with `error` if setting `allow_screen_share == "host"` and sender is not host/cohost)
- `{"type":"chat","text":"hi"}` (in-meeting chat; plaintext in this transport, documented limitation — TLS only)
- `{"type":"whiteboard.update","action":"add|remove|clear","stroke":{...},"id":"..."}` (rejected unless `allow_whiteboard_edit=="all"` or host/cohost). Server keeps the current stroke list (<=2000 strokes) in `Meeting.whiteboard` JSON.
- Host/cohost only: `{"type":"host.mute","user_id"}`, `{"type":"host.remove","user_id"}`, `{"type":"host.lock","locked":bool}`, `{"type":"host.admit","user_id"}`, `{"type":"host.deny","user_id"}`, `{"type":"host.role","user_id","role":"cohost|participant"}` (host only), `{"type":"host.end"}`.

Server -> client:
- `meeting.state` (sent to the connecting socket) `{"type":"meeting.state","you":{"user_id","role","admitted"},"locked":false,"participants":[{"user_id","name","avatar_url","role","audio":true,"video":true,"sharing":false,"joined_at","hand_raised_at":null|ts}],"waiting":[{"user_id","name"}] (hosts only),"hands":[user_id,...] ordered by raised_at,"whiteboard":[stroke,...],"started_at"}`
- `participant.joined` `{"type":"participant.joined","participant":{...same shape...}}`, `participant.left` `{"type":"participant.left","user_id":5}`, `participant.updated` (role/media/sharing changes) `{"type":"participant.updated","participant":{...}}`
- `hand.raised` `{"type":"hand.raised","user_id":5,"raised_at":".."}`, `hand.lowered` `{"type":"hand.lowered","user_id":5}`
- `signal` `{"type":"signal","from_user_id":5,"kind":"offer","data":{...}}`
- `chat` `{"type":"chat","user_id":5,"name":"A","text":"hi","at":"ts"}`
- `whiteboard.update` same fields as client frame plus `user_id`
- `waiting` (to hosts) `{"type":"waiting","user_id","name"}`; `admitted` / `denied` (to the user); `muted` (to target: client must mute mic); `removed` (to target; server then closes with 4403); `locked` `{"type":"locked","locked":bool}`; `ended` `{"type":"ended"}` (server closes after).
- `error`

WebRTC topology: full mesh. When a participant joins, EXISTING participants do NOT send offers; the NEW joiner creates an `RTCPeerConnection` to each participant in `meeting.state.participants` and sends the `offer` (deterministic initiator = the newcomer). Screen share = replace/add a video track via `replaceTrack` or a second track + `screenshare.state`. Practical limit ~8 participants (documented; swap in an SFU such as LiveKit for more).

## 8. Whiteboard stroke format (shared by meetings and 1:1 calls)
`{"id":"uuid","user_id":5,"tool":"pen|line|rect|ellipse|text|eraser","color":"#111111","width":3,"points":[[x,y],...] (pen/eraser, normalized 0..1 of canvas w/h), "x":0.1,"y":0.1,"w":0.2,"h":0.1 (shapes: normalized), "x2","y2" (line), "text":"..","size":0.03 (text)}`
Undo = `remove` of own last stroke id. Whiteboard has "private" mode (local only, never sent) and "shared" mode (broadcast).

## 9. Django project layout (backend/)
`config/` (settings.py, urls.py, asgi.py), apps: `accounts` (User, OTPRequest, RefreshSession, auth views, captcha, google, profile, keys, contacts, search), `chat` (Conversation, ConversationMember, Message, Attachment, consumers for `/ws/`, REST), `meetings` (Meeting, MeetingParticipant, AttendanceSession, HandRaise, consumers for `/ws/meeting/<code>/`, attendance report + CSV), plus `Subscription`/plan in accounts. `requirements.txt`, `manage.py`, `Dockerfile`, `.env.example`, tests in each app.

---
# V2 additions: reactions, threads, pins, bookmarks, polls, announcements, folders, reminders, search

Encryption rule: the server never sees message text. These features therefore store only METADATA the server may see
(emoji, option numbers, message ids, folder names the user typed, reminder times). Question/option text of a poll and the
text of an announcement live inside the normal encrypted message ciphertext. Text/link search runs on the client.
Errors keep the usual `{"detail": "..."}` shape. All endpoints require auth and conversation membership unless noted;
non-members get 404.

## V2.1 Message JSON additions
`<Message>` gains (for every message in every list, ack, ws frame):
- `thread_id`: int|null — id of the thread ROOT this message replies in (null for normal messages and for roots)
- `reply_count`: int — number of thread replies (only meaningful on roots, else 0)
- `reactions`: `[{"emoji":"👍","user_ids":[1,2]}]` ordered by first reaction time; `[]` if none or deleted
- `pinned`: bool
- `bookmarked`: bool — for the requesting user only (on ws broadcasts always false; clients keep their own state)
- `poll`: null | `<Poll>` for type "poll"
- `type` can now also be `"poll"` and `"announcement"`.
`<Poll>` = `{"option_count":3,"multiple":false,"closes_at":null|ts,"closed_at":null|ts,"votes":{"0":[1,2],"1":[],"2":[3]},"my_votes":[0]}`
(`my_votes` is for the requester; on ws broadcasts it is `[]` and clients compute their own from `votes`.)
`<Conversation>` gains `announce_only: bool` (default false) and `pinned_count: int`.

## V2.2 Reactions (one reaction per user per message)
- `PUT /api/messages/{id}/reaction/` body `{"emoji":"👍"}` sets, replacing any earlier reaction by the same user; `{"emoji":null}` clears. 
  Same emoji sent again keeps it (idempotent; the client decides toggling). Validation: string, 1–16 chars, not made only of ASCII letters/digits. Cannot react to deleted messages (400). Returns `{"message_id","reactions":[...]}`.
- WS broadcast to all members: `{"type":"reaction.updated","conversation_id":1,"message_id":9,"reactions":[...]}`.

## V2.3 Threads
- ws `message.send` and REST message POST accept optional `"thread_id": <root message id>`. Root must be in the same conversation, not deleted, and itself not a reply (thread_id null) — else 400 `{"detail":"Invalid thread."}`. Thread replies are normal messages that ALSO stay in the main timeline (unread counts, last_message, receipts unchanged).
- `GET /api/messages/{root_id}/thread/?before=<id>&limit=50` -> `{"root": <Message>, "results":[<Message> ascending], "has_more": bool}` (404 if id is not a root).
- WS after a reply is stored: normal `message.new` plus `{"type":"thread.updated","conversation_id":1,"root_id":9,"reply_count":3}`. Deleting a reply decrements reply_count (and emits thread.updated).

## V2.4 Pins (shared by the conversation)
- `PUT /api/messages/{id}/pin/` body `{"pinned": true|false}`. Any member may pin/unpin, in groups too. Max 5 pinned per conversation (400 `{"detail":"You can pin up to 5 messages."}`). Cannot pin deleted messages. Returns `{"message_id","pinned","pinned_count"}`.
- `GET /api/conversations/{id}/pins/` -> `[{"message": <Message>, "pinned_by": user_id, "pinned_at": ts}]` newest pin first.
- WS: `{"type":"pin.updated","conversation_id":1,"message_id":9,"pinned":true,"pinned_by":2,"pinned_count":3}`. Deleting a message removes its pin (and emits pin.updated).

## V2.5 Bookmarks (private to the user)
- `PUT /api/messages/{id}/bookmark/` body `{"bookmarked": true|false, "note"?: "<=200 chars"}` -> `{"message_id","bookmarked","note"}`.
- `GET /api/bookmarks/?before=<bookmark id>&limit=50` -> `{"results":[{"id","message": <Message>, "conversation_id","note","created_at"}],"has_more"}` newest first; messages deleted for everyone are omitted.
- WS to the user's other tabs only: `{"type":"bookmark.updated","message_id":9,"conversation_id":1,"bookmarked":true}`.

## V2.6 Polls
- Create: ws `message.send` / REST with `"msg_type":"poll"` plus `"poll":{"option_count":3,"multiple":false,"closes_at":null|ISO}`; `option_count` 2–12; `closes_at` optional, in the future and within 30 days. The question and option labels are inside `ciphertext`. A `Poll` row is created with the message.
- `PUT /api/messages/{id}/vote/` body `{"options":[0,2]}` replaces the user's votes (empty list clears). Indexes must be unique ints in `0..option_count-1`; more than one index when `multiple` is false -> 400. 400 `{"detail":"This poll is closed."}` if closed or past closes_at. -> `<Poll>` for the requester.
- `POST /api/messages/{id}/poll/close/` creator only (403 otherwise) -> `<Poll>`; idempotent.
- WS broadcast: `{"type":"poll.updated","conversation_id":1,"message_id":9,"poll":<Poll with my_votes=[]>}` after every vote/close.
- Votes are not anonymous: members see who voted for which option NUMBER.

## V2.7 Announcements
- msg_type `"announcement"`: only group admins may send (403 `{"detail":"Only admins can post announcements."}`; direct chats 400 `{"detail":"Announcements are for groups."}`). Normal encrypted ciphertext; clients render it highlighted.
- `PATCH /api/conversations/{id}/` accepts `{"announce_only": bool}` (admin only, groups only, 403 otherwise). When true, non-admin members get 403 `{"detail":"Only admins can send messages in this group."}` on every message send (REST and ws -> ws `error` frame). Emits `conversation.updated`.
- `GET /api/conversations/{id}/announcements/?before=<id>&limit=50` -> `{"results":[<Message> newest first],"has_more"}`.

## V2.8 Chat folders (private to the user)
`<Folder>` = `{"id","name","order","conversation_ids":[3,5]}`
- `GET /api/folders/` -> `[<Folder>]` ordered by `order`, then id.
- `POST /api/folders/` `{"name": "Work", "conversation_ids": []}` -> 201. Name 1–30 chars after trimming, unique per user case-insensitively, max 20 folders (400 otherwise). `conversation_ids` must all be conversations the user is a member of (400 otherwise). A conversation may be in several folders.
- `PATCH /api/folders/{id}/` any of `name`, `conversation_ids` (replaces the full set), `order` (int) -> `<Folder>`. `DELETE /api/folders/{id}/` -> 204 (conversations are untouched).
- WS to the user's other tabs after any change: `{"type":"folders.updated","folders":[<Folder>]}`. Leaving/removal from a conversation drops it from the user's folders.

## V2.9 Reminders (private to the user)
`<Reminder>` = `{"id","message_id","conversation_id","remind_at","note","fired_at":null|ts,"created_at"}`
- `POST /api/reminders/` `{"message_id":9,"remind_at":"<ISO UTC>","note":"<=140 chars, optional"}` -> 201. remind_at must be at least 5 seconds in the future and within 1 year; user must be a member of the message's conversation; max 100 pending; the message must not be deleted.
- `GET /api/reminders/?status=pending` (default) or `status=all` -> `[<Reminder>]` ordered by remind_at.
- `POST /api/reminders/{id}/snooze/` `{"remind_at": ...}` -> `<Reminder>` (clears fired_at). `DELETE /api/reminders/{id}/` -> 204 (cancel or dismiss).
- Delivery: the main ws consumer checks every 15 s (and on connect) for the user's reminders with `remind_at <= now` and `fired_at is null`, sets `fired_at`, and sends `{"type":"reminder.due","reminder":<Reminder>}` to the user's group. Not delivered by email in this version: it fires when the user is online or next connects. Management command `fire_due_reminders` (no-op placeholder for cron) is NOT needed.
- WS to the user's group after create/snooze/delete: `{"type":"reminder.updated","reminder":<Reminder>|null,"deleted_id":int|null}`.

## V2.10 Search (metadata filters on the server, text/links on the client)
- `GET /api/search/messages/?conversation_id=&types=image,file,audio,poll,announcement,text&sender=<user id>&from=<ISO>&to=<ISO>&before=<message id>&limit=100` -> `{"results":[<Message> newest first],"has_more"}`. Only conversations the user belongs to; deleted messages excluded; `limit` max 200. The client decrypts results and filters text, file names and links locally.
- The existing `GET /api/conversations/{id}/messages/` also accepts `types`, `sender`, `from`, `to` filters (same semantics) when present.


## V3 Meeting pack and rich messages
- Main WS client frame `call.group {to_user_id, call_id, code, title}`: invites one person to a meeting from a 1:1 call. Sender must be a member of the meeting, target online and not blocked. Server relays it as `call.group` (with `from_user_id`, `from_name`) or replies `call.unavailable {call_id, to_user_id, reason: "offline"|"blocked", group}`.
- `call.unavailable` now also carries `reason`, `to_user_id` and `group` for 1:1 invites.
- Meeting WS client frames: `caption {text, final}`, `captions.set {on}`, `host.transcript {on}`, `host.breakout.start {rooms[], assign?}`, `host.breakout.move {user_id, room}`, `host.breakout.end`. Server frames: `caption`, `captions.state`, `transcript.state`, `breakout.state`; `meeting.state` adds `transcript_on`, `captions_on`, `breakouts`.
- REST: `GET|POST /api/meetings/<code>/summary/` (host/co-host; POST generates, quota-limited), `GET /api/meetings/<code>/transcript/` (text download).
- Rich message payloads (inside the E2EE ciphertext, `msg_type` stays `text`/`image`/`file`): `location {lat,lng,label?,accuracy?,live?{until,updatedAt,stopped?}}`, `contact {name,phone?,email?,user_id?}`, `gif {url,w,h,title?}`, `forwarded`, `w`/`h`/`videoDuration`. Videos are `msg_type: file` with a `video/*` attachment mime. Polls use `msg_type: poll` with `payload.poll {question, options[]}` plus the plaintext `poll {option_count, multiple, closes_at}` request field. Live location updates use `PATCH /api/messages/<id>/` (the 15 minute edit window).

## V3.1 Host tools
- Meeting WS client frames (host/co-host unless noted): `host.screen {user_id, allow}` (explicit allow/deny overrides the meeting's screen-share setting), `host.screen.request {user_id}` (also grants access), `host.screen.stop {user_id}`, `host.record {on}` (host only). Server frames: `screen.requested {by}` and `screen.stop {by}` (to the target only), `recording.state {on, by}` (to all). `participant` objects gain `can_share`; `meeting.state` gains `recording`. `screenshare.state` is refused with 403 when `can_share` is false. Recording itself is local to the host; the server only tracks the flag so everyone is notified.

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

## V3.6 Communities and channels (`/api/spaces/`)
`GET/POST spaces/`, `GET spaces/discover/`, `GET spaces/join/{code}/` (invite preview), `GET/PATCH/DELETE spaces/{id}/`, `POST spaces/{id}/join/`, `POST spaces/{id}/leave/`, `POST spaces/{id}/invite/reset/`, `GET spaces/{id}/members/` (admins only; other members get 403), `PATCH/DELETE spaces/{id}/members/{user_id}/` (role admin/member, remove), `GET/POST spaces/{id}/posts/`, `PATCH/DELETE spaces/{id}/posts/{post_id}/`, `PUT spaces/{id}/posts/{post_id}/reaction/`, `GET/POST spaces/{id}/posts/{post_id}/comments/`, `DELETE spaces/{id}/comments/{comment_id}/`, `POST spaces/{id}/read/`. Roles: owner, admin, member. Server frames on `/ws/`: `space.post`, `space.post.updated`, `space.post.deleted`, `space.reaction`, `space.comment`, `space.comment.deleted`, `space.updated`, `space.role`, `space.removed`. Non-admins never receive member identities.

## V3.7 Stage and audience in meetings
- `meeting.state` adds `max_stage`; every participant object adds `on_stage` (boolean).
- Client frame `host.stage {user_id, on}` (host or co-host). Errors: 400 "The stage is full (8)...", 400 "Hosts and co-hosts stay on stage.", 404 unknown person. Promotion also lowers the person's raised hand. Result: `participant.updated` for everyone.
- Audience restrictions: `media.state` is stored as audio=false, video=false; `screenshare.state sharing:true` is refused; `signal` frames are refused unless the sender or the target is on stage; `can_share` is false.
- Limits: `max_participants` default 50; `PLAN_LIMITS` free 50, pro 100.

## V3.8 Social feed (`/api/social/`)
`GET/PATCH me/` (`is_private`, `handle`; me also returns `pending_requests`), `GET feed/?tab=foryou|following&before=` -> `{posts, next}`, `POST posts/ {text<=500, parent_id?}`, `GET/DELETE posts/{id}/` (GET returns `{parents, post, replies}`), `PUT/DELETE posts/{id}/like/`, `GET people/{handle}/` (relationship `self|none|requested|following`, `can_view`, counts; `posts` is null when not viewable), `GET people/{handle}/posts/?tab=posts|replies`, `GET people/{handle}/followers|following/` (403 for a private account you do not follow), `PUT/DELETE follow/{user_id}/` (PUT returns `following` or `requested`), `GET requests/`, `POST requests/{user_id}/ {accept}`, `DELETE followers/{user_id}/`, `GET suggestions/` (each has `reason`), `GET search/?q=`. Visibility: private-account posts, likes and replies return 404 to anyone who is not an approved follower or the owner.

## V3.9 Media, polls and mentions on posts
- `POST /api/posts/media/` (multipart `file`) -> `{id,url,kind,mime,name,size}`; kind is `image|video|audio|file`. Refused types and files whose bytes do not match the extension return 400. Files are single-use and owner-only.
- A post body (spaces `POST /api/spaces/{id}/posts/`, comments `POST .../comments/`, feed `POST /api/social/posts/`) accepts `text`, `media: [id]` (max 6; 1 for comments), `poll: {question<=200, options 2..10 (<=80 each), multiple, closes_at}` (not on replies or comments) and `mentions: [{id}]`. The text may be empty when there is media or a poll. Responses add `media`, `poll`, `mentions` (each `{id,name}`, plus `handle` in the feed).
- `POST /api/posts/polls/{id}/vote/ {options:[index]}` (an empty list withdraws) -> poll `{id,question,multiple,closes_at,closed,options:[{text,votes}],voters,my_votes}`. 400 when closed, 404 when you cannot see the post.
- `GET /api/spaces/{id}/mentionables/?post=` (admins and that post's commenters), `GET /api/social/mentionables/?q=`, `GET /api/social/feed/?tab=mentions`.

## V3.10 Phone verification
- `GET /api/me/` adds `phone_verified` and `phone_required`.
- `POST /api/auth/phone/start/ {phone}` (E.164) texts a 6 digit code. 400 invalid or used by another account, 429 with `retry_after`, 502 provider failed, 503 SMS not configured. Nothing is saved on the account yet.
- `POST /api/auth/phone/verify/ {phone, code}` -> the updated me object with `phone_verified: true`. 400 wrong, expired or used code (5 tries per code).
- While `phone_required` and not verified, every other endpoint returns `403 {"code":"phone_required"}`; `PATCH /api/me/` with a different `phone` returns 400 (use the two calls above).

## Groups upgrade (`/api/`, groups only, all require auth)
Conversation JSON gains: `description`, `rules`, `welcome_message`, `join_mode` ("open"|"approval"), `slow_mode_seconds`, `disappear_ttl` (0|86400|604800|7776000), `my_role`, `invite_code` (admins only, else null), `pending_requests` (admins/moderators, else 0). Member JSON gains `muted_until`; `role` may be `moderator`. Message JSON gains `expires_at` (null or ISO). Description/rules/welcome are plain text visible to the server.

- `PATCH /conversations/<id>/` (admin) accepts `description` (500), `rules` (2000), `welcome_message` (500), `join_mode`, `slow_mode_seconds` (0-21600), `disappear_ttl`.
- `GET|POST|DELETE /conversations/<id>/invite/` (admin): read / create-or-reset / revoke `{invite_code, join_mode}`.
- `GET /chat/groups/join/<code>/` -> `{name, description, member_count, join_mode, is_member, conversation_id, request_status}`; `POST` -> `202 {status:"pending", request_id}` (or `200 {status:"member", conversation_id}`). 404 for a bad/reset code, 403 for 1 hour after a decline.
- `GET /conversations/<id>/requests/` (admin/mod) pending `[{id, user, status, created_at}]`.
- `POST /conversations/<id>/requests/<rid>/approve/` body `{wrapped_keys: {"<key_version>": {nonce, ciphertext, sender_public_key}}}` (same as adding a member) -> `{status, welcome_message, conversation}`; `.../deny/` -> `{status:"denied"}`.
- `PATCH /conversations/<id>/members/<uid>/`: `{role: "admin"|"moderator"|"member"}` (admin only) and/or `{muted_until: ISO|null}` (admin/mod; moderators cannot mute admins or moderators). `DELETE .../members/<uid>/` is now allowed for moderators on regular members.
- Sending: muted -> `403 {detail, muted_until}`; slow mode -> `429 {detail, retry_after}`. `DELETE /messages/<id>/` also allowed for admins and (for regular members' messages) moderators.
- `GET /conversations/<id>/scheduled/` (own pending), `POST` `{ciphertext, nonce, key_version, send_at}` -> 201 `{id, send_at, status, ...}`; `DELETE /scheduled/<id>/` cancels (204).
- `GET /conversations/<id>/audit/?before=<id>&limit=` (admin) -> `{results:[{id, action, actor, target, detail, created_at}], has_more}`.
- `POST /messages/<id>/report/` `{reason}` (1-200 chars; no text) -> 201 `{id, created}`. `GET /conversations/<id>/reports/` (admin/mod) -> `[{id, message_id, sender_id, reporter, reason, created_at, resolved}]`; `POST .../reports/<rid>/resolve/` -> 204.
- Commands: `purge_expired_messages`, `send_scheduled_messages`.


## Spaces V2 - how the web client uses the API (`frontend/src/api/spacesPro.ts`)
- Posts: `GET spaces/<id>/posts/?q&mentions=me&topic&saved=1&type=event|media&status=scheduled|draft&before`; create with `{text, media, poll{..., correct}, topic_id, draft, publish_at, event{title,starts_at,ends_at,place,link}}`; `PATCH {publish:true}` or `{publish_at}` for scheduled posts and drafts.
- Events: `PUT posts/<id>/rsvp {status: going|maybe|no|null}`; admins `GET posts/<id>/rsvp`. The calendar file is generated in the browser.
- Per post: `PUT/DELETE posts/<id>/save`, `POST posts/<id>/report`, `POST comments/<id>/report`, `POST posts/<id>/share`, `POST spaces/<id>/views {post_ids}`.
- Joining: `POST spaces/<id>/join/` and `spaces/join/<code>/` accept `{answer}` and may return `202 {pending:true}`; invite preview includes `pending`.
- Staff: `members/<uid>/moderate`, `bans`, `join-requests` (+`approve`/`deny`), `reports` (+`resolve {remove}`), `modlog`, `insights`, `export?format=json|csv`, `topics`, `spaces/<id>/me {notify}`, `accept-rules`.
- Notifications: `GET/POST /api/notifications/`; live WebSocket frame `{type:'notification', space_id, kind, text, post_id}`. Saved posts: `GET /api/saved-posts/`.
- Public page (no auth): `GET /api/spaces/public/<id>/`, shown at `/c/<id>`; signed-out Follow goes to `/login?next=/c/<id>`.

## V3.12 QR device linking
- `POST /api/auth/link/start/` (no auth, throttled) `{public_key (b64, 32 bytes), device_label}` -> 201 `{code, poll_secret, expires_in: 120}`. 429 `{detail, retry_after}` when over the per-IP limit.
- `GET /api/auth/link/<code>/?secret=<poll_secret>` (no auth) -> `{status:"pending", expires_in}` until approved; then once `{status:"approved", access, user, max_devices, signed_out_devices?, eph_public, nonce, box}` plus the refresh cookie (same session as OTP login), and the request is deleted. 404 for unknown, expired, used or wrong secret.
- `GET /api/auth/link/<code>/preview/` (auth) -> `{device_label, public_key, ip, expires_in}`; 404 if invalid or expired.
- `POST /api/auth/link/<code>/approve/` (auth) `{eph_public (32 B), nonce (24 B), box (48 B)}` b64, where `box = nacl.box(identitySecret, nonce, newDevicePublic, ephemeralSecret)` -> `{detail:"approved"}`. 400 bad input, 404 invalid/expired, 409 already approved, 401 unauthenticated.

## V3.16 Notifications center (`/api/notifications/`, auth required, own rows only)
- `GET /api/notifications/?kind=mention|reply|task|invite|missed_call&unread=1&before=<id>` -> `{results:[{id, kind, title, body, link, ref, actor:{id,name,avatar_url}|null, created_at, read_at}], next_before, unread, unread_count, unread_by_kind}` newest first, 30 per page. 400 for an unknown kind.
- `GET unread-count/` -> `{count}`. `POST <id>/read/` -> `{unread}` (404 if not yours). `POST read-all/` -> `{unread: 0}`. `POST read/ {ids:[..]}` or `{all:true}` also works. `DELETE <id>/` -> `{unread}` (404 if not yours); `DELETE /api/notifications/` clears all.
- WebSocket event: `{type:"notification.new", notification:{...as above}, unread}`.
- `link` is an in-app route (`/feed/post/12`, `/spaces/3`, `/meet/<code>`, `/chats/<id>`, `/calls`). Text never contains encrypted chat content.
- Kind values on the wire are `task` (reminder due, meeting starting soon) and `invite` (meeting invite). The old community bell moved to `GET/POST /api/space-notifications/`.

## V3.17 Calls history (`/api/calls/`, auth required, you only ever see your own calls)
- `GET calls/?status=missed&before=<id>` -> `{results:[{id, direction: incoming|outgoing, peer:{id,name,avatar_url}, kind: audio|video, status: ringing|answered|missed|declined|busy|cancelled, missed (true for the callee when missed or cancelled), started_at, answered_at, ended_at, duration_seconds}], next_before, missed_count}`. Pages of 40.
- `GET calls/missed-count/` -> `{count}` (missed since last `seen`). `POST calls/seen/` marks seen. `DELETE calls/<id>/` hides one for me only (404 if not mine). `POST calls/clear/` hides all for me.
- Websocket `{type:"call.log", call:<row as above for the receiver>, missed_count}` to both people on every state change.
