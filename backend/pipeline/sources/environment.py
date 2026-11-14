"""Source 7: Curiosity RAD + REMS published baselines, adjusted per site.

No API. Constants live in config/environment_baseline.json (each value carries its
source and a `verified` flag). This module adjusts them for the site's elevation and
latitude. The adjustment formulas are PLACEHOLDER models: calibrate before using
numbers in the pitch.
"""
from __future__ import annotations

import json
import math

from pipeline.config_util import ROOT
from pipeline.sources.base import DataSource

BASELINE = ROOT / "config" / "environment_baseline.json"
SITEPACK = ROOT / "data" / "sitepack"
MARS_SCALE_HEIGHT_M = 11_100.0


def surface_pressure_pa(elev_m: float, ref_pressure_pa: float, ref_elev_m: float) -> float:
    """Barometric approximation on Mars (scale height ~11.1 km)."""
    return ref_pressure_pa * math.exp(-(elev_m - ref_elev_m) / MARS_SCALE_HEIGHT_M)


def dose_rate_adjusted(base_mgy_day: float, pressure_pa: float, ref_pressure_pa: float,
                       lam: float) -> float:
    """PLACEHOLDER: lower pressure (less air overhead) -> more dose.

    dose = base * exp((ref - p) / lam). `lam` (Pa) must be calibrated.
    """
    return base_mgy_day * math.exp((ref_pressure_pa - pressure_pa) / lam)


def site_adjustments(elev_m: float, lat_deg: float, baseline: dict) -> dict:
    ref = baseline["reference"]
    p = surface_pressure_pa(elev_m, ref["pressure_pa"], ref["elevation_m"])
    dose_model = baseline["radiation"]["model"]
    dose = dose_rate_adjusted(
        baseline["radiation"]["gcr_surface_absorbed_mgy_day"]["value"],
        p,
        ref["pressure_pa"],
        dose_model["lambda_pa"],
    )
    # Temperature: placeholder linear latitude correction (warmer toward equator)
    t_mean = ref["air_temp_mean_c"] + 0.1 * (abs(ref["latitude_deg"]) - abs(lat_deg))
    return {
        "elevation_m": elev_m,
        "estimated_pressure_pa": round(p, 1),
        "estimated_dose_mgy_day": round(dose, 4),
        "estimated_mean_air_temp_c": round(t_mean, 1),
        "model": "placeholder: pressure/latitude scaling, verify before use",
    }


class Environment(DataSource):
    name = "environment"
    description = "Curiosity RAD/REMS baseline constants + site adjustment"

    def fetch(self) -> dict:
        # Copy the baseline into the sitepack so the backend can read it.
        baseline = json.loads(BASELINE.read_text())
        SITEPACK.mkdir(parents=True, exist_ok=True)
        (SITEPACK / "environment_baseline.json").write_text(json.dumps(baseline, indent=1))
        unverified = unverified_paths(baseline)
        return {"baseline": BASELINE.name, "unverified_fields": unverified}


def unverified_paths(node, prefix: str = "") -> list[str]:
    """Dotted paths of every dict that carries verified == False, at any depth."""
    found: list[str] = []
    if isinstance(node, dict):
        if node.get("verified") is False:
            found.append(prefix or "(root)")
        for key, value in node.items():
            if key != "verified":
                found.extend(unverified_paths(value, f"{prefix}.{key}" if prefix else key))
    return found
