# Test-only: a tiny OpenAI-compatible server so the AI assistant can be exercised end to end without real API keys.
# Run:  python scripts/mock_llm.py   then start the backend with LLAMA_BASE_URL=http://127.0.0.1:9911/v1
import json
from http.server import BaseHTTPRequestHandler, HTTPServer

LOG = "/tmp/chatsphere-live/mock_llm.log"


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        msgs = body.get("messages", [])
        last = next((m["content"] for m in reversed(msgs) if m["role"] == "user"), "")
        open(LOG, "a").write(json.dumps({"model": body.get("model"), "messages": msgs}) + "\n")
        if "FAIL" in last:
            self.send_response(500)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(b'{"error":{"message":"upstream exploded"}}')
            return
        if "checklist" in last.lower():
            reply = "Here is a short checklist for a **web technology lab project**:\n\n1. Pick a clear idea and write the proposal\n2. Design the pages with **HTML** and **CSS**\n3. Add behaviour with **JavaScript**\n4. Store data in a database\n5. Test on phone and desktop\n6. Prepare a short demo\n\nTip: keep the first version small, then add features."
        else:
            reply = f"You said: {last}\n\n- first point\n- second **bold** point\n\n```python\nprint('hello')\n```"
        out = json.dumps({"choices": [{"message": {"role": "assistant", "content": reply}}]}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(out)


HTTPServer(("127.0.0.1", 9911), H).serve_forever()
