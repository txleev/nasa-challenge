"""Surface weather stations: Curiosity REMS, Perseverance MEDA, InSight TWINS/PS as map markers with daily series.

Sources
  Curiosity REMS: daily min/max air temperature + pressure published by the REMS team (CAB/INTA) via NASA,
    https://mars.nasa.gov/rss/api/?feed=weather&category=msl&feedtype=json  (every sol, deg C, Pa)
  Perseverance MEDA: PDS Atmospheres, mars2020_meda/data_calibrated_env/sol_A_B/sol_N/  CAL_ATS (air temp, K),
    CAL_PS (pressure, Pa); every STATION_STEP-th sol.
  InSight APSS: PDS Atmospheres, InSight/twins_bundle/data_derived (air temp K, wind m/s) and
    ps_bundle/data_calibrated (pressure Pa); every STATION_STEP-th sol.
Per-sol CSVs are 5-15 MB each, so they are streamed and only the daily summary is cached (/work/raw/atmo/stations).
Station position = landing point from pipeline_web/public/data/missions/landers.geojson (rovers drive a few km from it).
Outputs pipeline_web/public/data/atmo/stations/points.geojson + series.json {id: {sol, tmin, tmax, p, wind?}} (deg C, Pa, m/s).
"""
import csv
import io
import json
import os
import re
import sys
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from atmo_common import UA, WEB, fetch_cached, hrefs, upsert_layers, write_json  # noqa: E402

RAW = Path("/work/raw/atmo/stations")
OUT = WEB / "atmo" / "stations"
STEP = int(os.environ.get("STATION_STEP", "60"))
PDS4 = "https://atmos.nmsu.edu/PDS/data/PDS4/"
MSL_FEED = "https://mars.nasa.gov/rss/api/?feed=weather&category=msl&feedtype=json"
K0 = 273.15
PLAUSIBLE = {"tmin": (-140, 40), "tmax": (-140, 40), "p": (300, 1500), "wind": (0, 60)}  # deg C, Pa, m/s


def log(m):
    print(f"[stations] {m}", file=sys.stderr, flush=True)


def num(s):
    try:
        return float(s)
    except (TypeError, ValueError):
        return None


def stream_rows(url, tries=3):
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
                yield from csv.DictReader(io.TextIOWrapper(r, encoding="utf-8", errors="replace"))
            return
        except OSError as e:
            if i == tries - 1:
                raise
            log(f"  retry {url}: {e}")


def cached_summary(name, fn):
    path = RAW / f"{name}.json"
    if path.exists():
        return json.loads(path.read_text())
    try:
        res = fn()
    except OSError as e:  # network failure: skip this sol now, not cached, retried on the next run
        log(f"  skip {name}: {e}")
        return None
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(res))
    return res


def sol_dirs(base):
    """{(a, b): 'sol_AAAA_BBBB/'} for a PDS4 collection split into sol ranges."""
    out = {}
    for h in hrefs(base):
        m = re.fullmatch(r"sol_(\d{4})_(\d{4})/", h)
        if m:
            out[(int(m[1]), int(m[2]))] = h
    return out


def in_range(dirs, sol):
    return next((d for (a, b), d in dirs.items() if a <= sol <= b), None)


def latest(files, pattern):
    hits = sorted(f for f in files if re.search(pattern, f))
    return hits[-1] if hits else None


MIN_HOURS = 20   # a sol counts only if it has data in >= 20 of its 24 local hours (landers often record part of a day)
MAX_TRIES = 6    # partial sol -> try the next sols


def hour(r):
    """Local mean solar hour from LMST like '00120M14:36:11.7'."""
    m = r.get("LMST") or ""
    i = m.find("M")
    return int(m[i + 1:i + 3]) if i >= 0 and m[i + 1:i + 3].isdigit() else None


def day_stats(rows, cols, lo, hi, nominal_only=False):
    """Row value = mean of cols; keep lo..hi. -> (min, max, mean, hours covered)."""
    vals, hours = [], set()
    for r in rows:
        if nominal_only and r.get("PRESSURE_MEASUREMENT_MODE", "nominal").strip() not in ("nominal", ""):
            continue
        v = [x for x in (num(r.get(c)) for c in cols) if x is not None]
        if not v:
            continue
        x = sum(v) / len(v)
        if lo <= x <= hi:
            vals.append(x)
            h = hour(r)
            if h is not None:
                hours.add(h)
    if not vals:
        return None, None, None, 0
    return min(vals), max(vals), sum(vals) / len(vals), len(hours)


def full_day(name, temp_fn, pres_fn, sol):
    """First sol in sol..sol+MAX_TRIES-1 whose temperature record covers the whole day; pressure only for that sol."""
    for cand in range(sol, sol + MAX_TRIES):
        t = cached_summary(f"{name}_t_sol{cand:04d}", lambda c=cand: temp_fn(c))
        if not t or t.get("hours", 0) < MIN_HOURS:
            continue
        p = cached_summary(f"{name}_pv2_sol{cand:04d}", lambda c=cand: pres_fn(c)) or {}
        if p.get("hours", 0) < MIN_HOURS:
            p = {"p": None}
        return cand, {**t, "p": p.get("p")}
    return None, None


def temp_summary(rows, cols, extra=None):
    tmin, tmax, _, hours = day_stats(rows, cols, 120, 320)
    out = {"tmin": round(tmin - K0, 1) if tmin else None, "tmax": round(tmax - K0, 1) if tmax else None, "hours": hours}
    return {**out, **(extra or {})}


def pres_summary(rows, col):
    lo, hi = PLAUSIBLE["p"]
    _, _, mean, hours = day_stats(rows, [col], lo, hi, nominal_only=True)
    return {"p": round(mean, 1) if mean else None, "hours": hours}


# --- Curiosity --------------------------------------------------------------------------------------------------
def msl():
    j = json.loads(fetch_cached(MSL_FEED, RAW / "msl_feed.json").read_text())
    rows = sorted(j["soles"], key=lambda s: int(s["sol"]))
    keep = [s for s in rows if num(s["min_temp"]) is not None or num(s["pressure"]) is not None]
    return {"sol": [int(s["sol"]) for s in keep], "tmin": [num(s["min_temp"]) for s in keep],
            "tmax": [num(s["max_temp"]) for s in keep], "p": [num(s["pressure"]) for s in keep]}


def series(name, temp_fn, pres_fn, last, keys):
    out = {k: [] for k in ["sol", *keys]}
    for sol in range(STEP, last + 1, STEP):
        used, s = full_day(name, temp_fn, pres_fn, sol)
        if s is None:
            log(f"  {name} sol {sol}: no full-day record in the next {MAX_TRIES} sols")
            continue
        out["sol"].append(used)
        for k in keys:
            out[k].append(s.get(k))
        log(f"  {name} sol {used}: { {k: s.get(k) for k in keys} } ({s['hours']} h)")
    return out


# --- Perseverance -----------------------------------------------------------------------------------------------
def m2020():
    base = PDS4 + "Mars2020/mars2020_meda/data_calibrated_env/"
    dirs = sol_dirs(base)

    def find(sol, pattern):
        d = in_range(dirs, sol)
        if not d:
            return None
        url = f"{base}{d}sol_{sol:04d}/"
        try:
            f = latest(hrefs(url), pattern)
        except OSError as e:
            if "404" in str(e):
                return None  # no data that sol
            raise
        return url + f if f else None

    def temp(sol):
        u = find(sol, r"CAL_ATS_.*\.CSV$")
        return temp_summary(stream_rows(u), [f"ATS_LOCAL_TEMP{i}" for i in range(1, 6)]) if u else {"hours": 0}

    def pres(sol):
        u = find(sol, r"CAL_PS_.*\.CSV$")
        return pres_summary(stream_rows(u), "BAROCAP1_PRESSURE") if u else {"hours": 0}

    return series("m2020", temp, pres, max(b for _, b in dirs), ["tmin", "tmax", "p"])


# --- InSight ----------------------------------------------------------------------------------------------------
def insight():
    tw_base = PDS4 + "InSight/twins_bundle/data_derived/"
    ps_base = PDS4 + "InSight/ps_bundle/data_calibrated/"
    tw_dirs, ps_dirs = sol_dirs(tw_base), sol_dirs(ps_base)
    listing = {}

    def find(base, dirs, sol, pattern):
        d = in_range(dirs, sol)
        if not d:
            return None
        if base + d not in listing:
            listing[base + d] = hrefs(base + d)
        f = latest(listing[base + d], pattern)
        return base + d + f if f else None

    def temp(sol):
        u = find(tw_base, tw_dirs, sol, rf"twins_model_{sol:04d}_\d+\.csv$")
        if not u:
            return {"hours": 0}
        rows = list(stream_rows(u))
        w = [x for x in (num(r.get("HORIZONTAL_WIND_SPEED")) for r in rows) if x is not None and 0 <= x <= 60]
        return temp_summary(rows, ["BMY_AIR_TEMP", "BPY_AIR_TEMP"], {"wind": round(sum(w) / len(w), 1) if w else None})

    def pres(sol):
        u = find(ps_base, ps_dirs, sol, rf"ps_calib_{sol:04d}_\d+\.csv$")
        return pres_summary(stream_rows(u), "PRESSURE") if u else {"hours": 0}

    return series("insight", temp, pres, max(b for _, b in tw_dirs), ["tmin", "tmax", "p", "wind"])


STATIONS = [  # (id, mission, title, instrument, fn)
    ("station-msl", "msl", "Curiosity weather (REMS)", "REMS", msl),
    ("station-m2020", "m2020", "Perseverance weather (MEDA)", "MEDA", m2020),
    ("station-insight", "insight", "InSight weather (APSS)", "APSS", insight),
]


def main():
    landers = json.loads((WEB / "missions" / "landers.geojson").read_text())["features"]
    feats, series = [], {}
    only = set(filter(None, os.environ.get("STATIONS", "").split(",")))
    old = json.loads((OUT / "series.json").read_text()) if (OUT / "series.json").exists() else {}
    for sid, mission, title, instr, fn in STATIONS:
        site = next(f for f in landers if f["properties"]["mission"] == mission)
        if only and mission not in only and sid in old:
            rec = old[sid]
        else:
            log(f"{title} ...")
            rec = fn()
        for k, (lo, hi) in PLAUSIBLE.items():  # drop calibration / non-nominal-mode values (e.g. MEDA sol 840: 20,830 Pa)
            if k in rec:
                bad = [i for i, v in enumerate(rec[k]) if v is not None and not lo <= v <= hi]
                for i in bad:
                    log(f"  {title}: dropped {k}={rec[k][i]} at sol {rec['sol'][i]}")
                    rec[k][i] = None
        if not rec["sol"]:
            log(f"  {title}: no data")
            continue
        series[sid] = rec
        feats.append({"type": "Feature", "geometry": site["geometry"],
                      "properties": {"id": sid, "name": title, "mission": mission, "instrument": instr,
                                     "sols": f"{rec['sol'][0]}-{rec['sol'][-1]}", "n": len(rec["sol"])}})
        log(f"  {title}: {len(rec['sol'])} sols ({rec['sol'][0]}-{rec['sol'][-1]})")
    write_json(OUT / "points.geojson", {"type": "FeatureCollection", "features": feats})
    write_json(OUT / "series.json", series)
    upsert_layers([{
        "id": "weather-stations", "title": "Surface weather stations", "group": "Atmosphere", "kind": "vector-points",
        "missions": ["msl", "m2020", "insight"],
        "source": {"url": "data/atmo/stations/points.geojson", "format": "geojson"},
        "style": {"color": "#ffffbf", "radius": 7, "label": True},
        "chart": {"url": "data/atmo/stations/series.json", "type": "timeseries",
                  "axis": {"key": "sol", "label": "Mission day (sol)", "unit": "sol"},
                  "series": [{"key": "tmax", "label": "Daily high", "unit": "°C", "panel": "Air temperature"},
                             {"key": "tmin", "label": "Daily low", "unit": "°C", "panel": "Air temperature"},
                             {"key": "p", "label": "Air pressure", "unit": "Pa"},
                             {"key": "wind", "label": "Mean wind speed", "unit": "m/s"}],
                  "subtitle": "{instrument} · sols {sols} · {n} days shown"},
        "legend": {"unit": "", "colormap": "", "min": 0, "max": 0,
                   "labels": [{"value": 0, "label": "weather station on a lander or rover (click for daily weather)"}]},
        "opacity": 1, "minzoom": 0, "maxzoom": 18,
        "attribution": "Surface weather: Curiosity REMS (CAB/INTA-CSIC, NASA/JPL), Perseverance MEDA (CAB, NASA/JPL), "
                       "InSight APSS (NASA/JPL, JPL/Cornell), PDS Atmospheres Node",
        "info": "Real weather measured on the ground. Click a station to see daily highs and lows and air pressure "
                "across the seasons: the swing a crew habitat's heating and power must cover.",
        "confidence": "High",
        "confidence_reason": f"Direct measurements at three spots only; Curiosity every sol, Perseverance and InSight one full-day record about every {STEP} sols.",
    }])


if __name__ == "__main__":
    main()
