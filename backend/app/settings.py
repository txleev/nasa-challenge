"""Runtime settings, read from environment variables.

DATABASE_URL  PostgreSQL DSN. Default matches docker-compose.yml on the host.
LOG_LEVEL     DEBUG | INFO | WARNING | ERROR (default INFO)
LOG_FORMAT    text | json (default text; use json in containers)
"""
from __future__ import annotations

import os

DEFAULT_DATABASE_URL = "postgresql://mars:mars@localhost:5432/mars"


def database_url() -> str | None:
    """DSN from the environment, or None when no database is configured."""
    return os.environ.get("DATABASE_URL") or None


def log_level() -> str:
    return os.environ.get("LOG_LEVEL", "INFO").upper()


def log_format() -> str:
    return os.environ.get("LOG_FORMAT", "text").lower()
