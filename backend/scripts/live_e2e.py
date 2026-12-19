# Test-only helper. See scripts/README.md
import asyncio, json, re, sys, threading, time, http.server
import requests, websockets

B = "http://127.0.0.1:8000"
OK, BAD = [], []
def check(name, cond, extra=""):
    (OK if cond else BAD).append(name)
    print(("PASS " if cond else "FAIL ") + name + (f"  [{extra}]" if (extra and not cond) else ""))

# ---- fake OpenAI-compatible "Llama" server --------------------------------
class H(http.server.BaseHTTPRequestHandler):
    seen = []
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        H.seen.append(body)
        out = json.dumps({"choices": [{"message": {"content": "Fake llama reply to: " + body["messages"][-1]["content"]}}]}).encode()
        self.send_response(200); self.send_header("Content-Type", "application/json"); self.end_headers(); self.wfile.write(out)
    def log_message(self, *a): pass
srv = http.server.HTTPServer(("127.0.0.1", 8999), H)
threading.Thread(target=srv.serve_forever, daemon=True).start()

def captcha_answer(cid):
    for line in open("/tmp/chatsphere-live/captcha.log"):
        d = json.loads(line)
        if cid in d["key"]: return d["answer"]
    raise SystemExit("captcha answer not found")

def last_otp(email):
    txt = open("/tmp/chatsphere-live/daphne.log").read()
    found = re.findall(r"DEV OTP for " + re.escape(email) + r": (\d{6})", txt)
    return found[-1] if found else None

def login(email):
    s = requests.Session()
    cap = s.get(B + "/api/auth/captcha/").json()
    r = s.post(B + "/api/auth/otp/request/", json={"email": email, "captcha_id": cap["captcha_id"], "captcha_answer": captcha_answer(cap["captcha_id"])})
    assert r.status_code == 200, r.text
    time.sleep(0.3)
    otp = last_otp(email); assert otp, "no OTP in log"
    r = s.post(B + "/api/auth/otp/verify/", json={"email": email, "otp": otp})
    assert r.status_code == 200, r.text
    d = r.json(); s.headers["Authorization"] = "Bearer " + d["access"]
    return s, d

async def main():
    # --- auth: captcha gate ---
    s0 = requests.Session()
    cap = s0.get(B + "/api/auth/captcha/").json()
    check("captcha returns svg", cap["svg"].startswith("<svg"))
    before = open("/tmp/chatsphere-live/daphne.log").read().count("DEV OTP for wrong@x.com")
    r = s0.post(B + "/api/auth/otp/request/", json={"email": "wrong@x.com", "captcha_id": cap["captcha_id"], "captcha_answer": "zzzzz"})
    check("wrong captcha rejected (400)", r.status_code == 400, r.text)
    time.sleep(0.3)
    check("no OTP generated after wrong captcha", open("/tmp/chatsphere-live/daphne.log").read().count("DEV OTP for wrong@x.com") == before)
    r = s0.post(B + "/api/auth/otp/request/", json={"email": "wrong@x.com"})
    check("missing captcha rejected", r.status_code == 400)

    # --- login both users ---
    A, da = login("alice@example.com"); Bs, db = login("bob@example.com")
    check("login returns access + user", da["is_new"] is True and da["user"]["email"] == "alice@example.com")
    check("refresh cookie set (httpOnly)", "refresh_token" in A.cookies.get_dict() or any("refresh_token" in c for c in [str(x) for x in A.cookies]))
    rr = requests.post(B + "/api/auth/refresh/", cookies=A.cookies.get_dict())
    check("refresh via cookie works", rr.status_code == 200 and "access" in rr.json(), rr.text)
    # wrong OTP attempts
    s1 = requests.Session(); c1 = s1.get(B + "/api/auth/captcha/").json()
    s1.post(B + "/api/auth/otp/request/", json={"email": "carol@example.com", "captcha_id": c1["captcha_id"], "captcha_answer": captcha_answer(c1["captcha_id"])})
    codes = [s1.post(B + "/api/auth/otp/verify/", json={"email": "carol@example.com", "otp": "000000"}).status_code for _ in range(6)]
    check("OTP locks after repeated wrong tries", codes[-1] == 400 and all(c == 400 for c in codes), codes)
    r = s1.post(B + "/api/auth/otp/verify/", json={"email": "carol@example.com", "otp": last_otp("carol@example.com")})
    check("invalidated OTP can't be used", r.status_code == 400)
    r = s0.post(B + "/api/auth/google/", json={"credential": "x"})
    check("google login 503 when not configured", r.status_code == 503, r.text)
    check("unauthenticated /api/me/ -> 401", requests.get(B + "/api/me/").status_code == 401)

    # --- profile, keys, search ---
    r = Bs.patch(B + "/api/me/", json={"name": "Bob", "phone": "+92 300 1234567"}); check("PATCH me phone normalised", r.status_code == 200 and r.json()["phone"] == "+923001234567", r.text)
    A.patch(B + "/api/me/", json={"name": "Alice"})
    check("PUT keys", A.put(B + "/api/keys/me/", json={"public_key": "A" * 43 + "=", "backup": None}).status_code == 200)
    check("PUT keys bob", Bs.put(B + "/api/keys/me/", json={"public_key": "B" * 43 + "=", "backup": None}).status_code == 200)
    r = A.get(B + "/api/users/search/", params={"phone": "+923001234567"}); res = r.json().get("results", [])
    check("search by phone finds Bob", len(res) == 1 and res[0]["name"] == "Bob", r.text)
    r = A.get(B + "/api/users/search/", params={"email": "bob@example.com"}); check("search by email finds Bob", len(r.json()["results"]) == 1, r.text)
    check("search needs exactly one param", A.get(B + "/api/users/search/").status_code == 400)
    check("search partial email finds nothing", A.get(B + "/api/users/search/", params={"email": "bob@exam"}).status_code in (200, 400) and not A.get(B + "/api/users/search/", params={"email": "bob@exam"}).json().get("results"))
    bob_id = db["user"]["id"]; alice_id = da["user"]["id"]
    Bs.patch(B + "/api/me/", json={"privacy": {"find_by_email": "nobody"}})
    check("privacy nobody hides from email search", A.get(B + "/api/users/search/", params={"email": "bob@example.com"}).json()["results"] == [])
    Bs.patch(B + "/api/me/", json={"privacy": {"find_by_email": "everyone"}})
    check("add contact", A.post(B + "/api/contacts/", json={"user_id": bob_id}).status_code == 201)
    check("keys of peer readable", A.get(B + f"/api/keys/{bob_id}/").status_code == 200)

    # --- chat over websockets ---
    conv = A.post(B + "/api/conversations/", json={"type": "direct", "user_id": bob_id}); check("create direct conversation", conv.status_code in (200, 201), conv.text)
    cid = conv.json()["id"]
    wa = await websockets.connect(f"ws://127.0.0.1:8000/ws/?token={da['access']}", origin="http://localhost:5173")
    wb = await websockets.connect(f"ws://127.0.0.1:8000/ws/?token={db['access']}", origin="http://localhost:5173")
    async def recv_until(ws, kind, n=15):
        for _ in range(n):
            f = json.loads(await asyncio.wait_for(ws.recv(), 5))
            if f.get("type") == kind: return f
        raise AssertionError("no " + kind)
    await wa.send(json.dumps({"type": "message.send", "conversation_id": cid, "msg_type": "text", "ciphertext": "Zm9v", "nonce": "bm9uY2U=", "key_version": 1, "client_id": "c-1"}))
    ack = await recv_until(wa, "message.ack"); check("sender gets ack with client_id", ack["client_id"] == "c-1" and ack["message"]["id"])
    new = await recv_until(wb, "message.new"); check("recipient gets message.new (ciphertext only)", new["message"]["ciphertext"] == "Zm9v" and "text" not in new["message"])
    await wb.send(json.dumps({"type": "message.read", "conversation_id": cid, "message_id": new["message"]["id"]}))
    st = None
    for _ in range(6):
        st = await recv_until(wa, "message.status")
        if st["last_read_message_id"]: break
    check("read receipt reaches sender", st["last_read_message_id"] == new["message"]["id"], st)
    await wb.send(json.dumps({"type": "typing", "conversation_id": cid, "is_typing": True}))
    ty = await recv_until(wa, "typing"); check("typing indicator relayed", ty["is_typing"] is True)
    hist = A.get(B + f"/api/conversations/{cid}/messages/").json(); check("message history stored", len(hist["results"]) == 1)
    up = A.post(B + "/api/attachments/", files={"file": ("blob.bin", b"\x00\x01encrypted")}); check("encrypted attachment upload", up.status_code == 201, up.text)
    check("conversation lists unread for Bob", Bs.get(B + "/api/conversations/").json()[0]["unread_count"] == 0)
    # 1-to-1 call signaling
    await wa.send(json.dumps({"type": "call.invite", "to_user_id": bob_id, "call_id": "call-1", "video": True}))
    inv = await recv_until(wb, "call.invite"); check("call invite relayed with from_user_id", inv["from_user_id"] == alice_id)
    await wb.send(json.dumps({"type": "call.offer", "to_user_id": alice_id, "call_id": "call-1", "sdp": "v=0"}))
    off = await recv_until(wa, "call.offer"); check("call signaling relayed", off["sdp"] == "v=0")
    await wa.send(json.dumps({"type": "call.whiteboard", "to_user_id": bob_id, "call_id": "call-1", "action": "add", "stroke": {"id": "s1"}}))
    wbf = await recv_until(wb, "call.whiteboard"); check("call whiteboard stroke relayed", wbf["stroke"]["id"] == "s1")
    stranger, ds = login("dave@example.com")
    await wa.send(json.dumps({"type": "call.invite", "to_user_id": ds["user"]["id"], "call_id": "call-2", "video": False}))
    un = await recv_until(wa, "call.unavailable"); check("call to stranger blocked -> call.unavailable", un["call_id"] == "call-2")
    await wa.close(); await wb.close()

    # --- meetings: attendance + hand raise ---
    m = A.post(B + "/api/meetings/", json={"title": "Class 1", "settings": {"attendance_threshold_pct": 50}}); check("create meeting", m.status_code == 201, m.text)
    code = m.json()["code"]
    ja = A.post(B + f"/api/meetings/{code}/join/"); jb = Bs.post(B + f"/api/meetings/{code}/join/")
    check("host and guest join", ja.status_code == 200 and jb.status_code == 200 and jb.json()["admitted"] is True, jb.text)
    ma = await websockets.connect(f"ws://127.0.0.1:8000/ws/meeting/{code}/?token={da['access']}", origin="http://localhost:5173")
    st_a = json.loads(await asyncio.wait_for(ma.recv(), 5)); check("host gets meeting.state", st_a["type"] == "meeting.state" and st_a["you"]["role"] == "host")
    mb = await websockets.connect(f"ws://127.0.0.1:8000/ws/meeting/{code}/?token={db['access']}", origin="http://localhost:5173")
    await recv_until(ma, "participant.joined")
    await mb.send(json.dumps({"type": "hand.raise"}))
    hr = await recv_until(ma, "hand.raised"); check("host sees hand raised", hr["user_id"] == bob_id)
    await mb.send(json.dumps({"type": "chat", "text": "hello class"}))
    ch = await recv_until(ma, "chat"); check("meeting chat delivered", ch["text"] == "hello class")
    await mb.send(json.dumps({"type": "whiteboard.update", "action": "add", "stroke": {"id": "w1"}, "id": "w1"}))
    wr = await recv_until(ma, "error") if False else None
    await ma.send(json.dumps({"type": "host.mute", "user_id": bob_id}))
    mu = await recv_until(mb, "muted"); check("host mute reaches participant", True)
    await mb.send(json.dumps({"type": "heartbeat"}))
    await asyncio.sleep(2.2)
    await mb.close()
    lf = await recv_until(ma, "participant.left"); check("leave broadcast", lf["user_id"] == bob_id)
    r = Bs.get(B + f"/api/meetings/{code}/attendance/"); check("guest cannot see attendance (403)", r.status_code == 403, r.status_code)
    await ma.send(json.dumps({"type": "host.end"}))
    await asyncio.sleep(0.5)
    r = A.get(B + f"/api/meetings/{code}/attendance/"); check("attendance report", r.status_code == 200, r.text)
    rows = {x["user"]["email"]: x for x in r.json()["rows"]}
    check("attendance has both users with time + hand raise", "bob@example.com" in rows and rows["bob@example.com"]["total_seconds"] >= 1 and rows["bob@example.com"]["hand_raises"] == 1, rows.get("bob@example.com"))
    check("attendance status computed", rows["bob@example.com"]["status"] in ("present", "partial", "absent"))
    csv = A.get(B + f"/api/meetings/{code}/attendance/export/?format=csv"); check("CSV export (host)", csv.status_code == 200 and "bob@example.com" in csv.text and csv.text.startswith("name,email"), csv.text[:80])
    check("CSV export forbidden for guest", Bs.get(B + f"/api/meetings/{code}/attendance/export/?format=csv").status_code == 403)
    check("ended meeting can't be rejoined", Bs.post(B + f"/api/meetings/{code}/join/").status_code == 403)

    # --- personal AI (Llama via fake OpenAI-compatible server) ---
    cfg = A.get(B + "/api/assistant/config/").json(); check("AI config shows llama available", any(p["id"] == "llama" and p["available"] for p in cfg["providers"]), cfg)
    A.patch(B + "/api/assistant/profile/", json={"memory": "My dog is called Biscuit"})
    t = A.post(B + "/api/assistant/threads/", json={}).json()
    r = A.post(B + f"/api/assistant/threads/{t['id']}/messages/", json={"content": "Say hi", "provider": "llama"})
    check("AI reply stored", r.status_code == 201 and r.json()["assistant_message"]["content"].startswith("Fake llama reply"), r.text)
    check("AI system prompt carried memory", "Biscuit" in H.seen[-1]["messages"][0]["content"] and "Alice" in H.seen[-1]["messages"][0]["content"])
    check("AI quota counted", A.get(B + "/api/assistant/config/").json()["quota"]["used"] == 1)
    check("AI provider not configured -> 400", A.post(B + f"/api/assistant/threads/{t['id']}/messages/", json={"content": "x", "provider": "openai"}).status_code == 400)

    # --- V2: reactions, threads, pins, bookmarks, polls, announcements, folders, reminders, search ---
    from datetime import datetime, timedelta, timezone as _tz
    def fut(**kw): return (datetime.now(_tz.utc) + timedelta(**kw)).strftime("%Y-%m-%dT%H:%M:%SZ")
    async def drain(ws, kind, secs=1.0):
        got = []
        try:
            while True:
                f = json.loads(await asyncio.wait_for(ws.recv(), secs))
                if f.get("type") == kind: got.append(f)
        except asyncio.TimeoutError:
            return got
    wk = {"nonce": "bm9uY2U=", "ciphertext": "a2V5", "sender_public_key": "cHVi"}
    grp = A.post(B + "/api/conversations/", json={"type": "group", "name": "Team", "member_ids": [bob_id],
                 "wrapped_keys": {str(alice_id): wk, str(bob_id): wk}})
    check("V2 group created", grp.status_code == 201, grp.text); gid = grp.json()["id"]
    check("V2 conversation has announce_only/pinned_count", grp.json()["announce_only"] is False and grp.json()["pinned_count"] == 0)
    va = await websockets.connect(f"ws://127.0.0.1:8000/ws/?token={da['access']}", origin="http://localhost:5173")
    va2 = await websockets.connect(f"ws://127.0.0.1:8000/ws/?token={da['access']}", origin="http://localhost:5173")
    vb = await websockets.connect(f"ws://127.0.0.1:8000/ws/?token={db['access']}", origin="http://localhost:5173")
    def frame(conv, cid_, **extra):
        return json.dumps({"type": "message.send", "conversation_id": conv, "msg_type": "text", "ciphertext": "Zm9v", "nonce": "bm9uY2U=", "key_version": 1, "client_id": cid_, **extra})
    # reactions
    await va.send(frame(cid, "v2-root")); root = (await recv_until(va, "message.ack"))["message"]
    check("ack carries V2 fields", root["thread_id"] is None and root["reactions"] == [] and root["poll"] is None and root["pinned"] is False and root["reply_count"] == 0)
    await recv_until(vb, "message.new")
    r = Bs.put(B + f"/api/messages/{root['id']}/reaction/", json={"emoji": "\U0001F44D"})
    check("reaction set", r.status_code == 200 and r.json()["reactions"] == [{"emoji": "\U0001F44D", "user_ids": [bob_id]}], r.text)
    ru = await recv_until(va, "reaction.updated"); check("reaction.updated broadcast", ru["message_id"] == root["id"] and ru["reactions"][0]["user_ids"] == [bob_id])
    r = Bs.put(B + f"/api/messages/{root['id']}/reaction/", json={"emoji": "\u2764\ufe0f"})
    check("reaction replaced", [x["emoji"] for x in r.json()["reactions"]] == ["\u2764\ufe0f"])
    check("reaction rejects plain letters", Bs.put(B + f"/api/messages/{root['id']}/reaction/", json={"emoji": "abc"}).status_code == 400)
    check("reaction cleared", Bs.put(B + f"/api/messages/{root['id']}/reaction/", json={"emoji": None}).json()["reactions"] == [])
    check("reaction by stranger -> 404", stranger.put(B + f"/api/messages/{root['id']}/reaction/", json={"emoji": "\U0001F44D"}).status_code == 404)
    # threads
    await vb.send(frame(cid, "v2-reply", thread_id=root["id"])); rep = (await recv_until(vb, "message.ack"))["message"]
    check("thread reply ack has thread_id", rep["thread_id"] == root["id"])
    tu = await recv_until(va, "thread.updated"); check("thread.updated reply_count 1", tu["root_id"] == root["id"] and tu["reply_count"] == 1)
    await vb.send(frame(cid, "v2-badthread", thread_id=rep["id"])); er = await recv_until(vb, "error")
    check("reply-to-reply thread rejected", er["detail"] == "Invalid thread.")
    th = A.get(B + f"/api/messages/{root['id']}/thread/").json()
    check("thread endpoint", th["root"]["reply_count"] == 1 and [m["id"] for m in th["results"]] == [rep["id"]] and th["has_more"] is False)
    check("thread of a reply -> 404", A.get(B + f"/api/messages/{rep['id']}/thread/").status_code == 404)
    # pins
    r = A.put(B + f"/api/messages/{root['id']}/pin/", json={"pinned": True}); check("pin set", r.status_code == 200 and r.json()["pinned_count"] == 1, r.text)
    pu = await recv_until(vb, "pin.updated"); check("pin.updated broadcast", pu["pinned"] is True and pu["pinned_by"] == alice_id and pu["pinned_count"] == 1)
    pins = Bs.get(B + f"/api/conversations/{cid}/pins/").json(); check("pins list", len(pins) == 1 and pins[0]["message"]["pinned"] is True and pins[0]["pinned_by"] == alice_id)
    extra_ids = []
    for i in range(5):
        await va.send(frame(cid, f"v2-p{i}")); extra_ids.append((await recv_until(va, "message.ack"))["message"]["id"])
    codes = [A.put(B + f"/api/messages/{m}/pin/", json={"pinned": True}).status_code for m in extra_ids]
    check("pin limit of 5 enforced", codes == [200, 200, 200, 200, 400], codes)
    # bookmarks
    r = Bs.put(B + f"/api/messages/{root['id']}/bookmark/", json={"bookmarked": True, "note": "read later"})
    check("bookmark set", r.json() == {"message_id": root["id"], "bookmarked": True, "note": "read later"}, r.text)
    bl = Bs.get(B + "/api/bookmarks/").json(); check("bookmarks list", len(bl["results"]) == 1 and bl["results"][0]["message"]["bookmarked"] is True and bl["results"][0]["note"] == "read later")
    check("bookmarks are private", A.get(B + "/api/bookmarks/").json()["results"] == [])
    check("bookmarked flag only for owner", A.get(B + f"/api/conversations/{cid}/messages/?limit=100").json()["results"][0]["bookmarked"] is False)
    # polls + announcements in the group
    await va.send(json.dumps({"type": "message.send", "conversation_id": gid, "msg_type": "poll", "ciphertext": "cG9sbA==", "nonce": "bm9uY2U=", "key_version": 1,
                              "client_id": "v2-poll", "poll": {"option_count": 3, "multiple": False, "closes_at": fut(days=1)}}))
    pm = (await recv_until(va, "message.ack"))["message"]
    check("poll ack carries poll", pm["type"] == "poll" and pm["poll"]["option_count"] == 3 and pm["poll"]["votes"] == {"0": [], "1": [], "2": []})
    pn = await recv_until(vb, "message.new"); check("poll message.new carries poll", pn["message"]["poll"]["option_count"] == 3 and pn["message"]["my_votes"] if False else pn["message"]["poll"]["my_votes"] == [])
    check("poll without payload rejected", A.post(B + f"/api/conversations/{gid}/messages/", json={"msg_type": "poll", "ciphertext": "x", "nonce": "n"}).status_code == 400)
    r = Bs.put(B + f"/api/messages/{pm['id']}/vote/", json={"options": [1]}); check("vote", r.status_code == 200 and r.json()["my_votes"] == [1] and r.json()["votes"]["1"] == [bob_id], r.text)
    pu2 = await recv_until(va, "poll.updated"); check("poll.updated broadcast", pu2["poll"]["votes"]["1"] == [bob_id] and pu2["poll"]["my_votes"] == [])
    check("single-choice rejects 2 options", Bs.put(B + f"/api/messages/{pm['id']}/vote/", json={"options": [0, 1]}).status_code == 400)
    check("only creator closes poll", Bs.post(B + f"/api/messages/{pm['id']}/poll/close/").status_code == 403)
    cl = A.post(B + f"/api/messages/{pm['id']}/poll/close/"); check("creator closes poll", cl.status_code == 200 and cl.json()["closed_at"], cl.text)
    r = Bs.put(B + f"/api/messages/{pm['id']}/vote/", json={"options": [2]}); check("vote on closed poll rejected", r.status_code == 400 and r.json()["detail"] == "This poll is closed.")
    r = Bs.post(B + f"/api/conversations/{gid}/messages/", json={"msg_type": "announcement", "ciphertext": "x", "nonce": "n"})
    check("announcement by member -> 403", r.status_code == 403 and r.json()["detail"] == "Only admins can post announcements.")
    await va.send(json.dumps({"type": "message.send", "conversation_id": gid, "msg_type": "announcement", "ciphertext": "YW5u", "nonce": "bm9uY2U=", "key_version": 1, "client_id": "v2-ann"}))
    an = (await recv_until(va, "message.ack"))["message"]; check("admin announcement acked", an["type"] == "announcement")
    ann = Bs.get(B + f"/api/conversations/{gid}/announcements/").json(); check("announcements list", [m["id"] for m in ann["results"]] == [an["id"]] and ann["has_more"] is False)
    r = A.patch(B + f"/api/conversations/{gid}/", json={"announce_only": True}); check("announce_only on", r.status_code == 200 and r.json()["announce_only"] is True, r.text)
    cu = await recv_until(vb, "conversation.updated"); check("conversation.updated on announce_only", cu["conversation"]["announce_only"] is True)
    await vb.send(frame(gid, "v2-blocked")); er = await recv_until(vb, "error"); check("announce_only blocks members over ws", er["detail"] == "Only admins can send messages in this group.")
    check("announce_only blocks members over REST", Bs.post(B + f"/api/conversations/{gid}/messages/", json={"ciphertext": "x", "nonce": "n"}).status_code == 403)
    check("only admin can toggle announce_only", Bs.patch(B + f"/api/conversations/{gid}/", json={"announce_only": False}).status_code == 403)
    A.patch(B + f"/api/conversations/{gid}/", json={"announce_only": False})
    # folders
    r = Bs.post(B + "/api/folders/", json={"name": "Work", "conversation_ids": [cid, gid]}); check("folder created", r.status_code == 201 and r.json()["conversation_ids"] == sorted([cid, gid]), r.text)
    fid = r.json()["id"]
    check("folder name unique (case-insensitive)", Bs.post(B + "/api/folders/", json={"name": "WORK"}).status_code == 400)
    check("folder rejects foreign conversation", A.post(B + "/api/folders/", json={"name": "X", "conversation_ids": [999999]}).status_code == 400)
    r = Bs.patch(B + f"/api/folders/{fid}/", json={"name": "Office", "order": 2}); check("folder renamed/ordered", r.json()["name"] == "Office" and r.json()["order"] == 2)
    check("folders are private", A.get(B + "/api/folders/").json() == [])
    await drain(vb, "folders.updated", 0.3)
    Bs.post(B + "/api/folders/", json={"name": "Misc"}); fu = await recv_until(vb, "folders.updated"); check("folders.updated frame", len(fu["folders"]) >= 2)
    # reminders
    r = Bs.post(B + "/api/reminders/", json={"message_id": root["id"], "remind_at": fut(seconds=1), "note": "soon"})
    check("reminder too soon rejected", r.status_code == 400)
    when = datetime.now(_tz.utc) + timedelta(seconds=7)
    r = Bs.post(B + "/api/reminders/", json={"message_id": root["id"], "remind_at": when.isoformat(), "note": "ping me"}); check("reminder created", r.status_code == 201 and r.json()["fired_at"] is None, r.text)
    rid = r.json()["id"]
    ruf = await recv_until(vb, "reminder.updated"); check("reminder.updated frame", ruf["reminder"]["id"] == rid)
    check("reminders private + listed", [x["id"] for x in Bs.get(B + "/api/reminders/").json()] == [rid] and A.get(B + "/api/reminders/").json() == [])
    check("reminder on foreign message -> 404", stranger.post(B + "/api/reminders/", json={"message_id": root["id"], "remind_at": fut(hours=1)}).status_code == 404)
    r = Bs.post(B + f"/api/reminders/{rid}/snooze/", json={"remind_at": fut(hours=1)}); check("snooze moves reminder", r.status_code == 200 and r.json()["fired_at"] is None)
    Bs.post(B + f"/api/reminders/{rid}/snooze/", json={"remind_at": (datetime.now(_tz.utc) + timedelta(seconds=6)).isoformat()})
    due = await asyncio.wait_for(recv_until(vb, "reminder.due", 40), 40)
    check("reminder.due delivered over ws (polling loop)", due["reminder"]["id"] == rid and due["reminder"]["fired_at"], due)
    check("fired reminder leaves pending list", Bs.get(B + "/api/reminders/").json() == [] and len(Bs.get(B + "/api/reminders/?status=all").json()) == 1)
    check("reminder deleted", Bs.delete(B + f"/api/reminders/{rid}/").status_code == 204)
    # search
    await vb.send(json.dumps({"type": "message.send", "conversation_id": cid, "msg_type": "image", "ciphertext": "aW1n", "nonce": "bm9uY2U=", "key_version": 1, "client_id": "v2-img"}))
    img = (await recv_until(vb, "message.ack"))["message"]
    q = lambda sess, **p: sess.get(B + "/api/search/messages/", params=p)
    check("search by type", [m["id"] for m in q(A, types="image").json()["results"]] == [img["id"]])
    check("search by sender", all(m["sender_id"] == bob_id for m in q(A, sender=bob_id).json()["results"]) and q(A, sender=bob_id).json()["results"])
    check("search by conversation + poll type", [m["id"] for m in q(A, conversation_id=gid, types="poll").json()["results"]] == [pm["id"]])
    check("search date filter", q(A, **{"from": fut(hours=1)}).json()["results"] == [] and len(q(A, to=fut(hours=1)).json()["results"]) >= 5)
    check("search newest first", (lambda ids: ids == sorted(ids, reverse=True))([m["id"] for m in q(A).json()["results"]]))
    check("search scoped to membership", q(stranger).json()["results"] == [] and q(stranger, conversation_id=cid).status_code == 404)
    check("conversation list accepts filters", [m["id"] for m in A.get(B + f"/api/conversations/{cid}/messages/", params={"types": "image"}).json()["results"]] == [img["id"]])
    # delete cleanup: pinned message deleted -> pin removed, thread count down
    await drain(va, "x", 0.3); await drain(vb, "x", 0.3)
    check("delete reply updates thread", Bs.delete(B + f"/api/messages/{rep['id']}/").status_code == 204 and A.get(B + f"/api/messages/{root['id']}/thread/").json()["root"]["reply_count"] == 0)
    tu = await recv_until(va, "thread.updated"); check("thread.updated after reply delete", tu["reply_count"] == 0)
    A.delete(B + f"/api/messages/{root['id']}/")
    pu3 = await recv_until(vb, "pin.updated")
    while pu3["pinned"]: pu3 = await recv_until(vb, "pin.updated")
    check("deleting pinned message emits pin.updated(false)", pu3["message_id"] == root["id"] and pu3["pinned"] is False)
    check("bookmark of deleted message omitted", Bs.get(B + "/api/bookmarks/").json()["results"] == [])
    # leaving a group drops it from folders
    r = Bs.delete(B + f"/api/conversations/{gid}/members/{bob_id}/"); check("member leaves group", r.status_code == 204)
    check("leaving removes conversation from folders", all(gid not in f["conversation_ids"] for f in Bs.get("%s/api/folders/" % B).json()))
    await va.close(); await va2.close(); await vb.close()

    # --- sessions / logout / export / delete ---
    ses = A.get(B + "/api/auth/sessions/").json(); check("sessions list", len(ses) >= 1)
    check("export my data", A.get(B + "/api/me/export/").status_code == 200)
    check("logout-all", A.post(B + "/api/auth/logout-all/").status_code == 204)
    check("refresh after logout-all fails", requests.post(B + "/api/auth/refresh/", cookies=A.cookies.get_dict()).status_code == 401)
    check("delete account", stranger.delete(B + "/api/me/").status_code == 204)
    print(f"\n{len(OK)} passed, {len(BAD)} failed")
    if BAD: print("FAILED:", BAD); sys.exit(1)

asyncio.run(main())
