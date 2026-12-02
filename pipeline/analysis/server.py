"""Tiny HTTP service for trip analysis. Holds the LLM API key (OpenRouter or Anthropic) so it never reaches the browser.

    ANTHROPIC_API_KEY=... .venv/bin/python -m pipeline.analysis.server   # :8788

POST /api/analyze  body = TripFacts JSON  ->  {assessment, narrative, source, note, ...}
GET  /api/health   -> {ok, llm}
Without a key the rules still run and a template text is returned."""
import hashlib
import json
import logging
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from pydantic import ValidationError

from .facts import TripFacts
from .narrate import llm_available, model_name, narrate, provider
from .rules import assess

MAX_BODY = 64_000
CALLS_PER_HOUR = int(os.environ.get("ANALYSIS_CALLS_PER_HOUR", "60"))
_cache: dict[str, dict] = {}
_calls: list[float] = []
_lock = threading.Lock()
log = logging.getLogger("analysis")


def _budget_ok() -> bool:
    with _lock:
        now = time.time()
        _calls[:] = [t for t in _calls if now - t < 3600]
        if len(_calls) >= CALLS_PER_HOUR:
            return False
        _calls.append(now)
        return True


def analyze(payload: dict) -> dict:
    facts = TripFacts.model_validate(payload)
    key = hashlib.sha256(facts.model_dump_json().encode()).hexdigest()
    with _lock:
        if key in _cache:
            return _cache[key]
    a = assess(facts)
    # The hourly cap protects paid or free remote quotas; a local model has none.
    if llm_available() and provider() != "local" and not _budget_ok():
        from .narrate import template
        story = {"narrative": template(facts, a).model_dump(), "source": "template", "note": "AI summary limit reached for this hour. Showing the automatic text.", "attempts": 0, "rejected": []}
    else:
        story = narrate(facts, a)
    result = {"assessment": a.to_dict(), **story, "generated": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
    if story["source"] == "ai":
        with _lock:
            _cache[key] = result
    return result


class Handler(BaseHTTPRequestHandler):
    def _send(self, code: int, body: dict):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/api/health":
            return self._send(200, {"ok": True, "llm": llm_available(), "provider": provider(), "model": model_name() if llm_available() else None})
        self._send(404, {"error": "not found"})

    def do_POST(self):
        if self.path != "/api/analyze":
            return self._send(404, {"error": "not found"})
        size = int(self.headers.get("Content-Length") or 0)
        if size <= 0 or size > MAX_BODY:
            return self._send(413, {"error": "body missing or too large"})
        try:
            payload = json.loads(self.rfile.read(size))
            return self._send(200, analyze(payload))
        except (json.JSONDecodeError, ValidationError) as e:
            msg = e.errors(include_url=False, include_input=False)[:5] if isinstance(e, ValidationError) else "invalid JSON"
            return self._send(400, {"error": "invalid trip facts", "details": msg})
        except Exception:
            log.exception("analysis failed")
            return self._send(500, {"error": "analysis failed"})

    def log_message(self, fmt, *args):
        log.info("%s - %s", self.address_string(), fmt % args)


def load_env_file(path: str = ".env.local") -> None:
    """Read KEY=VALUE lines from the git-ignored .env.local at the repo root; real environment variables win."""
    try:
        with open(path, encoding="utf-8") as fh:
            for line in fh:
                key, sep, value = line.strip().partition("=")
                if sep and key and not key.startswith("#"):
                    os.environ.setdefault(key.strip(), value.strip().strip("\"'"))
    except FileNotFoundError:
        pass


def main():
    load_env_file()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    port = int(os.environ.get("ANALYSIS_PORT", "8788"))
    log.info("analysis server on 127.0.0.1:%d (AI summary %s)", port, f"on: {provider()} / {model_name()}" if llm_available() else "OFF: no API key")
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()


if __name__ == "__main__":
    main()
