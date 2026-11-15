"""Checks a model-written narrative against the facts and the rule assessment. Anything that fails is rejected:
numbers that are not in the data, a verdict other than the rules' verdict, numeric success probabilities,
links, missing or unknown risk factors, and over-long text."""
import json
import math
import re

from pydantic import BaseModel, ConfigDict

from .facts import TripFacts
from .rules import Assessment


class FactorText(BaseModel):
    model_config = ConfigDict(extra="forbid")
    factor_id: str
    explanation: str


class Narrative(BaseModel):
    """What the model writes. Verdict, score and bands are NOT here: they come from the rules."""

    model_config = ConfigDict(extra="forbid")
    headline: str
    summary: str
    factors: list[FactorText]
    requirements: list[str]
    unknowns: list[str]
    next_steps: list[str]


MAX_CHARS = {"headline": 180, "summary": 900, "item": 320}
MAX_ITEMS = 6
SMALL_INTS = set(range(0, 11))  # counts in prose ("two EVAs", "3 legs")

NUM_RE = re.compile(r"(?<![\w.])-?\d{1,3}(?:,\d{3})+(?:\.\d+)?|(?<![\w.])-?\d+(?:\.\d+)?")
VERDICT_RE = re.compile(r"\bNO[- ]GO\b|\bCAUTION\b|\bGO\b")
_PROB_WORDS = r"(?:probabilit\w*|odds|chances?|likel(?:y|ihood) (?:of|to) succe\w*|success rate|certain(?:ty)?)"
PROBABILITY_RE = re.compile(rf"{_PROB_WORDS}[^.\n]{{0,60}}?\d|\d+(?:\.\d+)?\s*(?:%|percent|in\s+\d+)[^.\n]{{0,25}}?{_PROB_WORDS}|\b\d+\s*/\s*\d+\s+odds", re.I)
URL_RE = re.compile(r"https?://|www\.", re.I)


def _numbers_in(value) -> list[float]:
    out: list[float] = []
    if isinstance(value, bool):
        return out
    if isinstance(value, (int, float)):
        if math.isfinite(value):
            out.append(float(value))
    elif isinstance(value, str):
        out += [float(m.replace(",", "")) for m in NUM_RE.findall(value)]
    elif isinstance(value, dict):
        for v in value.values():
            out += _numbers_in(v)
    elif isinstance(value, (list, tuple)):
        for v in value:
            out += _numbers_in(v)
    return out


def allowed_values(facts: TripFacts, a: Assessment) -> list[float]:
    """Every number the narrative may use, in the units it may use them in. Free-text written by the user
    (name, notes, waypoint names) is excluded on purpose: numbers typed there are not measurements."""
    d = facts.model_dump(exclude={"name", "notes"})
    for leg in d["route"]["legs"]:
        leg.pop("from_name"), leg.pop("to_name")
    base = _numbers_in(d) + _numbers_in(a.to_dict())
    r = facts.route
    derived = [
        r.over_soft_share * 100,
        a.dose_share_of_limit * 100,
        r.moving_dose_usv / 1000,
        r.moving_hours * 60,
        r.distance_km * 1000,
        r.surface_km * 1000,
        facts.data.finest_elevation_cell_m / 1000,
        facts.data.core_width_km * 1000,
        r.climb_m / 1000,
        r.descent_m / 1000,
        r.climb_m - r.descent_m,
        abs(r.climb_m - r.descent_m),
        r.moving_hours / max(facts.mode.eva_max_hours, 1e-9),
        math.ceil(r.moving_hours / max(facts.mode.eva_max_hours, 1e-9)),
        math.ceil(r.sols),
    ]
    for leg in r.legs:
        derived += [leg.km * 1000, leg.hours * 60]
    return base + derived


def _matches(n: float, v: float) -> bool:
    """n is a fair rounding of v: to the decimals written, or to 1-3 significant figures."""
    text = f"{n}"
    decimals = len(text.split(".")[1]) if "." in text and not text.endswith(".0") else 0
    if abs(n - v) <= 0.5 * 10 ** -decimals + 1e-9:
        return True
    if v == 0:
        return n == 0
    for sig in (1, 2, 3):
        digits = sig - int(math.floor(math.log10(abs(v)))) - 1
        if abs(round(v, digits) - n) < 1e-9:
            return True
    return False


def texts(n: Narrative) -> list[tuple[str, str]]:
    out = [("headline", n.headline), ("summary", n.summary)]
    out += [(f"factor:{x.factor_id}", x.explanation) for x in n.factors]
    for key in ("requirements", "unknowns", "next_steps"):
        out += [(key, t) for t in getattr(n, key)]
    return out


def check(n: Narrative, facts: TripFacts, a: Assessment) -> list[str]:
    problems: list[str] = []
    allowed = allowed_values(facts, a)
    ids = {f.id for f in a.factors}

    if not n.headline.strip() or not n.summary.strip():
        problems.append("Headline and summary must not be empty.")
    seen = [x.factor_id for x in n.factors]
    for fid in seen:
        if fid not in ids:
            problems.append(f"Unknown factor_id '{fid}'. Use only: {sorted(ids)}.")
    for fid in ids - set(seen):
        problems.append(f"Factor '{fid}' is not explained.")
    for key in ("requirements", "unknowns", "next_steps"):
        if len(getattr(n, key)) > MAX_ITEMS:
            problems.append(f"{key} has more than {MAX_ITEMS} items.")

    for where, t in texts(n):
        limit = MAX_CHARS.get(where, MAX_CHARS["item"])
        if len(t) > limit:
            problems.append(f"{where} is longer than {limit} characters.")
        if URL_RE.search(t):
            problems.append(f"{where} contains a link; links are not allowed.")
        if PROBABILITY_RE.search(t):
            problems.append(f"{where} states a numeric probability or chance of success; only the rule bands may be used.")
        for token in VERDICT_RE.findall(t.upper() if where != "summary" else t):
            norm = "NO-GO" if token.replace(" ", "-") == "NO-GO" else token
            if norm != a.verdict:
                problems.append(f"{where} says {norm}, but the rule verdict is {a.verdict}.")
        for raw in NUM_RE.findall(t):
            n_val = float(raw.replace(",", ""))
            if n_val in SMALL_INTS:
                continue
            if not any(_matches(n_val, v) for v in allowed):
                problems.append(f"{where} uses the number {raw}, which is not in the data.")
    return sorted(set(problems))


def facts_for_prompt(facts: TripFacts, a: Assessment) -> str:
    return json.dumps({"trip": facts.model_dump(exclude={"notes"}), "assessment": a.to_dict()}, ensure_ascii=False, indent=1)
