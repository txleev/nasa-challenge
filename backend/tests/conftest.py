"""Shared fixtures.

Database tests need DATABASE_URL (set in docker-compose.yml). Each test gets its own
PostgreSQL schema, migrated from scratch and dropped afterwards, so tests never touch
real data and can run in any order.
"""
from __future__ import annotations

import json
import os
import uuid
from pathlib import Path

import pytest

FIXTURES = Path(__file__).resolve().parent / "fixtures"


def load_fixture(name: str):
    return json.loads((FIXTURES / name).read_text())


@pytest.fixture
def fixtures_dir() -> Path:
    return FIXTURES


@pytest.fixture
def pg(request):
    """Connection inside a fresh schema with migrations applied. Skips if no database."""
    dsn = os.environ.get("DATABASE_URL")
    if not dsn:
        pytest.skip("DATABASE_URL not set")
    psycopg = pytest.importorskip("psycopg")
    try:
        conn = psycopg.connect(dsn, autocommit=False)
    except psycopg.OperationalError as e:
        pytest.skip(f"database not reachable: {e}")

    from app import db

    schema = f"test_{uuid.uuid4().hex[:10]}"
    with conn.cursor() as cur:
        cur.execute(f"CREATE SCHEMA {schema}")
        cur.execute(f"SET search_path TO {schema}, public")
    conn.commit()
    db.migrate(conn)
    try:
        yield conn
    finally:
        conn.rollback()
        with conn.cursor() as cur:
            cur.execute(f"DROP SCHEMA {schema} CASCADE")
        conn.commit()
        conn.close()
