"""Terrain maths: slope, roughness, cost map, environment scaling, Trek tile URLs."""
import json
import math

import numpy as np
import pytest

from pipeline.config_util import ROOT
from pipeline.costmap import BLOCKED, build_cost
from pipeline.derive import fill_nan, roughness, slope_aspect
from pipeline.sources import base
from pipeline.sources.environment import (
    dose_rate_adjusted,
    site_adjustments,
    surface_pressure_pa,
)

SUIT = {"max_walk_slope_deg": 20, "no_go_slope_deg": 30, "max_roughness_m": 0.5}


def test_slope_of_tilted_plane_is_exact():
    # z = 0.1 * x with 1 m cells: slope = atan(0.1)
    z = np.tile(np.arange(20, dtype=float) * 0.1, (20, 1))
    slope, _ = slope_aspect(z, res=1.0)
    assert np.allclose(slope[5:-5, 5:-5], math.degrees(math.atan(0.1)), atol=1e-6)


def test_flat_ground_has_zero_slope_and_roughness():
    z = np.zeros((30, 30))
    slope, _ = slope_aspect(z, res=2.0)
    assert np.allclose(slope, 0)
    assert np.allclose(roughness(z, 3), 0)


def test_roughness_detects_bumps():
    rng = np.random.default_rng(0)
    smooth = np.zeros((40, 40))
    bumpy = rng.normal(0, 0.5, (40, 40))
    assert roughness(bumpy, 3).mean() > roughness(smooth, 3).mean() + 0.1


def test_fill_nan_returns_mask_and_no_nans():
    a = np.array([[1.0, np.nan], [3.0, 4.0]])
    filled, mask = fill_nan(a)
    assert mask.tolist() == [[False, True], [False, False]]
    assert not np.isnan(filled).any()


def test_cost_flat_is_passable_and_unit_cost():
    slope = np.zeros((4, 4))
    rough = np.zeros((4, 4))
    cost, passable = build_cost(slope, rough, SUIT)
    assert passable.all()
    assert np.allclose(cost, 1.0)


def test_cost_blocks_no_go_slope_and_nan():
    slope = np.array([[0.0, 31.0, np.nan]])
    rough = np.zeros((1, 3))
    cost, passable = build_cost(slope, rough, SUIT)
    assert passable.tolist() == [[1, 0, 0]]
    assert cost[0, 1] == BLOCKED


def test_cost_rises_with_slope_below_no_go():
    slope = np.array([[0.0, 10.0, 20.0, 29.0]])
    cost, passable = build_cost(slope, np.zeros((1, 4)), SUIT)
    assert passable.all()
    assert np.all(np.diff(cost[0]) > 0)


def test_cost_blocks_extreme_roughness():
    cost, passable = build_cost(np.zeros((1, 1)), np.array([[SUIT["max_roughness_m"] * 3]]), SUIT)
    assert passable[0, 0] == 0


def test_pressure_drops_with_elevation():
    ref = 750.0
    assert surface_pressure_pa(-4500, ref, -4500) == pytest.approx(ref)
    assert surface_pressure_pa(-3000, ref, -4500) < ref  # higher ground -> thinner air
    assert surface_pressure_pa(-6000, ref, -4500) > ref  # lower ground -> thicker air


def test_dose_rises_when_pressure_drops():
    base_dose = 0.67
    assert dose_rate_adjusted(base_dose, 750, 750, 150) == pytest.approx(base_dose)
    assert dose_rate_adjusted(base_dose, 500, 750, 150) > base_dose


def test_site_adjustments_use_baseline_reference():
    env = json.loads((ROOT / "config" / "environment_baseline.json").read_text())
    adj = site_adjustments(-4500.0, -4.6, env)  # Gale reference point
    assert adj["estimated_pressure_pa"] == pytest.approx(750.0, rel=1e-3)
    assert "placeholder" in adj["model"]


def test_trek_tile_url_uses_double_slash_and_layer_ext(monkeypatch, tmp_path):
    from pipeline.sources.trek import TrekWMTS

    monkeypatch.setattr(base, "RAW_ROOT", tmp_path)
    t = TrekWMTS()
    url = t.tile_url("viking_color", 1, 0, 0)
    assert "/1.0.0//default/default028mm/1/0/0.jpg" in url
    assert url.startswith("https://trek.nasa.gov/tiles/Mars/EQ/Mars_Viking_MDIM21")


@pytest.mark.network
def test_trek_capabilities_reachable(monkeypatch, tmp_path):
    from pipeline.sources.trek import TrekWMTS

    monkeypatch.setattr(base, "RAW_ROOT", tmp_path)
    info = TrekWMTS().layer_info("viking_color")
    assert info["formats"] == ["image/jpeg"]
    assert info["zoom_levels"] > 0
