"""Source 6: NASA DONKI space weather (CCMC), with a Mars-specific risk summary.

Endpoint: https://ccmc.gsfc.nasa.gov/DONKI-API/get/{EventType}
(API docs: https://ccmc.gsfc.nasa.gov/DONKI/api/). The CCMC endpoint needs no API key,
so the api.nasa.gov DEMO_KEY rate limit no longer applies.

Event types:
  CME                  coronal mass ejections (observed at the Sun)
  FLR                  solar flares (X-ray, Earth-orbit observed)
  SEP                  solar energetic particle events
  WSAEnlilSimulations  CME propagation model runs; `impactList` names the bodies a CME
                       is predicted to hit, including "Mars", with an arrivalTime.
                       This is the only Mars-specific signal in DONKI.

Outputs: one raw JSON per event type, plus mars_space_weather.json summarising
predicted CME arrivals at Mars and recent flare/SEP activity for the planner.

Credit: CCMC / NASA GSFC DONKI.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

from pipeline.sources.base import DataSource

EVENT_TYPES = ("CME", "FLR", "SEP", "WSAEnlilSimulations")
DEFAULT_BASE = "https://ccmc.gsfc.nasa.gov/DONKI-API/get"


class DONKI(DataSource):
    name = "donki"
    description = "Space weather: CMEs, flares, SEPs and predicted CME arrivals at Mars"

    def __init__(self) -> None:
        super().__init__()
        self.base = self.cfg.get("sources", {}).get("donki_base", DEFAULT_BASE).rstrip("/")
        days = self.cfg.get("donki", {}).get("lookback_days", 30)
        end = datetime.now(timezone.utc).date()  # DONKI dates are UTC
        self.start, self.end = (end - timedelta(days=days)).isoformat(), end.isoformat()

    def fetch_type(self, event: str) -> list:
        url = f"{self.base}/{event}"
        try:
            data = self.get_json(url, params={"startDate": self.start, "endDate": self.end})
        except ValueError:
            # DONKI may answer an empty body when there are no events in the window
            return []
        return data or []

    @staticmethod
    def mars_impacts(sims: list) -> list[dict]:
        """Predicted CME arrivals at Mars from WSA-ENLIL runs (deduplicated by CME)."""
        seen: dict[str, dict] = {}
        for sim in sims:
            for hit in sim.get("impactList") or []:
                if hit.get("location") != "Mars":
                    continue
                cme_ids = [c.get("CMEID") for c in sim.get("cmeInputs") or [] if c.get("CMEID")]
                speeds = [c.get("speed") for c in sim.get("cmeInputs") or [] if c.get("speed")]
                key = ",".join(cme_ids) or sim.get("simulationID")
                seen[key] = {  # later simulations overwrite earlier ones for the same CME
                    "cme_ids": cme_ids,
                    "arrival_time": hit.get("arrivalTime"),
                    "glancing_blow": hit.get("isGlancingBlow"),
                    "minor_impact": hit.get("isMinorImpact"),
                    "max_cme_speed_kms": max(speeds) if speeds else None,
                    "simulation": sim.get("simulationID"),
                    "link": sim.get("link"),
                }
        return sorted(seen.values(), key=lambda x: x["arrival_time"] or "")

    @staticmethod
    def risk_level(impacts: list[dict], flares: list, seps: list) -> str:
        """Simple planner input. Tune thresholds with the team."""
        now = datetime.now(timezone.utc)
        for imp in impacts:
            try:
                t = datetime.strptime(imp["arrival_time"], "%Y-%m-%dT%H:%MZ").replace(tzinfo=timezone.utc)
            except (TypeError, ValueError):
                continue
            if abs((t - now).total_seconds()) <= 2 * 86400 and not imp["minor_impact"]:
                return "NO-GO"      # direct CME hit at Mars within +/-2 days
        if any(imp["arrival_time"] for imp in impacts) or seps:
            return "CAUTION"        # minor/glancing Mars hits or SEP activity in window
        if any((f.get("classType") or "").startswith("X") for f in flares):
            return "CAUTION"        # X-class flare in window
        return "GO"

    def fetch(self) -> dict:
        raw = {}
        for ev in EVENT_TYPES:
            raw[ev] = self.fetch_type(ev)
            self.save_json(f"{ev.lower()}_{self.start}_{self.end}.json", raw[ev])

        impacts = self.mars_impacts(raw["WSAEnlilSimulations"])
        summary = {
            "window": [self.start, self.end],
            "mars_cme_arrivals": impacts,
            "x_class_flares": [f.get("flrID") for f in raw["FLR"] if (f.get("classType") or "").startswith("X")],
            "sep_events": [s.get("sepID") for s in raw["SEP"]],
            "risk": self.risk_level(impacts, raw["FLR"], raw["SEP"]),
            "source": "CCMC/NASA GSFC DONKI",
        }
        self.save_json("mars_space_weather.json", summary)
        return {
            "window": summary["window"],
            "counts": {ev: len(v) for ev, v in raw.items()},
            "mars_arrivals": len(impacts),
            "risk": summary["risk"],
        }