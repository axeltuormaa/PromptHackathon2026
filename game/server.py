#!/usr/bin/env python3
"""Local server for the six-agent Strategic Response Simulation (standard library only).

    python3 game/server.py            # http://localhost:8000
    python3 game/server.py 8080       # another port

Serves the static game files and proxies "Live AI" agent calls to Claude through the Claude Code CLI
(`claude -p`), ONE AGENT PER CALL. The calls use the Claude subscription (Pro/Max) that `claude` is logged in
with: no API key is used. ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN and ANTHROPIC_BASE_URL are removed from the
CLI's environment so usage can never be billed to an API account.

    CLAUDE_MODEL=sonnet   model alias or id passed to `claude --model` (default: sonnet; also haiku, opus)
    CLAUDE_BIN=...        path to the claude executable (default: `claude` on PATH)
    CLAUDE_CODE_OAUTH_TOKEN  optional: a token from `claude setup-token` (e.g. on a server without a login)
    LIVE_AI=0             turn Live AI off (the Docker image starts with it off)
    HOST, PORT            where to listen (default 127.0.0.1:8000; the Docker image uses 0.0.0.0 and $PORT)

Endpoints
  GET  /health       -> {"ok": true} (health check for hosting, e.g. Maritime)
  GET  /api/status   -> {"ai": true|false, "model": "..."}
  POST /api/agent    -> one agent's action as JSON (or {"error": "..."} with status 502)
                        body = the context built by js/core/agents.js agentContext(): the agent's own private
                        information, the state, the player's decision and the actions already taken this round.
  POST /api/ask      -> {"answer": "..."}: "Ask an agent". body = {"scenario": id, "question": "...", "context": agentContext()};
                        the agent answers in character from its own context; answers are cached for offline replay.
  POST /api/cache    -> {"scenario": id, "key": "optionA>optionB", "actions": {agentId: rawAction}}
                        merges one round of a live run into game/cache/<scenario>.json (and cache/index.json) so the
                        demo can replay it offline with any static file server.
The browser validates every reply (js/core/agents.js normalizeAction) and clamps effects to the lever limits;
on any error it falls back to the rule-based behaviour.
"""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE_DIR = os.path.join(HERE, "cache")
CLAUDE_BIN = os.environ.get("CLAUDE_BIN") or shutil.which("claude")
LIVE_AI = bool(CLAUDE_BIN) and os.environ.get("LIVE_AI", "1") != "0"
AGENT_MODEL = os.environ.get("CLAUDE_MODEL", "sonnet")
MODEL = "Claude Code (subscription) · " + AGENT_MODEL
TIMEOUT_S = 65  # the browser gives up after 70 s
WORK_DIR = os.path.join(tempfile.gettempdir(), "vireon-agent")  # empty folder: no project CLAUDE.md or files to read
MAX_BODY = 400_000
_cache_lock = threading.Lock()

# Same shape as AI_ACTION_SCHEMA in js/core/agents.js (structured outputs keep the reply parseable).
ACTION_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "required": ["action", "headline", "quote", "why_it_benefits_them", "effects", "reacts_to", "fact_ids", "confidence"],
    "properties": {
        "action": {"type": "string"}, "headline": {"type": "string"}, "quote": {"type": "string"}, "why_it_benefits_them": {"type": "string"},
        "effects": {"type": "array", "items": {"type": "object", "additionalProperties": False, "required": ["meter", "delta"],
                                               "properties": {"meter": {"type": "string"}, "delta": {"type": "number"}}}},
        "reacts_to": {"type": "array", "items": {"type": "string"}},
        "fact_ids": {"type": "array", "items": {"type": "string"}},
        "confidence": {"type": "number"},
    },
}

SYSTEM = (
    "You play ONE agent in a strategic response simulation. You are not an assistant to the player and you owe the player "
    "no loyalty. Pick the single action (one lever) that best serves YOUR OWN objective given the state, even if it hurts "
    "the player. You may build on actions other agents already took this round. Rules: choose 'action' from your levers' ids "
    "only; 'headline' has at most 12 words; 'quote' is one sentence in your own voice; 'why_it_benefits_them' is one sentence "
    "about why this serves you; 'effects' lists the meters your action moves, each delta within that lever's min/max for that "
    "meter (positive raises the meter's value), at most three; 'reacts_to' lists ids from canReactTo (use 'player' when you react "
    "to the player's decision); 'fact_ids' lists only fact ids from your private facts that you used; use only numbers that appear "
    "in your input. Choosing the 'hold' lever with no effects is allowed when nothing is worth doing. "
    "'previousRounds' is what you could observe in earlier quarters (your own moves are marked 'you'): keep your story "
    "consistent with it and build on it rather than repeating a move for no reason. A lever's min/max is the outer limit, "
    "not the default: size each delta to what this situation and your facts justify, remembering that your moves also cost "
    "you (a price cut costs your own margin, a lapse costs a customer its supplier)."
)

ASK_SYSTEM = (
    "You are one agent in a strategic response simulation; the input JSON says who you are, what you want, what only you "
    "know, the state of play and what you could observe in earlier quarters. A member of the company's leadership team asks "
    "you a question. Answer in character, in the first person, in at most three sentences of plain English. Use only facts "
    "and numbers that appear in the input; if the input does not say, say that you cannot tell. You act in your own "
    "interest and owe the company no loyalty, but you answer honestly about what you would do and why. No lists, no markdown."
)


def build_prompt(ctx):
    """The prompt contains ONLY this agent's information: the context from the browser is already scoped to it."""
    return "It is your turn. Input JSON:\n" + json.dumps(ctx, ensure_ascii=False)


JSON_RULE = ("Reply with ONLY one JSON object (no prose, no code fences) that matches this JSON Schema: "
             + json.dumps(ACTION_SCHEMA))


def _clean_env():
    env = dict(os.environ)
    for k in list(env):
        if k.startswith("ANTHROPIC_"):  # never fall back to API billing
            del env[k]
    return env


def _parse_json(text):
    text = (text or "").strip()
    if text.startswith("```"):
        text = re.sub(r"^```[a-zA-Z]*\s*|\s*```$", "", text)
    a, b = text.find("{"), text.rfind("}")
    if a < 0 or b <= a:
        raise RuntimeError("No JSON in the reply")
    return json.loads(text[a:b + 1])


def _run_claude(system, prompt, label):
    """One `claude -p` call in an empty folder, without tools or MCP servers. Returns the parsed result message."""
    if not LIVE_AI:
        raise RuntimeError("Live AI is off on this server")
    os.makedirs(WORK_DIR, exist_ok=True)
    cmd = [CLAUDE_BIN, "-p", "--output-format", "json", "--model", AGENT_MODEL,
           "--system-prompt", system, "--strict-mcp-config",
           "--no-session-persistence", "--tools", ""]
    t0 = time.time()
    try:
        proc = subprocess.run(cmd, input=prompt, capture_output=True, text=True,
                              timeout=TIMEOUT_S, cwd=WORK_DIR, env=_clean_env())
    except subprocess.TimeoutExpired:
        raise RuntimeError("Claude did not answer within %d s" % TIMEOUT_S)
    sys.stderr.write("%s: claude -p took %.1f s\n" % (label, time.time() - t0))
    try:
        out = json.loads(proc.stdout)
    except ValueError:
        raise RuntimeError("claude -p failed: " + (proc.stderr or proc.stdout or "no output").strip()[:300])
    if isinstance(out, list):  # some versions print a list of messages; the last one is the result
        out = next((m for m in reversed(out) if isinstance(m, dict) and m.get("type") == "result"), {})
    if out.get("is_error") or proc.returncode != 0:
        raise RuntimeError("claude -p: " + str(out.get("result") or out.get("subtype") or proc.stderr)[:300])
    return out


def call_claude(ctx):
    agent_id = ctx.get("agent", {}).get("id", "?") if isinstance(ctx.get("agent"), dict) else "?"
    out = _run_claude(SYSTEM + " " + JSON_RULE, build_prompt(ctx), "agent " + agent_id)
    if isinstance(out.get("structured_output"), dict):
        return out["structured_output"]
    return _parse_json(out.get("result"))


def ask_agent(payload):
    """'Ask an agent': one question to one agent, answered in character from that agent's own context."""
    question = str(payload.get("question") or "").strip()
    ctx = payload.get("context")
    if not question or len(question) > 300 or not isinstance(ctx, dict):
        raise ValueError("ask needs a question (at most 300 characters) and the agent's context")
    prompt = "Input JSON:\n" + json.dumps(ctx, ensure_ascii=False) + "\n\nQuestion from the leadership team: " + question
    agent_id = ctx.get("agent", {}).get("id", "?") if isinstance(ctx.get("agent"), dict) else "?"
    answer = str(_run_claude(ASK_SYSTEM, prompt, "ask " + agent_id).get("result") or "").strip()
    if not answer:
        raise RuntimeError("empty answer")
    return answer[:900]


# ------------------------------------------------------------------ cache of live runs (replayed offline)
SAFE_ID = re.compile(r"^[A-Za-z0-9_.-]{1,64}$")
SAFE_KEY = re.compile(r"^[A-Za-z0-9_.:>-]{1,600}$")


def _update_cache(scenario, change):
    os.makedirs(CACHE_DIR, exist_ok=True)
    path = os.path.join(CACHE_DIR, scenario + ".json")
    with _cache_lock:
        data = {"version": 1, "scenario": scenario, "model": MODEL, "rounds": {}}
        if os.path.exists(path):
            with open(path, encoding="utf-8") as f:
                data = json.load(f)
        change(data)
        with open(path, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=1, ensure_ascii=False)
        index_path = os.path.join(CACHE_DIR, "index.json")
        index = {}
        if os.path.exists(index_path):
            with open(index_path, encoding="utf-8") as f:
                index = json.load(f)
        index[scenario] = {"rounds": len(data.get("rounds", {})), "asks": len(data.get("asks", {})), "model": MODEL}
        with open(index_path, "w", encoding="utf-8") as f:
            json.dump(index, f, indent=1)
    return data


def save_round(scenario, key, actions):
    if not SAFE_ID.match(scenario or "") or not SAFE_KEY.match(key or "") or not isinstance(actions, dict):
        raise ValueError("bad cache entry")
    for agent_id, action in actions.items():
        if not SAFE_ID.match(agent_id) or not isinstance(action, dict):
            raise ValueError("bad action for " + str(agent_id)[:40])
    data = _update_cache(scenario, lambda d: d.setdefault("rounds", {}).__setitem__(key, {"actions": actions}))
    return len(data["rounds"])


def save_ask(scenario, agent_id, question, answer):
    """Answers are cached by agent and exact question, so a demo can replay them offline."""
    if not SAFE_ID.match(scenario or "") or not SAFE_ID.match(agent_id or ""):
        raise ValueError("bad ask entry")
    _update_cache(scenario, lambda d: d.setdefault("asks", {}).__setitem__(agent_id + "::" + question, answer))


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, fmt, *args):
        # send_error() logs an HTTPStatus as the first argument: compare its text, or every 404 crashes the reply
        if args and "/api/" in str(args[0]):
            sys.stderr.write("%s\n" % (fmt % args))

    def _json(self, code, obj):
        data = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/health" or self.path.startswith("/health?"):
            return self._json(200, {"ok": True})
        if self.path.startswith("/api/status"):
            return self._json(200, {"ai": LIVE_AI, "model": MODEL})
        return super().do_GET()

    def do_POST(self):
        if (self.path.startswith("/api/agent") or self.path.startswith("/api/ask")) and not LIVE_AI:
            return self._json(503, {"error": "Live AI is off on this server"})
        if not (self.path.startswith("/api/agent") or self.path.startswith("/api/cache") or self.path.startswith("/api/ask")):
            return self._json(404, {"error": "not found"})
        n = int(self.headers.get("Content-Length") or 0)
        if n <= 0 or n > MAX_BODY:
            return self._json(400, {"error": "bad request size"})
        try:
            payload = json.loads(self.rfile.read(n).decode("utf-8"))
            if self.path.startswith("/api/cache"):
                return self._json(200, {"saved": save_round(payload.get("scenario"), payload.get("key"), payload.get("actions"))})
            if self.path.startswith("/api/ask"):
                answer = ask_agent(payload)
                agent_id = (payload.get("context") or {}).get("agent", {}).get("id", "")
                try:
                    save_ask(payload.get("scenario"), agent_id, str(payload.get("question")).strip(), answer)
                except (ValueError, OSError):
                    pass  # an answer that cannot be cached is still shown
                return self._json(200, {"answer": answer})
            return self._json(200, call_claude(payload))
        except Exception as e:  # the browser falls back to the rule-based behaviour
            return self._json(502, {"error": str(e)[:400]})


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else int(os.environ.get("PORT") or 8000)
    host = os.environ.get("HOST", "127.0.0.1")
    handler = partial(Handler, directory=HERE)
    httpd = ThreadingHTTPServer((host, port), handler)
    # Maritime: the public web URL goes to the exposed port (--port), health checks to $PORT. Serve both.
    exposed = int(os.environ.get("__MARITIME_EXPOSED_PORT") or 0)
    if exposed and exposed != port:
        web = ThreadingHTTPServer((host, exposed), handler)
        threading.Thread(target=web.serve_forever, daemon=True).start()
        print("Also serving on http://%s:%d (public web port)" % (host, exposed), flush=True)
    if LIVE_AI:
        ai = "on: %s via %s (your Claude subscription, no API key)" % (AGENT_MODEL, CLAUDE_BIN)
    elif CLAUDE_BIN:
        ai = "off (LIVE_AI=0)"
    else:
        ai = "off (claude command not found: install Claude Code and log in)"
    print("Serving %s at http://%s:%d  ·  Live AI: %s" % (HERE, host, port, ai), flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
