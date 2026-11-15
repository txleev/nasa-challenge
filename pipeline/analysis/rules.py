"""Deterministic, unit-tested risk rules. These — not the language model — decide the score, the verdict and
every likelihood band. Thresholds are planning assumptions set by the team and are listed in THRESHOLDS so the
UI can show them; references are cited where a number comes from published data."""
from dataclasses import asdict, dataclass, field
from typing import Literal

from .facts import TripFacts

Band = Literal["Low", "Medium", "High"]
Verdict = Literal["GO", "CAUTION", "NO-GO"]

# Published reference values (cite as given; marked unverified until someone checks the source by hand).
GCR_MSV_PER_SOL = 0.64  # Curiosity RAD, Gale crater surface dose equivalent, Hassler et al. 2014, Science 343
CAREER_LIMIT_MSV = 600.0  # NASA-STD-3001 Vol. 1 Rev. B (2022), astronaut career effective dose limit
REFERENCES = {
    "gcr": "Curiosity RAD surface dose, 0.64 mSv per day (Hassler et al. 2014, Science 343). Unverified.",
    "dust": "Dust storm season Ls 180–360° (Kass et al. 2016, GRL 43; Zurek & Martin 1993, JGR 98). Unverified.",
    "career": "NASA astronaut career limit, 600 mSv effective dose (NASA-STD-3001 Vol. 1 Rev. B, 2022). Unverified.",
}

# Team planning thresholds (assumptions, not physics). Change here; tests pin the behaviour.
THRESHOLDS = {
    "steep_share_medium": 0.05,  # share of the route over the comfortable slope limit
    "steep_share_high": 0.25,
    "dose_share_medium": 0.01,  # surface-stay dose as a share of the career limit
    "dose_share_high": 0.05,
    "crew_sols_medium": 3,  # crewed trips: sols away from base
    "crew_sols_high": 10,
    "robot_sols_medium": 365,
    "cell_m_high_conf": 5,  # finest elevation grid spacing
    "cell_m_medium_conf": 60,
}
PENALTY = {"Low": 0, "Medium": 15, "High": 35}


@dataclass
class Evidence:
    label: str
    value: float
    unit: str
    source: str


@dataclass
class Factor:
    id: str
    title: str
    likelihood: Band
    rule: str  # the rule that fired, in plain words
    evidence: list[Evidence] = field(default_factory=list)

    @property
    def penalty(self) -> int:
        return PENALTY[self.likelihood]


@dataclass
class Assessment:
    score: int
    verdict: Verdict
    confidence: Band
    factors: list[Factor]
    top_factor_ids: list[str]
    surface_dose_msv: float
    dose_share_of_limit: float
    thresholds: dict = field(default_factory=lambda: dict(THRESHOLDS))
    references: dict = field(default_factory=lambda: dict(REFERENCES))

    def to_dict(self) -> dict:
        return asdict(self)


def _band(value: float, medium: float, high: float) -> Band:
    return "High" if value > high else "Medium" if value > medium else "Low"


def data_confidence(cell_m: float) -> Band:
    if cell_m <= THRESHOLDS["cell_m_high_conf"]:
        return "High"
    return "Medium" if cell_m <= THRESHOLDS["cell_m_medium_conf"] else "Low"


def terrain_factor(f: TripFacts) -> Factor:
    r, m = f.route, f.mode
    blocked = sum(1 for leg in r.legs if leg.blocked)
    ev = [
        Evidence("Steepest slope on the route", round(r.max_slope_deg, 1), "°", "elevation model"),
        Evidence(f"Share of the route over {m.max_walk_slope_deg:g}°", round(r.over_soft_share * 100, 1), "%", "elevation model"),
        Evidence("Legs with no way through", blocked, "legs", "route search on the elevation model"),
    ]
    if blocked:
        return Factor("terrain", "Steep ground", "High", f"{blocked} leg(s) have no path under the {m.no_go_slope_deg:g}° no-go slope.", ev)
    if r.max_slope_deg > m.no_go_slope_deg:
        return Factor("terrain", "Steep ground", "High", f"The path crosses slopes over the {m.no_go_slope_deg:g}° no-go limit.", ev)
    band = _band(r.over_soft_share, THRESHOLDS["steep_share_medium"], THRESHOLDS["steep_share_high"])
    return Factor("terrain", "Steep ground", band, f"Share of the route over {m.max_walk_slope_deg:g}° (High above {THRESHOLDS['steep_share_high']:.0%}, Medium above {THRESHOLDS['steep_share_medium']:.0%}).", ev)


def duration_factor(f: TripFacts) -> Factor:
    r, m = f.route, f.mode
    longest = max((leg.hours for leg in r.legs), default=r.moving_hours)
    ev = [
        Evidence("Time on the move", round(r.moving_hours, 1), "h", "pace model on the elevation model"),
        Evidence("Sols on the move", round(r.sols, 1), "sols", f"{m.hours_per_sol:g} h of travel per sol"),
        Evidence("Longest single leg", round(longest, 1), "h", "pace model"),
    ]
    if m.id == "foot":
        ev.append(Evidence("EVA limit", m.eva_max_hours, "h", "planning assumption"))
        if longest > m.eva_max_hours:
            return Factor("duration", "Time outside", "High", f"One leg takes longer than a {m.eva_max_hours:g} h EVA, so it cannot be walked in one excursion.", ev)
        if r.moving_hours > m.eva_max_hours:
            return Factor("duration", "Time outside", "Medium", f"The trip needs more than one {m.eva_max_hours:g} h EVA.", ev)
        return Factor("duration", "Time outside", "Low", f"The trip fits in one {m.eva_max_hours:g} h EVA.", ev)
    if m.id == "rover":
        band = _band(r.sols, THRESHOLDS["crew_sols_medium"], THRESHOLDS["crew_sols_high"])
        return Factor("duration", "Time away from base", band, f"Crewed sols away from base (High above {THRESHOLDS['crew_sols_high']}, Medium above {THRESHOLDS['crew_sols_medium']}).", ev)
    band: Band = "Medium" if r.sols > THRESHOLDS["robot_sols_medium"] else "Low"
    return Factor("duration", "Mission length", band, f"Robotic driving sols (Medium above {THRESHOLDS['robot_sols_medium']}).", ev)


def radiation_factor(f: TripFacts) -> tuple[Factor, float, float]:
    # Whole surface stay at the RAD baseline (terrain shielding ignored, so this is the conservative figure).
    dose = max(f.route.sols, 0) * GCR_MSV_PER_SOL
    share = dose / CAREER_LIMIT_MSV
    ev = [
        Evidence("Cosmic ray dose while moving", round(f.route.moving_dose_usv / 1000, 2), "mSv", "RAD baseline × sky exposure along the route"),
        Evidence("Dose over the sols of the trip", round(dose, 2), "mSv", REFERENCES["gcr"]),
        Evidence("Share of the career limit", round(share * 100, 2), "%", REFERENCES["career"]),
    ]
    if f.mode.id == "robot":
        return Factor("radiation", "Radiation (crew)", "Low", "No crew on a robotic trip.", ev), dose, share
    band = _band(share, THRESHOLDS["dose_share_medium"], THRESHOLDS["dose_share_high"])
    rule = f"Surface dose as a share of the career limit (High above {THRESHOLDS['dose_share_high']:.0%}, Medium above {THRESHOLDS['dose_share_medium']:.0%}); solar storms not included."
    return Factor("radiation", "Radiation (crew)", band, rule, ev), dose, share


def data_factor(f: TripFacts) -> Factor:
    conf = data_confidence(f.data.finest_elevation_cell_m)
    band: Band = {"High": "Low", "Medium": "Medium", "Low": "High"}[conf]
    ev = [Evidence("Finest elevation grid spacing", round(f.data.finest_elevation_cell_m, 1), "m", ", ".join(f.data.elevation_sources[:2]) or "elevation model")]
    return Factor("data", "Unseen hazards", band, f"Rocks and slopes smaller than about {f.data.finest_elevation_cell_m:.0f} m are not in the data (confidence {conf}).", ev)


def daylight_factor(f: TripFacts) -> Factor | None:
    s = f.schedule
    if s is None:
        return None
    ev = [
        Evidence("Nights out before the last stop", s.nights_out, "nights", "daylight-only schedule (Mars24 sun position)"),
        Evidence("Start to last stop", round(s.elapsed_sols, 1), "sols", "daylight-only schedule"),
        Evidence("Daylight on the start sol", round(s.daylight_hours, 1), "h", "Mars24 sun position"),
        Evidence("Waiting for daylight", round(s.wait_hours, 1), "h", "daylight-only schedule"),
    ]
    title = "Darkness and nights out"
    if f.mode.id == "robot":
        return Factor("daylight", title, "Low", "Robots park and sleep at night; travel is daytime only.", ev)
    if s.nights_out == 0:
        return Factor("daylight", title, "Low", "The trip reaches its last stop before dark.", ev)
    if f.mode.id == "foot":
        return Factor("daylight", title, "High", f"Crew on foot would spend {s.nights_out} night(s) out: a suit is not a shelter for the night.", ev)
    return Factor("daylight", title, "Medium", f"{s.nights_out} night(s) in the rover: heating and power must last the night.", ev)


def season_factor(f: TripFacts) -> Factor | None:
    s = f.schedule
    if s is None:
        return None
    ev = [Evidence("Season at the start (solar longitude Ls)", round(s.start_ls, 0), "°", REFERENCES["dust"])]
    if s.dust_season:
        return Factor("season", "Dust storm season", "Medium", "The trip starts in dust storm season (Ls 180–360°): storms can cut sunlight and visibility for weeks.", ev)
    return Factor("season", "Dust storm season", "Low", "The trip starts outside dust storm season (Ls 180–360°).", ev)


def assess(f: TripFacts) -> Assessment:
    terrain = terrain_factor(f)
    rad, dose, share = radiation_factor(f)
    factors = [terrain, duration_factor(f), rad, data_factor(f)]
    factors += [x for x in (daylight_factor(f), season_factor(f)) if x is not None]
    score = max(0, 100 - sum(x.penalty for x in factors))
    blocked = any(leg.blocked for leg in f.route.legs)
    if blocked:
        score = min(score, 20)
    if terrain.likelihood == "High":
        verdict: Verdict = "NO-GO"
    elif any(x.likelihood == "High" for x in factors) or score < 70:
        verdict = "CAUTION"
    else:
        verdict = "GO"
    top = [x.id for x in sorted(factors, key=lambda x: -x.penalty)[:3]]
    return Assessment(score, verdict, data_confidence(f.data.finest_elevation_cell_m), factors, top, round(dose, 2), round(share, 4))
