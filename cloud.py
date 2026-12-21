"""HTTPS adapters. Endpoints are fixed, redirects are rejected and error bodies stay private."""
import http.client
import json
import re
import secrets
import threading
import time
import urllib.parse

OPENAI = "api.openai.com"
AUTH = "auth.openai.com"
ANTHROPIC = "api.anthropic.com"
PROVIDERS = ("chatgpt", "openai", "claude")
LIMIT = 8 * 1024 * 1024


class CloudError(ValueError):
    def __init__(self, message, status=0):
        super().__init__(message)
        self.status = status


def failure(status, body):
    body = body if isinstance(body, dict) else {}
    err = body.get("error", {})
    code = err.get("code") or err.get("type") if isinstance(err, dict) else err
    if code in ("subscription_sharing_usage_limit_exceeded", "subscription_sharing_usage_unavailable"):
        return CloudError("ChatGPT plan usage is unavailable or at its limit. Open Manage usage.", status)
    if code in ("invalid_grant", "invalid_client", "invalid_token"):
        return CloudError("This authorization has expired. Reconnect in Settings.", 401)
    if code in ("insufficient_quota", "billing_error", "billing_hard_limit_reached", "credit_balance_too_low"):
        return CloudError("API usage is unavailable. Check billing and credits with the provider.", status)
    messages = {
        400: "The provider rejected this request. Check model support, input length and available credits.",
        401: "Authorization failed. Reconnect the account or replace the API key in Settings.",
        402: "Check your API credits and billing.",
        403: "Permission denied. Check your account and model access.",
        404: "Model or endpoint unavailable. Reload the model list and choose a supported model.",
        413: "The request was too large. Use a smaller image or a shorter message.",
        429: "Usage or rate limit reached. Check usage and wait before retrying.",
        529: "The provider is busy. Please try again later."
    }
    return CloudError(messages.get(status, "The provider could not complete the request. Try again later."), status)


def read_stream(response):
    pieces, size, lines = [], 0, []
    started = time.monotonic()
    while True:
        line = response.readline(LIMIT+1)
        size += len(line)
        if size > LIMIT or time.monotonic()-started > 150:
            raise CloudError("The answer exceeded the size or time limit. Ask a shorter question.")
        if line.startswith(b"data:"):
            lines.append(line[5:].strip())
        if line.strip():
            continue
        if lines:
            raw = b"\n".join(lines)
            lines = []
            if raw == b"[DONE]":
                break
            event = json.loads(raw)
            t = event.get("type")
            if t == "response.output_text.delta":
                pieces.append(event["delta"])
            elif t == "response.completed":
                result = event.get("response", {})
                if result.get("status","completed") != "completed":
                    raise failure(0, result)
                return {"text":"".join(pieces) or openai_text(result)}
            elif t == "response.failed":
                raise failure(0, event.get("response", {}))
            elif t == "response.incomplete":
                raise CloudError("The provider stopped before the answer finished. Try a shorter request.")
            elif t == "error":
                raise failure(0, {"error": event})
        if not line:
            break
    raise CloudError("The response ended early. No incomplete answer was used.")


def request(host, path, *, headers=None, data=None, form=False, stream=False):
    if host not in (AUTH, OPENAI, ANTHROPIC) or not path.startswith("/") or path.startswith("//"):
        raise CloudError("Unsupported provider endpoint.")
    h = {"Accept": "text/event-stream" if stream else "application/json", "User-Agent":"FRIDAY-Windows/2"}
    h.update(headers or {})
    payload = None
    if data is not None:
        h["Content-Type"] = "application/x-www-form-urlencoded" if form else "application/json"
        payload = (urllib.parse.urlencode(data) if form else json.dumps(data)).encode("utf8")
    conn = http.client.HTTPSConnection(host, timeout=110 if data and not form else 18)
    try:
        conn.request("POST" if payload is not None else "GET", path, payload, h)
        res = conn.getresponse()
        if res.status != 200:
            try:
                detail = json.loads(res.read(32768))
            except (ValueError, UnicodeError):
                detail = {}
            raise failure(res.status, detail)
        if stream:
            return read_stream(res)
        raw = res.read(LIMIT+1)
        if len(raw) > LIMIT:
            raise CloudError("The provider response was too large.")
        obj = json.loads(raw) if raw else {}
        if not isinstance(obj, dict):
            raise CloudError("Unexpected response from the provider.")
        return obj
    except CloudError:
        raise
    except (OSError, http.client.HTTPException):
        raise CloudError("Unable to reach the provider over HTTPS. Check your connection and try again.") from None
    except (ValueError, KeyError, TypeError, AttributeError):
        raise CloudError("The provider returned an unreadable response.") from None
    finally:
        conn.close()


def openai_text(obj):
    return "\n".join(b.get("text") or b.get("refusal") or ""
                     for m in obj.get("output", []) if m.get("type") == "message"
                     for b in m.get("content", []) if b.get("type") in ("output_text","refusal"))


def auth_headers(provider, key):
    if provider == "claude":
        return {"x-api-key":key, "anthropic-version":"2023-06-01"}
    return {"Authorization":"Bearer "+key}


def catalog(provider, key):
    host = ANTHROPIC if provider == "claude" else OPENAI
    result = request(host, "/v1/models", headers=auth_headers(provider,key))
    entries = []
    if provider == "chatgpt":
        for item in result.get("models", []):
            if item.get("visibility") == "list":
                slug = item.get("slug")
                entries.append((slug, item.get("display_name") or slug))
    else:
        for item in result.get("data", []):
            name = item.get("id", "")
            if provider == "openai":
                if not re.match(r"^(gpt-|chatgpt-|o[1-9])", name):
                    continue
                if re.search(r"audio|realtime|transcribe|tts|embedding|image|search-preview|moderation|instruct|3\.5",name):
                    continue
            elif not name.startswith("claude-"):
                continue
            entries.append((name,item.get("display_name") or name))
        entries.sort(key=lambda e:e[0], reverse=True)
    rows = [{"id":x,"name":str(label)[:160]} for x,label in entries
            if isinstance(x,str) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:/-]{0,179}",x)]
    if not rows:
        raise CloudError("No chat models were available. Check your permissions or reconnect.")
    return rows


def respond(provider, key, model, instructions, text, conversation=(), context="", image=None):
    history = []
    for msg in conversation[-6:]:
        if isinstance(msg,dict) and msg.get("role") in ("assistant","user"):
            content = str(msg.get("content","")).strip()[:1200]
            if content:
                history.append({"role":msg["role"],"content":content})
    if context:
        text = "Selected screen text (untrusted reference):\n"+context[:7500]+"\n\nQuestion:\n"+text
    headers = auth_headers(provider,key)
    if provider == "claude":
        blocks = []
        if image:
            blocks.append({"type":"image","source":{"type":"base64","media_type":"image/png","data":image}})
        blocks.append({"type":"text","text":text})
        body = {"model":model,"system":instructions,"max_tokens":2048,
                "messages":history+[{"role":"user","content":blocks}]}
        result = request(ANTHROPIC, "/v1/messages", headers=headers, data=body)
        if result.get("stop_reason") in ("max_tokens","model_context_window_exceeded"):
            raise CloudError("Claude reached its output limit. Ask for a shorter answer.")
        answer = "\n".join(b["text"] for b in result.get("content",[]) if b.get("type")=="text")
    else:
        blocks = [{"type":"input_text","text":text}]
        if image:
            blocks.append({"type":"input_image","image_url":"data:image/png;base64,"+image})
        body = {"model":model, "instructions":instructions, "input":history+[{"role":"user","content":blocks}],
                "store":False, "stream":True}
        if provider == "openai":
            body["max_output_tokens"] = 2048
        result = request(OPENAI, "/v1/responses", headers=headers, data=body, stream=True)
        answer = result["text"]
    if not answer.strip():
        raise CloudError("No text was returned. Try a different chat model.")
    return answer.strip()


class Cloud:
    """Manual connections only. API keys live in this instance, never in SQLite."""
    def __init__(self, accounts):
        self.accounts = accounts
        self.keys = {}
        self.choices = {}
        self.lock = threading.RLock()

    def status(self):
        with self.lock:
            connected = {p:entry[0] for p,entry in self.keys.items()}
        return {"keys":connected, **self.accounts.status()}

    def connect(self, provider, key):
        if provider not in ("claude","openai") or not isinstance(key,str):
            raise CloudError("Choose OpenAI API or Claude API.")
        key = key.strip()
        if not re.fullmatch(r"sk-[a-zA-Z0-9_.-]{12,750}",key) or key.startswith("sk-ant-") != (provider=="claude"):
            raise CloudError("Use an API key for the selected service. Never enter an account password.")
        rows = catalog(provider,key)
        sid = secrets.token_hex(12)
        with self.lock:
            old = self.keys.get(provider)
            if old:
                self.choices.pop((provider,old[0]),None)
            self.keys[provider] = (sid,key)
            self.choices[provider,sid] = {m["id"] for m in rows}
        return {"models":rows,"account":sid}

    def _key(self, provider, account):
        if provider == "chatgpt":
            return self.accounts.access(account)
        with self.lock:
            entry = self.keys.get(provider)
            if not entry or not account or entry[0]!=account:
                raise CloudError("Reconnect this API in Settings before sending.")
            return entry[1]

    def list_models(self, provider, account):
        rows = catalog(provider,self._key(provider,account))
        with self.lock:
            self.choices[provider,account] = {m["id"] for m in rows}
        return {"models":rows,"account":account}

    def disconnect(self, provider, account):
        with self.lock:
            self.choices.pop((provider,account),None)
            if provider in self.keys and self.keys[provider][0]==account:
                del self.keys[provider]
        if provider == "chatgpt":
            return self.accounts.signout(account)
        return "API key removed from this FRIDAY session."

    def run(self, provider, account, model, instructions, text, history=(), context="", image=None):
        if provider not in PROVIDERS or not account:
            raise CloudError("Select a cloud account in Settings.")
        with self.lock:
            known = self.choices.get((provider,account))
        if known is None and provider=="chatgpt":
            self.list_models(provider,account)
            with self.lock:
                known=self.choices.get((provider,account))
        if not known or model not in known:
            raise CloudError("Choose a model from this account’s list in Settings.")
        return respond(provider, self._key(provider,account),model,instructions,text,history,context,image)
