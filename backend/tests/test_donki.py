"""DONKI: Mars impact extraction, risk rules, and empty-response handling."""
from datetime import datetime, timedelta, timezone

import pytest

from pipeline.sources import base
from pipeline.sources.donki import DONKI
from tests.conftest import load_fixture


@pytest.fixture
def donki(tmp_path, monkeypatch):
    monkeypatch.setattr(base, "RAW_ROOT", tmp_path / "raw")
    return DONKI()


def _now_arrival(minutes=0):
    t = datetime.now(timezone.utc) + timedelta(minutes=minutes)
    return t.strftime("%Y-%m-%dT%H:%MZ")


def test_default_endpoint_is_ccmc_without_api_key(donki):
    assert donki.base.startswith("https://ccmc.gsfc.nasa.gov/DONKI-API/get")
    assert not hasattr(donki, "api_key")


def test_mars_impacts_extracts_only_mars_hits_from_fixture(donki):
    sims = load_fixture("donki_wsa_sample.json")
    impacts = donki.mars_impacts(sims)
    # Fixture has 2 simulations with a Mars hit and 1 without
    assert len(impacts) == 2
    assert all(i["arrival_time"] for i in impacts)
    assert impacts == sorted(impacts, key=lambda x: x["arrival_time"])


def test_mars_impacts_dedupes_by_cme(donki):
    hit = {"location": "Mars", "arrivalTime": "2026-11-01T01:00Z", "isMinorImpact": True}
    sims = [
        {"simulationID": "A", "impactList": [hit], "cmeInputs": [{"CMEID": "c1", "speed": 500}]},
        {"simulationID": "B", "impactList": [hit], "cmeInputs": [{"CMEID": "c1", "speed": 600}]},
    ]
    impacts = donki.mars_impacts(sims)
    assert len(impacts) == 1
    assert impacts[0]["simulation"] == "B"  # later run overwrites
    assert impacts[0]["max_cme_speed_kms"] == 600


def test_mars_impacts_ignores_other_bodies(donki):
    sims = [{"simulationID": "A", "impactList": [{"location": "Earth", "arrivalTime": "x"}]}]
    assert donki.mars_impacts(sims) == []


def test_risk_go_when_nothing_happens(donki):
    assert donki.risk_level([], [], []) == "GO"


def test_risk_no_go_for_direct_hit_near_now(donki):
    imp = [{"arrival_time": _now_arrival(0), "minor_impact": False}]
    assert donki.risk_level(imp, [], []) == "NO-GO"


def test_risk_caution_for_minor_hit(donki):
    imp = [{"arrival_time": _now_arrival(0), "minor_impact": True}]
    assert donki.risk_level(imp, [], []) == "CAUTION"


def test_risk_caution_for_sep_or_x_flare(donki):
    assert donki.risk_level([], [], [{"sepID": "s"}]) == "CAUTION"
    assert donki.risk_level([], [{"classType": "X1.2"}], []) == "CAUTION"
    assert donki.risk_level([], [{"classType": "M1.3"}], []) == "GO"


def test_risk_ignores_unparseable_arrival(donki):
    imp = [{"arrival_time": "not-a-time", "minor_impact": False}]
    assert donki.risk_level(imp, [], []) == "CAUTION"


def test_fetch_type_treats_empty_body_as_no_events(donki, monkeypatch):
    def empty(*a, **k):
        raise ValueError("no JSON")

    monkeypatch.setattr(donki, "get_json", empty)
    assert donki.fetch_type("SEP") == []


def test_fixture_flares_parse_with_expected_fields():
    flr = load_fixture("donki_flr_sample.json")
    assert all("classType" in f and "flrID" in f for f in flr)
