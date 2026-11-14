"""PostgreSQL connection and forward-only migrations.

Migrations are plain SQL files in backend/db/migrations/, applied in filename order.
Each runs in its own transaction and is recorded in schema_migrations, so running
migrate() repeatedly is a no-op.
"""
from __future__ import annotations

import logging
from pathlib import Path

import psycopg

log = logging.getLogger("app.db")

MIGRATIONS_DIR = Path(__file__).resolve().parent.parent / "db" / "migrations"


def connect(dsn: str) -> psycopg.Connection:
    log.debug("connecting to database", extra={"dsn_host": _host(dsn)})
    return psycopg.connect(dsn, autocommit=False)


def _host(dsn: str) -> str:
    """Host part only, so logs never contain the password."""
    return dsn.split("@", 1)[-1].split("/", 1)[0] if "@" in dsn else "local"


def migrate(conn: psycopg.Connection, migrations_dir: Path = MIGRATIONS_DIR) -> list[str]:
    """Apply pending migrations. Returns the names applied in this call."""
    with conn.cursor() as cur:
        cur.execute(
            "CREATE TABLE IF NOT EXISTS schema_migrations ("
            " version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())"
        )
        cur.execute("SELECT version FROM schema_migrations")
        done = {row[0] for row in cur.fetchall()}
    conn.commit()

    applied = []
    for path in sorted(migrations_dir.glob("*.sql")):
        if path.name in done:
            continue
        log.info("applying migration %s", path.name)
        with conn.cursor() as cur:
            cur.execute(path.read_text())
            cur.execute("INSERT INTO schema_migrations (version) VALUES (%s)", (path.name,))
        conn.commit()
        applied.append(path.name)
    if not applied:
        log.debug("schema up to date")
    return applied
