"""Base class and HTTP helpers shared by all data-source modules.

Every source:
  * caches raw downloads under data/raw/<source.name>/ (never re-downloads silently)
  * identifies itself with a generic User-Agent (no personal data sent)
  * implements fetch() and returns a small status dict for the run log
"""
from __future__ import annotations

import json
import time
from abc import ABC, abstractmethod
from pathlib import Path

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

from pipeline.config_util import ROOT, load_config

RAW_ROOT = ROOT / "data" / "raw"
USER_AGENT = "martian-survival-map/0.1 (research prototype)"


class RateLimited(RuntimeError):
    """Server asked us to back off for longer than a pipeline run should wait."""


class SourceWarning(Exception):
    """A source could not produce its data (for example a missing input file).

    The run continues, the step is logged as WARNING, and the run status becomes
    success_with_warnings instead of a silent OK.
    """


def make_session() -> requests.Session:
    s = requests.Session()
    s.headers["User-Agent"] = USER_AGENT
    # 429 is NOT retried here: NASA DEMO_KEY can return Retry-After of many hours.
    # Callers see a 429 response and raise RateLimited with a clear message.
    retry = Retry(
        total=3,
        backoff_factor=2.0,  # 2s, 4s, 8s
        status_forcelist=(500, 502, 503, 504),
        respect_retry_after_header=False,
        allowed_methods=("GET",),
    )
    adapter = HTTPAdapter(max_retries=retry)
    s.mount("https://", adapter)
    s.mount("http://", adapter)
    return s


class DataSource(ABC):
    """One external dataset. Subclasses set `name` and implement `fetch`."""

    name: str = "base"
    description: str = ""

    def __init__(self) -> None:
        self.cfg = load_config()
        self.raw_dir = RAW_ROOT / self.name
        self.raw_dir.mkdir(parents=True, exist_ok=True)
        self.session = make_session()

    # --- helpers -----------------------------------------------------------
    def get_bytes_cached(self, url: str, dest: Path, timeout: int = 120) -> Path:
        """Download once; reuse the file on later runs."""
        if dest.exists() and dest.stat().st_size > 0:
            return dest
        dest.parent.mkdir(parents=True, exist_ok=True)
        r = self.session.get(url, timeout=timeout)
        r.raise_for_status()
        tmp = dest.with_suffix(dest.suffix + ".part")
        tmp.write_bytes(r.content)
        tmp.rename(dest)
        return dest

    def get_json(self, url: str, params: dict | None = None, timeout: int = 60):
        r = self.session.get(url, params=params, timeout=timeout)
        if r.status_code == 429:
            raise RateLimited(
                f"429 from {url.split('?')[0]} (Retry-After={r.headers.get('retry-after')}s). "
                "Set NASA_API_KEY in the environment for a higher quota."
            )
        r.raise_for_status()
        return r.json()

    def save_json(self, name: str, data) -> Path:
        path = self.raw_dir / name
        path.write_text(json.dumps(data, indent=1))
        return path

    def stamp(self) -> str:
        return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

    # --- contract ----------------------------------------------------------
    @abstractmethod
    def fetch(self) -> dict:
        """Download/refresh raw data. Return a status dict, e.g. {"files": 3}."""

    def status(self) -> dict:
        files = [p for p in self.raw_dir.rglob("*") if p.is_file()]
        return {"source": self.name, "files": len(files)}
