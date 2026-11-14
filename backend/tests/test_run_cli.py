"""CLI behaviour of pipeline.run (no network, no database writes)."""
import pytest

from pipeline import run


def test_list_returns_zero(capsys):
    assert run.main(["--list"]) == 0
    out = capsys.readouterr().out
    assert "donki" in out and "usgs" in out and "(opt-in)" in out


def test_unknown_source_is_usage_error():
    assert run.main(["--only", "nope", "--stages", "fetch"]) == 2


def test_unknown_stage_is_usage_error():
    assert run.main(["--stages", "bogus"]) == 2


def test_load_without_database_is_usage_error(monkeypatch):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    assert run.main(["--stages", "load"]) == 2


def test_run_step_records_failure_and_continues(capsys):
    calls = []

    class Rec:
        failed = 0
        warnings = 0
        steps = 0

        def event(self, *a, **k):
            calls.append(a)

    rec = Rec()

    def boom():
        raise RuntimeError("kaput")

    assert run.run_step(rec, "bad", boom) is False
    assert rec.failed == 1
    assert calls and calls[0][1] == "ERROR"


def test_run_step_treats_not_implemented_as_skip():
    class Rec:
        failed = 0
        warnings = 0
        steps = 0

        def event(self, *a, **k):
            self.last = a

    rec = Rec()
    assert run.run_step(rec, "geo", lambda: (_ for _ in ()).throw(NotImplementedError("later"))) is True
    assert rec.failed == 0 and rec.warnings == 1 and rec.last[1] == "WARNING"

