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


DEFAULT_REDIS_URL = "redis://localhost:6379/0"
DEFAULT_KAFKA_BROKERS = "localhost:9092"
DEFAULT_S3_ENDPOINT = "http://localhost:9000"


def redis_url() -> str:
    """Key-value store: live trip state, route cache. Not used by the pipeline yet."""
    return os.environ.get("REDIS_URL", DEFAULT_REDIS_URL)


def kafka_brokers() -> str:
    """Trip event log (Redpanda, Kafka API). Not used by the pipeline yet."""
    return os.environ.get("KAFKA_BROKERS", DEFAULT_KAFKA_BROKERS)


def s3_endpoint() -> str:
    """Object storage for images and rasters (RustFS, S3 API). Not used yet."""
    return os.environ.get("S3_ENDPOINT", DEFAULT_S3_ENDPOINT)


def log_level() -> str:
    return os.environ.get("LOG_LEVEL", "INFO").upper()


def log_format() -> str:
    return os.environ.get("LOG_FORMAT", "text").lower()
