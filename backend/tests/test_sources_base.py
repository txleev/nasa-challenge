"""Base source contract: HTTP policy, rate-limit handling, caching, status."""
import pytest

from pipeline.sources import base
from pipeline.sources.base import DataSource, RateLimited, make_session


class _Resp:
    def __init__(self, status, payload=None, headers=None):
        self.status_code = status
        self._payload = payload
        self.headers = headers or {}

    def json(self):
        return self._payload

    def raise_for_status(self):
        if self.status_code >= 400:
            raise RuntimeError(f"HTTP {self.status_code}")


class _FakeSession:
    def __init__(self, resp):
        self.resp = resp
        self.calls = []

    def get(self, url, params=None, timeout=None):
        self.calls.append((url, params))
        return self.resp


class _Dummy(DataSource):
    name = "test_dummy"

    def fetch(self):
        return {}


@pytest.fixture
def isolated_raw(tmp_path, monkeypatch):
    monkeypatch.setattr(base, "RAW_ROOT", tmp_path / "raw")
    return tmp_path / "raw"


def test_session_does_not_retry_429_but_retries_5xx():
    s = make_session()
    retry = s.get_adapter("https://x").max_retries
    assert 429 not in retry.status_forcelist
    assert 503 in retry.status_forcelist
    assert retry.respect_retry_after_header is False


def test_session_sends_generic_user_agent():
    assert "martian-survival-map" in make_session().headers["User-Agent"]


def test_get_json_raises_rate_limited_with_clear_message(isolated_raw):
    src = _Dummy()
    src.session = _FakeSession(_Resp(429, headers={"retry-after": "46000"}))
    with pytest.raises(RateLimited, match="Retry-After=46000"):
        src.get_json("https://api.example/x")


def test_get_json_returns_payload(isolated_raw):
    src = _Dummy()
    src.session = _FakeSession(_Resp(200, payload={"a": 1}))
    assert src.get_json("https://api.example/x") == {"a": 1}


def test_save_json_writes_under_source_raw_dir(isolated_raw):
    src = _Dummy()
    path = src.save_json("out.json", [1, 2])
    assert path == isolated_raw / "test_dummy" / "out.json"
    assert path.read_text().startswith("[")


def test_status_counts_files(isolated_raw):
    src = _Dummy()
    src.save_json("a.json", {})
    src.save_json("b.json", {})
    assert src.status() == {"source": "test_dummy", "files": 2}


def test_get_bytes_cached_skips_existing_file(isolated_raw, tmp_path):
    src = _Dummy()
    dest = src.raw_dir / "f.bin"
    dest.write_bytes(b"cached")
    src.session = _FakeSession(_Resp(500))  # would fail if it tried the network
    assert src.get_bytes_cached("https://x/f.bin", dest) == dest
    assert src.session.calls == []
