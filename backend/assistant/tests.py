from unittest import mock

from django.core.cache import cache
from django.test import SimpleTestCase, TestCase, override_settings
from rest_framework.test import APIClient

from accounts.authentication import make_access_token
from accounts.models import User

from . import providers
from .models import AssistantMessage

KEYS = {
    "claude": {"api_key": "ck", "model": "claude-test", "base_url": "https://anthropic.test"},
    "openai": {"api_key": "ok", "model": "gpt-test", "base_url": "https://openai.test/v1"},
    "gemini": {"api_key": "gk", "model": "gem-test", "base_url": "https://gemini.test/v1beta"},
    "llama": {"api_key": "", "model": "llama-test", "base_url": "http://llama.test/v1"},
}


def client_for(user):
    c = APIClient()
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {make_access_token(user)}")
    return c


def fake_response(payload, status=200):
    r = mock.Mock()
    r.status_code = status
    r.json.return_value = payload
    r.text = str(payload)
    return r


@override_settings(AI_PROVIDERS=KEYS)
class AdapterTests(SimpleTestCase):
    msgs = [{"role": "user", "content": "hi"}, {"role": "assistant", "content": "hello"}, {"role": "user", "content": "q"}]

    def test_claude_request_and_parse(self):
        resp = fake_response({"content": [{"type": "text", "text": "Hello "}, {"type": "text", "text": "there"}]})
        with mock.patch("assistant.providers.requests.post", return_value=resp) as post:
            out = providers.complete("claude", "SYS", self.msgs)
        self.assertEqual(out, "Hello there")
        url = post.call_args.args[0]
        kw = post.call_args.kwargs
        self.assertEqual(url, "https://anthropic.test/v1/messages")
        self.assertEqual(kw["headers"]["x-api-key"], "ck")
        self.assertIn("anthropic-version", kw["headers"])
        self.assertEqual(kw["json"]["system"], "SYS")
        self.assertEqual(kw["json"]["messages"], self.msgs)
        self.assertEqual(kw["json"]["model"], "claude-test")

    def test_openai_request_and_parse(self):
        resp = fake_response({"choices": [{"message": {"content": " Yo "}}]})
        with mock.patch("assistant.providers.requests.post", return_value=resp) as post:
            out = providers.complete("openai", "SYS", self.msgs)
        self.assertEqual(out, "Yo")
        self.assertEqual(post.call_args.args[0], "https://openai.test/v1/chat/completions")
        self.assertEqual(post.call_args.kwargs["headers"]["Authorization"], "Bearer ok")
        sent = post.call_args.kwargs["json"]["messages"]
        self.assertEqual(sent[0], {"role": "system", "content": "SYS"})
        self.assertEqual(len(sent), 4)

    def test_llama_works_without_key_and_sends_max_tokens(self):
        resp = fake_response({"choices": [{"message": {"content": "llama says hi"}}]})
        with mock.patch("assistant.providers.requests.post", return_value=resp) as post:
            out = providers.complete("llama", "SYS", self.msgs)
        self.assertEqual(out, "llama says hi")
        self.assertNotIn("Authorization", post.call_args.kwargs["headers"])
        self.assertIn("max_tokens", post.call_args.kwargs["json"])

    def test_gemini_maps_roles(self):
        resp = fake_response({"candidates": [{"content": {"parts": [{"text": "gem"}]}}]})
        with mock.patch("assistant.providers.requests.post", return_value=resp) as post:
            out = providers.complete("gemini", "SYS", self.msgs)
        self.assertEqual(out, "gem")
        body = post.call_args.kwargs["json"]
        self.assertEqual([c["role"] for c in body["contents"]], ["user", "model", "user"])
        self.assertEqual(body["systemInstruction"]["parts"][0]["text"], "SYS")
        self.assertTrue(post.call_args.args[0].endswith("/models/gem-test:generateContent"))
        self.assertEqual(post.call_args.kwargs["headers"]["x-goog-api-key"], "gk")

    def test_errors_do_not_leak_key_and_are_mapped(self):
        for status, frag in ((401, "rejected"), (429, "rate-limiting"), (500, "error (500)")):
            resp = fake_response({"error": {"message": "secret ck details"}}, status)
            with mock.patch("assistant.providers.requests.post", return_value=resp):
                with self.assertRaises(providers.ProviderError) as cm:
                    providers.complete("claude", "S", self.msgs)
            self.assertIn(frag, str(cm.exception))
            self.assertNotIn("ck details", str(cm.exception))

    def test_unconfigured_provider_rejected(self):
        with override_settings(AI_PROVIDERS={**KEYS, "openai": {**KEYS["openai"], "api_key": ""}}):
            with self.assertRaises(providers.ProviderError) as cm:
                providers.complete("openai", "S", self.msgs)
        self.assertEqual(cm.exception.status, 400)


@override_settings(AI_PROVIDERS=KEYS)
class AssistantApiTests(TestCase):
    def setUp(self):
        cache.clear()
        self.user = User.objects.create(email="a@example.com", name="Ayesha")
        self.other = User.objects.create(email="b@example.com", name="Bilal")
        self.c = client_for(self.user)

    def send(self, thread_id, content="Hello", **extra):
        return self.c.post(f"/api/assistant/threads/{thread_id}/messages/", {"content": content, **extra}, format="json")

    def test_config_lists_providers(self):
        with override_settings(AI_PROVIDERS={**KEYS, "gemini": {**KEYS["gemini"], "api_key": ""}}):
            body = self.c.get("/api/assistant/config/").json()
        avail = {p["id"]: p["available"] for p in body["providers"]}
        self.assertEqual(avail, {"claude": True, "openai": True, "gemini": False, "llama": True})
        self.assertEqual(body["default_provider"], "claude")
        self.assertEqual(body["quota"]["used"], 0)
        self.assertFalse(body["encrypted"])
        gem = next(p for p in body["providers"] if p["id"] == "gemini")
        self.assertIsNone(gem["model"])

    def test_requires_auth(self):
        self.assertEqual(APIClient().get("/api/assistant/config/").status_code, 401)

    def test_message_flow_saves_both_sides_and_titles_thread(self):
        t = self.c.post("/api/assistant/threads/", {}, format="json").json()
        with mock.patch("assistant.providers.complete", return_value="Hi Ayesha!") as comp:
            r = self.send(t["id"], "What is the capital of France?", provider="openai")
        self.assertEqual(r.status_code, 201)
        body = r.json()
        self.assertEqual(body["assistant_message"]["content"], "Hi Ayesha!")
        self.assertEqual(body["assistant_message"]["provider"], "openai")
        self.assertEqual(body["assistant_message"]["model"], "gpt-test")
        self.assertEqual(body["thread"]["title"], "What is the capital of France?")
        self.assertEqual(body["quota"]["used"], 1)
        self.assertEqual(comp.call_args.args[0], "openai")
        detail = self.c.get(f"/api/assistant/threads/{t['id']}/").json()
        self.assertEqual([m["role"] for m in detail["messages"]], ["user", "assistant"])

    def test_history_is_sent_and_provider_can_switch_mid_thread(self):
        t = self.c.post("/api/assistant/threads/", {}, format="json").json()
        with mock.patch("assistant.providers.complete", return_value="one"):
            self.send(t["id"], "first", provider="claude")
        with mock.patch("assistant.providers.complete", return_value="two") as comp:
            self.send(t["id"], "second", provider="gemini")
        pid, _system, convo = comp.call_args.args[:3]
        self.assertEqual(pid, "gemini")
        self.assertEqual([m["content"] for m in convo], ["first", "one", "second"])

    def test_memory_and_instructions_reach_system_prompt(self):
        r = self.c.patch("/api/assistant/profile/", {"memory": "I am vegetarian", "instructions": "Answer in Urdu"}, format="json")
        self.assertEqual(r.status_code, 200)
        t = self.c.post("/api/assistant/threads/", {}, format="json").json()
        with mock.patch("assistant.providers.complete", return_value="ok") as comp:
            self.send(t["id"], "dinner ideas")
        system = comp.call_args.args[1]
        self.assertIn("I am vegetarian", system)
        self.assertIn("Answer in Urdu", system)
        self.assertIn("Ayesha", system)
        self.c.patch("/api/assistant/profile/", {"memory_enabled": False}, format="json")
        with mock.patch("assistant.providers.complete", return_value="ok") as comp:
            self.send(t["id"], "again")
        self.assertNotIn("I am vegetarian", comp.call_args.args[1])

    def test_daily_quota_enforced(self):
        t = self.c.post("/api/assistant/threads/", {}, format="json").json()
        limits = {"free": {"max_meeting_participants": 8, "max_meeting_minutes": 60, "ai_messages_per_day": 2}}
        with override_settings(PLAN_LIMITS={**limits, "pro": limits["free"]}):
            with mock.patch("assistant.providers.complete", return_value="ok") as comp:
                self.assertEqual(self.send(t["id"], "1").status_code, 201)
                self.assertEqual(self.send(t["id"], "2").status_code, 201)
                r = self.send(t["id"], "3")
        self.assertEqual(r.status_code, 429)
        self.assertEqual(r.json()["quota"]["limit"], 2)
        self.assertEqual(comp.call_count, 2)
        self.assertEqual(AssistantMessage.objects.filter(thread_id=t["id"]).count(), 4)

    def test_provider_failure_saves_nothing_and_costs_no_quota(self):
        t = self.c.post("/api/assistant/threads/", {}, format="json").json()
        with mock.patch("assistant.providers.complete", side_effect=providers.ProviderError("Could not reach Claude.", 502)):
            r = self.send(t["id"], "hello")
        self.assertEqual(r.status_code, 502)
        self.assertEqual(AssistantMessage.objects.count(), 0)
        self.assertEqual(self.c.get("/api/assistant/config/").json()["quota"]["used"], 0)

    def test_no_provider_configured(self):
        t = self.c.post("/api/assistant/threads/", {}, format="json").json()
        empty = {k: {**v, "api_key": "", "base_url": "" if k == "llama" else v["base_url"]} for k, v in KEYS.items()}
        with override_settings(AI_PROVIDERS=empty):
            r = self.send(t["id"], "hello")
        self.assertEqual(r.status_code, 503)

    def test_validation(self):
        t = self.c.post("/api/assistant/threads/", {}, format="json").json()
        self.assertEqual(self.send(t["id"], "   ").status_code, 400)
        self.assertEqual(self.send(t["id"], "x" * 9000).status_code, 400)
        self.assertEqual(self.c.patch("/api/assistant/profile/", {"memory": "x" * 5000}, format="json").status_code, 400)
        self.assertEqual(self.c.post("/api/assistant/threads/", {"provider": "nope"}, format="json").status_code, 400)
        with mock.patch("assistant.providers.complete") as comp:
            self.assertEqual(self.send(t["id"], "hi", provider="nope").status_code, 400)
        comp.assert_not_called()

    def test_threads_are_private_and_deletable(self):
        t = self.c.post("/api/assistant/threads/", {"title": "Secret"}, format="json").json()
        other = client_for(self.other)
        self.assertEqual(other.get(f"/api/assistant/threads/{t['id']}/").status_code, 404)
        self.assertEqual(other.delete(f"/api/assistant/threads/{t['id']}/").status_code, 404)
        self.assertEqual(other.post(f"/api/assistant/threads/{t['id']}/messages/", {"content": "x"}, format="json").status_code, 404)
        self.assertEqual(other.get("/api/assistant/threads/").json(), [])
        self.assertEqual(self.c.patch(f"/api/assistant/threads/{t['id']}/", {"title": "Renamed"}, format="json").json()["title"], "Renamed")
        self.assertEqual(self.c.delete(f"/api/assistant/threads/{t['id']}/").status_code, 204)
        self.assertEqual(self.c.get("/api/assistant/threads/").json(), [])
