"""Run status rules, warning handling, URL-keyed caching, and unverified-value detection."""
import json

import pytest

from pipeline import fetch_m2020, run
from pipeline.sources import curiosity_path
from pipeline.sources.base import SourceWarning
from pipeline.sources.environment import unverified_paths


@pytest.mark.parametrize(
    "failed, warnings, steps, expected",
    [
        (0, 0, 3, "success"),
        (0, 1, 3, "success_with_warnings"),
        (1, 0, 3, "partial"),
        (1, 2, 3, "partial"),
        (3, 0, 3, "failed"),
        (0, 0, 0, "failed"),  # nothing ran
    ],
)
def test_final_status_rules(failed, warnings, steps, expected):
    assert run.final_status(failed, warnings, steps) == expected


class _Rec:
    def __init__(self):
        self.failed = 0
        self.warnings = 0
        self.steps = 0
        self.events = []

    def event(self, step, level, message, details=None):
        self.events.append((step, level, message))


def test_source_warning_is_warning_not_failure():
    rec = _Rec()

    def missing():
        raise SourceWarning("input missing")

    assert run.run_step(rec, "curiosity_path", missing) is True
    assert rec.warnings == 1 and rec.failed == 0 and rec.steps == 1
    assert rec.events == [("curiosity_path", "WARNING", "input missing")]


def test_real_error_is_failure_and_run_continues():
    rec = _Rec()

    def broken():
        raise RuntimeError("network down")

    assert run.run_step(rec, "donki", broken) is False
    assert run.run_step(rec, "trek", lambda: {"layers": 3}) is True
    assert rec.failed == 1 and rec.steps == 2


def test_curiosity_path_raises_warning_when_missing(monkeypatch, tmp_path):
    monkeypatch.setattr(curiosity_path, "MANUAL", tmp_path / "missing.geojson")
    src = curiosity_path.CuriosityPath.__new__(curiosity_path.CuriosityPath)
    with pytest.raises(SourceWarning, match="missing"):
        src.fetch()


def test_unverified_paths_finds_nested_flags():
    baseline = {
        "reference": {"verified": False},
        "radiation": {"gcr": {"value": 0.67, "verified": False}, "model": {"verified": False}},
        "ok": {"verified": True},
    }
    found = unverified_paths(baseline)
    assert "reference" in found
    assert "radiation.gcr" in found
    assert "radiation.model" in found
    assert "ok" not in found


def test_environment_baseline_radiation_is_reported_unverified():
    from pipeline.config_util import ROOT

    data = json.loads((ROOT / "config" / "environment_baseline.json").read_text())
    assert "radiation.gcr_surface_absorbed_mgy_day" in unverified_paths(data)


class _Resp:
    def __init__(self, payload):
        self._payload = payload
        self.status_code = 200

    def raise_for_status(self):
        pass

    def json(self):
        return self._payload


def test_cached_waypoints_refetch_when_url_changes(monkeypatch, tmp_path):
    """A cache from the old _current URL must not be reused for the full list."""
    old_url = "https://example/M20_waypoints_current.json"
    new_url = "https://example/M20_waypoints.json"
    dest = tmp_path / "waypoints.json"
    dest.write_text(json.dumps({"features": [1]}))  # stale, one feature
    dest.with_name(dest.name + ".url").write_text(old_url)

    calls = []

    def fake_get(url, headers=None, timeout=None):
        calls.append(url)
        return _Resp({"features": [1, 2, 3]})

    monkeypatch.setattr(fetch_m2020.requests, "get", fake_get)
    data = fetch_m2020.cached_get_json(new_url, dest)
    assert calls == [new_url]
    assert len(data["features"]) == 3
    assert dest.with_name(dest.name + ".url").read_text() == new_url


def test_cached_file_without_sidecar_is_not_trusted(monkeypatch, tmp_path):
    dest = tmp_path / "traverse.json"
    dest.write_text(json.dumps({"features": []}))  # written by an older version, no sidecar
    calls = []
    monkeypatch.setattr(fetch_m2020.requests, "get",
                        lambda url, **k: (calls.append(url), _Resp({"features": [9]}))[1])
    fetch_m2020.cached_get_json("https://example/t.json", dest)
    assert calls == ["https://example/t.json"]


def test_cached_file_with_matching_url_is_reused(monkeypatch, tmp_path):
    url = "https://example/t.json"
    dest = tmp_path / "t.json"
    dest.write_text(json.dumps({"features": [7]}))
    dest.with_name(dest.name + ".url").write_text(url)

    def boom(*a, **k):
        raise AssertionError("network should not be used")

    monkeypatch.setattr(fetch_m2020.requests, "get", boom)
    assert fetch_m2020.cached_get_json(url, dest) == {"features": [7]}
