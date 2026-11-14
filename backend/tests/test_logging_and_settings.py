"""Logging output format and environment-driven settings."""
import json
import logging

from app import settings
from app.logging_setup import JsonFormatter, setup_logging


def _record(msg="hello", **extra):
    rec = logging.LogRecord("pipeline.x", logging.INFO, __file__, 1, msg, None, None)
    for k, v in extra.items():
        setattr(rec, k, v)
    return rec


def test_json_formatter_emits_valid_json_with_extra_fields():
    out = JsonFormatter().format(_record("ok", step="donki", seconds=1.5))
    data = json.loads(out)
    assert data["msg"] == "ok"
    assert data["level"] == "INFO"
    assert data["logger"] == "pipeline.x"
    assert data["step"] == "donki"
    assert data["seconds"] == 1.5
    assert "ts" in data


def test_json_formatter_does_not_leak_std_attributes():
    data = json.loads(JsonFormatter().format(_record()))
    assert "pathname" not in data and "lineno" not in data


def test_setup_logging_respects_env(monkeypatch):
    monkeypatch.setenv("LOG_FORMAT", "json")
    monkeypatch.setenv("LOG_LEVEL", "debug")
    setup_logging()
    root = logging.getLogger()
    assert root.level == logging.DEBUG
    assert isinstance(root.handlers[0].formatter, JsonFormatter)
    monkeypatch.setenv("LOG_FORMAT", "text")
    setup_logging()
    assert not isinstance(logging.getLogger().handlers[0].formatter, JsonFormatter)


def test_database_url_unset_returns_none(monkeypatch):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    assert settings.database_url() is None


def test_database_url_from_env(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", "postgresql://u:p@h:5432/d")
    assert settings.database_url() == "postgresql://u:p@h:5432/d"
