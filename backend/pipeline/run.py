"""Pipeline entry point.

  python -m pipeline.run                          # fetch, derive, load (needs DATABASE_URL)
  python -m pipeline.run --stages fetch,derive    # no database
  python -m pipeline.run --only donki,trek        # subset of fetch sources
  python -m pipeline.run --list                   # list sources and exit

Stages
  fetch   run source fetchers (download/cache raw data, write sitepack files)
  derive  DEM -> slope/roughness/hillshade -> cost map -> manifest.json
  load    write sitepack + raw output into PostgreSQL/PostGIS

Every step is logged to stderr and, when a database is configured, to pipeline_events.
A failing step does not stop the others. Exit code: 0 all ok, 1 some failed, 2 usage error.
"""
from __future__ import annotations

import argparse
import logging
import sys
import time

from app import db, settings
from app.logging_setup import setup_logging
from pipeline import load_db
from pipeline.sources import DEFAULT_SOURCES, REGISTRY
from pipeline.sources.base import SourceWarning

log = logging.getLogger("pipeline.run")
STAGES = ("fetch", "derive", "load")


def final_status(failed: int, warnings: int, steps: int) -> str:
    """Run status from step outcomes.

    success               every step ok
    success_with_warnings no failures, but some step reported a warning (missing input)
    partial               some steps failed, others succeeded
    failed                every step failed (or none ran)
    """
    if steps == 0 or failed == steps:
        return "failed"
    if failed:
        return "partial"
    return "success_with_warnings" if warnings else "success"


class RunRecorder:
    """Writes run and step outcomes to the database. No-op when conn is None."""

    def __init__(self, conn, stages: list[str]) -> None:
        self.conn = conn
        self.run_id: int | None = None
        self.failed = 0
        self.warnings = 0
        self.steps = 0
        if conn is not None:
            with conn.cursor() as cur:
                cur.execute(
                    "INSERT INTO pipeline_runs (stages) VALUES (%s) RETURNING id", (stages,)
                )
                self.run_id = cur.fetchone()[0]
            conn.commit()
            log.info("pipeline run started", extra={"run_id": self.run_id, "stages": stages})

    def event(self, step: str, level: str, message: str, details: dict | None = None) -> None:
        if self.conn is None or self.run_id is None:
            return
        import json

        with self.conn.cursor() as cur:
            cur.execute(
                "INSERT INTO pipeline_events (run_id, step, level, message, details) "
                "VALUES (%s, %s, %s, %s, %s::jsonb)",
                (self.run_id, step, level, message, json.dumps(details or {}, default=str)),
            )
        self.conn.commit()

    def finish(self, status: str) -> None:
        if self.conn is None or self.run_id is None:
            return
        import json

        details = {"steps": self.steps, "failed_steps": self.failed, "warning_steps": self.warnings}
        with self.conn.cursor() as cur:
            cur.execute(
                "UPDATE pipeline_runs SET finished_at = now(), status = %s, details = %s::jsonb WHERE id = %s",
                (status, json.dumps(details), self.run_id),
            )
        self.conn.commit()
        log.info("pipeline run finished", extra={"run_id": self.run_id, "status": status, **details})


def run_step(rec: RunRecorder, step: str, fn) -> bool:
    """Run one step and log its outcome. Returns False only when the step failed.

    SourceWarning and NotImplementedError are warnings: the step did not produce its
    data, but the run carries on and the status reflects it.
    """
    rec.steps += 1
    started = time.perf_counter()
    try:
        result = fn() or {}
    except (SourceWarning, NotImplementedError) as e:
        rec.warnings += 1
        log.warning("%s: %s", step, e, extra={"step": step})
        rec.event(step, "WARNING", str(e))
        return True
    except Exception as e:  # keep other steps running
        rec.failed += 1
        log.exception("%s failed", step)
        rec.event(step, "ERROR", str(e), {"error_type": type(e).__name__})
        return False
    took = round(time.perf_counter() - started, 2)
    log.info("%s ok", step, extra={"step": step, "seconds": took, "result": result})
    rec.event(step, "INFO", "ok", {"seconds": took, "result": result})
    return True


def derive_stage() -> dict:
    from pipeline import costmap, derive, manifest

    derive.main()
    costmap.main()
    manifest.main()
    return {"layers": "slope, aspect, roughness, hillshade, cost, passable"}


def load_stage(conn) -> dict:
    return load_db.load_all(conn)


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--only", help="comma-separated fetch source names")
    p.add_argument("--stages", default=",".join(STAGES), help="comma-separated: fetch,derive,load")
    p.add_argument("--list", action="store_true", help="list sources and exit")
    args = p.parse_args(argv)

    setup_logging()

    if args.list:
        for name, cls in REGISTRY.items():
            flag = "" if getattr(cls, "default_enabled", True) else "  (opt-in)"
            print(f"{name:16} {cls.description}{flag}")
        return 0

    stages = [s.strip() for s in args.stages.split(",") if s.strip()]
    bad = [s for s in stages if s not in STAGES]
    if bad:
        log.error("unknown stages: %s", bad)
        return 2

    names = args.only.split(",") if args.only else DEFAULT_SOURCES
    unknown = [n for n in names if n not in REGISTRY]
    if unknown:
        log.error("unknown sources: %s", unknown)
        return 2

    conn = None
    dsn = settings.database_url()
    if "load" in stages and dsn is None:
        log.error("stage 'load' needs DATABASE_URL; set it or run --stages fetch,derive")
        return 2
    if dsn:
        conn = db.connect(dsn)
        applied = db.migrate(conn)
        if applied:
            log.info("migrations applied", extra={"migrations": applied})

    rec = RunRecorder(conn, stages)
    try:
        if "fetch" in stages:
            for name in names:
                # Construct inside the step so a bad source cannot abort the run
                run_step(rec, name, lambda n=name: REGISTRY[n]().fetch())
        if "derive" in stages:
            run_step(rec, "derive", derive_stage)
        if "load" in stages:
            run_step(rec, "load", lambda: load_stage(conn))
    finally:
        rec.finish(final_status(rec.failed, rec.warnings, rec.steps))
        if conn is not None:
            conn.close()
    # Exit 0 for success and success_with_warnings; 1 when something failed
    return 1 if rec.failed else 0


if __name__ == "__main__":
    sys.exit(main())
