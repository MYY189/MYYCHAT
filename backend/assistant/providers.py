"""Thin HTTP adapters for OpenAI, Llama (any OpenAI-compatible server: Ollama, Groq, Together, vLLM...),
Anthropic Claude and Google Gemini. Only `requests` is needed; no vendor SDKs.

Each adapter takes a system prompt plus a list of {"role": "user"|"assistant", "content": str}
and returns the reply text."""
import logging
from dataclasses import dataclass

import requests
from django.conf import settings

logger = logging.getLogger(__name__)

TIMEOUT = 90


class ProviderError(Exception):
    def __init__(self, message, status=502):
        super().__init__(message)
        self.status = status


@dataclass(frozen=True)
class Provider:
    id: str
    label: str

    # --- configuration (read from settings at call time so tests can override) ---
    @property
    def cfg(self):
        return settings.AI_PROVIDERS[self.id]

    @property
    def available(self):
        return bool(self.cfg.get("api_key") or (self.id == "llama" and self.cfg.get("base_url")))

    @property
    def model(self):
        return self.cfg["model"]


PROVIDERS = {
    "claude": Provider("claude", "Claude"),
    "openai": Provider("openai", "OpenAI"),
    "gemini": Provider("gemini", "Gemini"),
    "llama": Provider("llama", "Llama"),
}


def _raise_for(resp, who):
    if resp.status_code < 400:
        return
    try:
        err = resp.json()
        msg = err.get("error", err)
        msg = msg.get("message") if isinstance(msg, dict) else str(msg)
    except Exception:  # noqa: BLE001
        msg = resp.text[:200]
    logger.warning("%s API error %s: %s", who, resp.status_code, (msg or "")[:300])
    if resp.status_code in (401, 403):
        raise ProviderError(f"{who} rejected the server's API key. Ask the admin to check it.", 502)
    if resp.status_code == 429:
        raise ProviderError(f"{who} is rate-limiting requests. Try again in a moment.", 503)
    raise ProviderError(f"{who} returned an error ({resp.status_code}).", 502)


def _post(url, who, **kw):
    try:
        return requests.post(url, timeout=TIMEOUT, **kw)
    except requests.RequestException as exc:
        logger.warning("%s request failed: %s", who, exc)
        raise ProviderError(f"Could not reach {who}.", 502) from exc


def _openai_compatible(cfg, who, system, messages, max_tokens, send_max_tokens):
    base = cfg["base_url"].rstrip("/")
    headers = {"Content-Type": "application/json"}
    if cfg.get("api_key"):
        headers["Authorization"] = f"Bearer {cfg['api_key']}"
    body = {"model": cfg["model"], "messages": [{"role": "system", "content": system}, *messages]}
    if send_max_tokens:
        body["max_tokens"] = max_tokens
    resp = _post(f"{base}/chat/completions", who, headers=headers, json=body)
    _raise_for(resp, who)
    try:
        return (resp.json()["choices"][0]["message"]["content"] or "").strip()
    except (KeyError, IndexError, TypeError, ValueError) as exc:
        raise ProviderError(f"{who} sent an unexpected response.") from exc


def _claude(cfg, system, messages, max_tokens):
    resp = _post(
        f"{cfg['base_url'].rstrip('/')}/v1/messages",
        "Claude",
        headers={"x-api-key": cfg["api_key"], "anthropic-version": "2023-06-01", "content-type": "application/json"},
        json={"model": cfg["model"], "max_tokens": max_tokens, "system": system, "messages": messages},
    )
    _raise_for(resp, "Claude")
    try:
        parts = [b.get("text", "") for b in resp.json()["content"] if b.get("type") == "text"]
    except (KeyError, TypeError, ValueError, AttributeError) as exc:
        raise ProviderError("Claude sent an unexpected response.") from exc
    return "".join(parts).strip()


def _gemini(cfg, system, messages, max_tokens):
    url = f"{cfg['base_url'].rstrip('/')}/models/{cfg['model']}:generateContent"
    contents = [{"role": "model" if m["role"] == "assistant" else "user", "parts": [{"text": m["content"]}]} for m in messages]
    resp = _post(
        url,
        "Gemini",
        headers={"x-goog-api-key": cfg["api_key"], "Content-Type": "application/json"},
        json={
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": contents,
            "generationConfig": {"maxOutputTokens": max_tokens},
        },
    )
    _raise_for(resp, "Gemini")
    try:
        data = resp.json()
        parts = data["candidates"][0]["content"]["parts"]
        return "".join(p.get("text", "") for p in parts).strip()
    except (KeyError, IndexError, TypeError, ValueError) as exc:
        reason = ""
        try:
            reason = resp.json().get("promptFeedback", {}).get("blockReason", "")
        except Exception:  # noqa: BLE001
            pass
        raise ProviderError("Gemini returned no answer" + (f" ({reason})." if reason else ".")) from exc


def complete(provider_id, system, messages, max_tokens=1024):
    provider = PROVIDERS.get(provider_id)
    if provider is None:
        raise ProviderError("Unknown AI provider.", 400)
    if not provider.available:
        raise ProviderError(f"{provider.label} is not configured on this server.", 400)
    cfg = provider.cfg
    if provider_id == "claude":
        text = _claude(cfg, system, messages, max_tokens)
    elif provider_id == "gemini":
        text = _gemini(cfg, system, messages, max_tokens)
    elif provider_id == "openai":
        text = _openai_compatible(cfg, "OpenAI", system, messages, max_tokens, send_max_tokens=False)
    else:
        text = _openai_compatible(cfg, "Llama", system, messages, max_tokens, send_max_tokens=True)
    if not text:
        raise ProviderError(f"{provider.label} returned an empty answer.")
    return text
