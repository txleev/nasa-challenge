"""Logging setup shared by the pipeline and (later) the API.

Text format for local runs, one JSON object per line for containers, so logs can
be shipped to any collector without parsing.
"""
from __future__ import annotations

import json
import logging
import sys
from datetime import datetime, timezone

from app import settings

TEXT_FORMAT = "%(asctime)s %(levelname)-7s %(name)s: %(message)s"

# Attributes that logging adds to every record; anything else passed via `extra=` is output.
_STD_ATTRS = set(vars(logging.makeLogRecord({}))) | {"message", "asctime", "taskName"}


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        payload = {
            "ts": datetime.fromtimestamp(record.created, timezone.utc).isoformat(timespec="milliseconds"),
            "level": record.levelname,
            "logger": record.name,
            "msg": record.getMessage(),
        }
        for key, value in record.__dict__.items():
            if key not in _STD_ATTRS and not key.startswith("_"):
                payload[key] = value
        if record.exc_info:
            payload["exc"] = self.formatException(record.exc_info)
        return json.dumps(payload, default=str)


def setup_logging(level: str | None = None, fmt: str | None = None) -> None:
    """Configure the root logger once. Safe to call repeatedly (replaces handlers)."""
    handler = logging.StreamHandler(sys.stderr)
    fmt = (fmt or settings.log_format()).lower()
    handler.setFormatter(JsonFormatter() if fmt == "json" else logging.Formatter(TEXT_FORMAT))

    root = logging.getLogger()
    root.handlers[:] = [handler]
    root.setLevel((level or settings.log_level()).upper())
    # Quiet noisy third-party loggers; our own INFO lines are what matters
    logging.getLogger("urllib3").setLevel(logging.WARNING)
    logging.getLogger("rasterio").setLevel(logging.WARNING)
