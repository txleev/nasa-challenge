import copy

import pytest

from pipeline.analysis.facts import TripFacts
from pipeline.analysis.guardrails import FactorText, Narrative, check
from pipeline.analysis.narrate import template
from pipeline.analysis.rules import assess

BASE = {
    "name": "Delta walk", "kind": "planned", "notes": "", "lat": 18.4, "lon": 77.4, "waypoint_count": 3,
    "mode": {"id": "foot", "label": "Astronaut on foot", "pace_kmh": 2, "hours_per_sol": 6, "max_walk_slope_deg": 20, "no_go_slope_deg": 30, "eva_max_hours": 6},
    "route": {
        "distance_km": 4.2, "surface_km": 4.3, "climb_m": 120, "descent_m": 80, "max_slope_deg": 12.4, "over_soft_share": 0.0,
        "moving_hours": 2.5, "sols": 0.42, "moving_dose_usv": 60,
        "legs": [{"from_name": "Start", "to_name": "Stop 1", "km": 2.1, "hours": 1.2, "max_slope_deg": 12.4, "blocked": False},
                 {"from_name": "Stop 1", "to_name": "Stop 2", "km": 2.1, "hours": 1.3, "max_slope_deg": 9, "blocked": False}],
    },
    "data": {"finest_elevation_cell_m": 3, "elevation_sources": ["HiRISE DTM"], "imagery_sources": ["HiRISE"], "core_width_km": 6},
}


def facts(**over) -> TripFacts:
    d = copy.deepcopy(BASE)
    for path, v in over.items():
        cur = d
        *head, last = path.split("__")
        for k in head:
            cur = cur[k]
        cur[last] = v
    return TripFacts.model_validate(d)


def good_narrative(f: TripFacts) -> Narrative:
    a = assess(f)
    return Narrative(
        headline=f"{a.verdict}: a short walk on easy ground.",
        summary="About 4.3 km over the ground in 2.5 h, inside one EVA. No success probability can be given.",
        factors=[FactorText(factor_id=x.id, explanation=f"{x.likelihood} risk.") for x in a.factors],
        requirements=["Two suited crew."], unknowns=["Rocks smaller than 3 m."], next_steps=["Check the slope map."],
    )


# ---------------------------------------------------------------- rules

def test_easy_walk_is_go():
    a = assess(facts())
    assert a.verdict == "GO" and a.score == 100 and a.confidence == "High"


def test_blocked_leg_is_no_go_and_capped():
    f = facts()
    f.route.legs[0].blocked = True
    a = assess(f)
    assert a.verdict == "NO-GO" and a.score <= 20


def test_leg_longer_than_eva_is_high_duration():
    a = assess(facts(route__moving_hours=14, route__legs=[{**BASE["route"]["legs"][0], "hours": 8}]))
    d = next(x for x in a.factors if x.id == "duration")
    assert d.likelihood == "High" and a.verdict == "CAUTION"


def test_coarse_data_lowers_confidence():
    a = assess(facts(data__finest_elevation_cell_m=160))
    assert a.confidence == "Low" and next(x for x in a.factors if x.id == "data").likelihood == "High"


def test_radiation_bands_use_career_limit():
    a = assess(facts(mode__id="rover", route__sols=50))  # 50 * 0.64 = 32 mSv = 5.3 % of 600
    assert next(x for x in a.factors if x.id == "radiation").likelihood == "High"


def test_robot_has_no_crew_dose_risk():
    a = assess(facts(mode__id="robot", route__sols=2000))
    assert next(x for x in a.factors if x.id == "radiation").likelihood == "Low"


SCHED = {"start_ls": 40, "elapsed_sols": 0.2, "nights_out": 0, "stay_hours": 1, "wait_hours": 0, "daylight_hours": 12.1, "dust_season": False}


def test_schedule_in_daylight_outside_dust_season_stays_go():
    a = assess(facts(schedule=dict(SCHED)))
    assert a.verdict == "GO" and a.score == 100 and {x.id for x in a.factors} >= {"daylight", "season"}


def test_night_out_on_foot_is_high():
    a = assess(facts(schedule={**SCHED, "nights_out": 1}))
    assert next(x for x in a.factors if x.id == "daylight").likelihood == "High" and a.verdict == "CAUTION"


def test_dust_season_is_medium():
    a = assess(facts(schedule={**SCHED, "start_ls": 250, "dust_season": True}))
    assert next(x for x in a.factors if x.id == "season").likelihood == "Medium" and a.score == 85


def test_rejects_bad_payload():
    with pytest.raises(Exception):
        facts(route__over_soft_share=3)
    with pytest.raises(Exception):
        TripFacts.model_validate({**BASE, "extra": 1})


# ---------------------------------------------------------------- guardrails

def test_good_narrative_passes():
    f = facts()
    assert check(good_narrative(f), f, assess(f)) == []


def test_invented_number_rejected():
    f = facts()
    n = good_narrative(f)
    n.summary = "The walk is 7.9 km long."
    assert any("7.9" in p for p in check(n, f, assess(f)))


def test_probability_rejected():
    f = facts()
    n = good_narrative(f)
    n.summary = "The chance of success is about 95%."
    assert any("probability" in p for p in check(n, f, assess(f)))


def test_probability_rejected_even_with_allowed_number():
    f = facts()  # score is 100, so "100" is an allowed number
    n = good_narrative(f)
    n.summary = "There is a 100% chance this goes well."
    assert any("probability" in p for p in check(n, f, assess(f)))


def test_contradicting_verdict_rejected():
    f = facts()
    n = good_narrative(f)
    n.headline = "NO-GO: too risky."
    assert any("rule verdict is GO" in p for p in check(n, f, assess(f)))


def test_missing_and_unknown_factors_rejected():
    f = facts()
    n = good_narrative(f)
    n.factors = n.factors[1:] + [FactorText(factor_id="weather", explanation="x")]
    probs = check(n, f, assess(f))
    assert any("not explained" in p for p in probs) and any("Unknown factor_id" in p for p in probs)


def test_numbers_from_user_notes_are_not_trusted():
    f = facts(notes="we expect 99 km")
    n = good_narrative(f)
    n.summary = "The trip is 99 km."
    assert any("99" in p for p in check(n, f, assess(f)))


def test_links_rejected():
    f = facts()
    n = good_narrative(f)
    n.next_steps = ["See https://example.com"]
    assert any("link" in p for p in check(n, f, assess(f)))


def test_rounding_allowed():
    f = facts(route__surface_km=43.512)
    n = good_narrative(f)
    n.summary = "About 44 km, or 43.5 km precisely."
    assert not any("number" in p for p in check(n, f, assess(f)))


def test_template_always_passes():
    for f in (facts(), facts(data__finest_elevation_cell_m=160), facts(mode__id="rover", route__sols=50)):
        a = assess(f)
        assert check(template(f, a), f, a) == []
