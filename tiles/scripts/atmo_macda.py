"""Climate grids by season x local time x altitude from the MACDA v2 reanalysis (MRO MCS assimilation), via OPeNDAP.

Stand-in for the Mars Climate Database until its dataset is obtained (free on request); same output layout, so MCD
files can replace these. Source: Montabone, Read et al., MACDA v2.0, CEDA,
https://data.ceda.ac.uk/badc/mgs/data/macda/v2-0 (see 00README_catalogue_and_licence.txt there).

For Mars year MACDA_MY (default 34) and each of 12 seasons (Ls 15, 45, ... 345):
  - take NSOL sols around that Ls (12 samples per sol at universal times), average into a mean daily cycle;
  - convert universal -> local time per longitude (LT = UT + lon/15 h), interpolating between the 2-hour samples;
  - heights above the surface from the hypsometric equation on sigma levels (p = psurf * sigma) with the model
    temperatures, then linear interpolation to ALT_KM.
Output pipeline_web/public/data/atmo/mcd/{var}/{alt}.bin: 144 frames (season-major, 12 local times each), + index.json.
"""
import json, os, re, sys, time, urllib.request
from pathlib import Path

import netCDF4 as nc
import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
from atmo_common import WEB, grid_header, upsert_layers, write_frames, write_index  # noqa: E402

CAT = "https://data.ceda.ac.uk/badc/mgs/data/macda/v2-0"
DAP = "https://dap.ceda.ac.uk/thredds/dodsC/badc/mgs/data/macda/v2-0/"
RAW = Path("/work/raw/atmo/macda")
OUT = WEB / "atmo" / "mcd"
MY = int(os.environ.get("MACDA_MY", "34"))
NSOL = int(os.environ.get("MACDA_NSOL", "5"))
SEASONS = [15 + 30 * i for i in range(12)]
LOCAL_T = [2 * i for i in range(12)]  # 00, 02, ... 22 h
ALT_KM = [0, 10, 20, 40, 60]
ALL_VARS = ["tsurf", "psurf", "swflux", "co2ice", "temp", "uwind", "vwind", "dustmmr"]
VARS = [v for v in os.environ.get("MACDA_VARS", ",".join(ALL_VARS)).split(",") if v]  # subset -> only these are refetched
PROFILE_VARS = {"temp", "uwind", "vwind", "dustmmr"}
R_SPEC, G = 191.182, 3.711  # J kg-1 K-1 (MACDA metadata), m s-2


def log(m):
    print(f"[macda] {m}", file=sys.stderr, flush=True)


def catalogue():
    RAW.mkdir(parents=True, exist_ok=True)
    cache = RAW / "_catalogue.html"
    if not cache.exists():
        with urllib.request.urlopen(CAT, timeout=20) as r:
            cache.write_bytes(r.read())
    names = sorted(set(re.findall(r"mro-mcs-reanalysis_mars_MY\d+SOY\d+_MY\d+SOY\d+_v2-0\.nc", cache.read_text())))
    return [n for n in names if f"MY{MY}SOY" in n]


def open_dap(name, tries=3):
    for i in range(tries):
        try:
            return nc.Dataset(DAP + name)
        except OSError as e:
            log(f"  retry {name}: {e}")
            time.sleep(5 * (i + 1))
    raise RuntimeError(f"cannot open {name}")


def ls_ranges(names):
    cache = RAW / f"_ls_MY{MY}.json"
    rng = json.loads(cache.read_text()) if cache.exists() else {}
    for n in names:
        if n not in rng:
            d = open_dap(n)
            ls = np.asarray(d["Ls"][:], float)
            rng[n] = [float(ls[0]), float(ls[-1])]
            d.close()
            cache.write_text(json.dumps(rng))
    return rng


def pick(names, rng, ls_c):
    """File covering ls_c (or nearest), handling the 360 -> 0 wrap."""
    def dist(n):
        a, b = rng[n]
        if a <= b and a <= ls_c <= b:
            return 0
        if a > b and (ls_c >= a or ls_c <= b):
            return 0
        return min(abs((ls_c - a + 180) % 360 - 180), abs((ls_c - b + 180) % 360 - 180))
    return min(names, key=dist)


def heights(temp, sig):
    """temp (t, lev, lat, lon), sigma (lev) -> height above surface (m), same shape."""
    z = np.empty_like(temp)
    z[:, 0] = R_SPEC / G * temp[:, 0] * np.log(1 / sig[0])
    for k in range(1, len(sig)):
        z[:, k] = z[:, k - 1] + R_SPEC / G * 0.5 * (temp[:, k - 1] + temp[:, k]) * np.log(sig[k - 1] / sig[k])
    return z


def at_height(var, z, h):
    """Linear interpolation of var (t, lev, lat, lon) to height h (m) above surface; h=0 -> lowest level."""
    if h <= 0:
        return var[:, 0]
    k = np.clip((z < h).sum(axis=1) - 1, 0, z.shape[1] - 2)  # level below h
    k = k[:, None]
    z0, z1 = np.take_along_axis(z, k, 1)[:, 0], np.take_along_axis(z, k + 1, 1)[:, 0]
    v0, v1 = np.take_along_axis(var, k, 1)[:, 0], np.take_along_axis(var, k + 1, 1)[:, 0]
    f = np.clip((h - z0) / np.maximum(z1 - z0, 1e-6), 0, 1)
    return v0 + (v1 - v0) * f


def to_local_time(daily, ut_h, lon):
    """daily (12 UT samples, lat, lon) at hours ut_h -> (12 local times, lat, lon)."""
    order = np.argsort(ut_h)
    ut, d = np.asarray(ut_h)[order], daily[order]
    ut_ext = np.concatenate([ut - 24, ut, ut + 24])
    d_ext = np.concatenate([d, d, d])
    out = np.empty((len(LOCAL_T),) + daily.shape[1:], np.float32)
    for j, lt in enumerate(LOCAL_T):
        want = (lt - np.asarray(lon) / 15.0) % 24  # UT needed at each longitude
        idx = np.clip(np.searchsorted(ut_ext, want) - 1, 0, len(ut_ext) - 2)
        f = (want - ut_ext[idx]) / (ut_ext[idx + 1] - ut_ext[idx])
        for i in range(daily.shape[2]):
            out[j, :, i] = d_ext[idx[i], :, i] * (1 - f[i]) + d_ext[idx[i] + 1, :, i] * f[i]
    return out


def main():
    names = catalogue()
    log(f"MY{MY}: {len(names)} reanalysis files")
    rng = ls_ranges(names)
    frames = {}  # (var, alt) -> list of (12 lt, lat, lon) per season
    lat = lon = None
    used = []
    for s_i, ls_c in enumerate(SEASONS):
        name = pick(names, rng, ls_c)
        d = open_dap(name)
        lat, lon = np.asarray(d["lat"][:], float), np.asarray(d["lon"][:], float)
        ls = np.asarray(d["Ls"][:], float)
        tt = np.asarray(d["time"][:], float)
        i_c = int(np.argmin(np.abs((ls - ls_c + 180) % 360 - 180)))
        sol0 = np.floor(tt[i_c]) - NSOL // 2
        sel = np.where((tt >= sol0) & (tt < sol0 + NSOL))[0]
        if len(sel) < 12:  # file edge: take the NSOL sols nearest the centre inside the file
            sel = np.arange(max(0, i_c - 6 * NSOL), min(len(tt), i_c + 6 * NSOL))
        t0, t1 = int(sel[0]), int(sel[-1]) + 1
        sig = np.asarray(d["lev"][:], float)
        nlev = int((sig > 2e-4).sum())  # enough levels to pass 60 km
        log(f"Ls {ls_c}: {name} Ls {ls[t0]:.1f}-{ls[t1 - 1]:.1f}, {t1 - t0} samples, {nlev} levels")
        t_start = time.time()
        temp = np.asarray(d["temp"][t0:t1, :nlev], np.float32)  # always needed for heights
        raw = {v: (temp if v == "temp" else np.asarray(d[v][t0:t1, :nlev] if v in PROFILE_VARS else d[v][t0:t1], np.float32))
               for v in VARS}
        if "dustmmr" in raw:
            raw["dustmmr"] = raw["dustmmr"] * 1e6  # kg/kg -> parts per million by mass
        log(f"  fetched in {time.time() - t_start:.0f} s")
        z = heights(temp, sig[:nlev])
        ut_h = ((tt[t0:t1] % 1.0) * 24).round(3)
        groups = sorted(set(ut_h))

        def daily(a):  # mean over sols for each UT sample -> (12, lat, lon)
            return np.stack([a[ut_h == u].mean(axis=0) for u in groups])

        fields = {}
        for v, a in raw.items():
            if v in PROFILE_VARS:
                for h in ALT_KM:
                    fields[(v, h)] = at_height(a, z, h * 1000)
            else:
                fields[(v, 0)] = a
        for key, a in fields.items():
            frames.setdefault(key, []).append(to_local_time(daily(a), groups, lon))
        used.append({"ls": ls_c, "file": name, "lsRange": [round(float(ls[t0]), 1), round(float(ls[t1 - 1]), 1)]})
        d.close()

    # rows north -> south (MACDA lat already descends), lon -180..175
    assert lat[0] > lat[-1]
    units = {"tsurf": "K", "psurf": "Pa", "swflux": "W/m²", "temp": "K", "uwind": "m/s", "vwind": "m/s",
             "co2ice": "kg/m²", "dustmmr": "ppm"}
    for (var, h), seasons in frames.items():
        arr = np.stack(seasons)  # (12 ls, 12 lt, lat, lon)
        write_frames(OUT / var / f"{h}.bin", arr)
        write_index(OUT / var / "index.json", {
            "grid": grid_header(lon, lat, units[var]), "file": "{alt}.bin", "frames_per_file": 144,
            "time": {"dimension": "ls", "values": SEASONS, "frameStride": 12},
            "localTime": {"values": LOCAL_T, "frameStride": 1},
            "altitude": {"levels_km": ALT_KM if var in PROFILE_VARS else [0]},
            "variable": var, "marsYear": MY, "seasons": used,
            "method": "MACDA v2 MRO-MCS reanalysis, mean daily cycle over %d sols per season, local time per longitude" % NSOL,
        })
    for (var, h), seasons in frames.items():
        a = np.stack(seasons)
        log(f"{var} {h} km range {np.nanmin(a):.3g}-{np.nanmax(a):.3g} {units[var]}")
    write_registry()


ATTR = "Climate: MACDA v2 reanalysis (Montabone, Read et al.; MRO Mars Climate Sounder assimilation), CEDA"
COMMON = {"group": "Atmosphere", "kind": "raster-values", "missions": ["mro"],
          "time": {"dimension": "ls", "values": SEASONS, "default": 105, "localTime": {"values": LOCAL_T, "default": 14}},
          "opacity": 0.65, "minzoom": 0, "maxzoom": 9, "attribution": ATTR,
          "confidence": "Medium",
          "confidence_reason": f"Weather model guided by orbiter temperature soundings, 5° grid (~300 km), Mars year {MY} averaged over {NSOL} sols per season. Shows climate, not a forecast."}


def write_registry():
    upsert_layers([
        {**COMMON, "id": "surface-temperature", "title": "Ground temperature",
         "source": {"url": "data/atmo/mcd/tsurf/index.json", "format": "bin-grid"},
         "legend": {"unit": "K", "colormap": "cividis", "min": 140, "max": 300,
                    "labels": [{"value": 150, "label": "−123 °C (CO₂ frost)"}, {"value": 200, "label": "−73 °C"},
                               {"value": 250, "label": "−23 °C"}, {"value": 290, "label": "+17 °C"}]},
         "info": "How hot or cold the ground is at the chosen season and local time; move the time-of-day slider to see the day/night swing that heaters and batteries must cover."},
        {**COMMON, "id": "surface-pressure", "title": "Air pressure at the ground",
         "source": {"url": "data/atmo/mcd/psurf/index.json", "format": "bin-grid"},
         "legend": {"unit": "Pa", "colormap": "viridis", "min": 100, "max": 1300,
                    "labels": [{"value": 150, "label": "volcano tops"}, {"value": 610, "label": "average"},
                               {"value": 1100, "label": "Hellas basin"}]},
         "info": "Thicker air (higher pressure) slows parachutes better and shields more radiation; Earth's is about 100,000 Pa."},
        {**COMMON, "id": "air-temperature", "title": "Air temperature by altitude",
         "source": {"url": "data/atmo/mcd/temp/index.json", "format": "bin-grid"},
         "altitude": {"levels_km": ALT_KM, "default": 0},
         "legend": {"unit": "K", "colormap": "cividis", "min": 130, "max": 260,
                    "labels": [{"value": 140, "label": "−133 °C"}, {"value": 200, "label": "−73 °C"}, {"value": 250, "label": "−23 °C"}]},
         "info": "Air temperature at the chosen height above the ground; matters for entry, descent and landing."},
        {**COMMON, "id": "wind", "title": "Wind", "kind": "wind-particles",
         "source": {"url": "data/atmo/mcd/uwind/index.json", "v_url": "data/atmo/mcd/vwind/index.json", "format": "bin-grid"},
         "altitude": {"levels_km": ALT_KM, "default": 0},
         "legend": {"unit": "m/s", "colormap": "viridis", "min": 0, "max": 80,
                    "labels": [{"value": 5, "label": "light"}, {"value": 25, "label": "strong at the ground"}, {"value": 80, "label": "high-altitude jet"}]},
         "opacity": 0.9,
         "info": "Moving streaks follow the wind at the chosen height; brighter is faster. Strong near-surface winds lift dust and stress landers on descent."},
        {**COMMON, "id": "solar-flux", "title": "Sunlight at the ground",
         "source": {"url": "data/atmo/mcd/swflux/index.json", "format": "bin-grid"},
         "legend": {"unit": "W/m²", "colormap": "viridis", "min": 0, "max": 650,
                    "labels": [{"value": 0, "label": "night"}, {"value": 300, "label": "half"}, {"value": 650, "label": "full sun (Earth ~1000)"}]},
         "info": "Sunlight reaching solar panels at the chosen season and local time, after dust in the air has dimmed it."},
        {**COMMON, "id": "co2-frost", "title": "CO₂ frost on the ground", "group": "Ice & water",
         "source": {"url": "data/atmo/mcd/co2ice/index.json", "format": "bin-grid"},
         "legend": {"unit": "kg/m²", "colormap": "cividis", "min": 0, "max": 1000,
                    "labels": [{"value": 0, "label": "bare ground"}, {"value": 100, "label": "thin frost"},
                               {"value": 1000, "label": "~1 m of dry-ice cap"}]},
         "info": "Seasonal dry-ice (frozen CO₂) cover. Frosted ground is very cold, bright and shifts in spring; avoid it for landing and power."},
        {**COMMON, "id": "dust-altitude", "title": "Dust in the air by altitude",
         "source": {"url": "data/atmo/mcd/dustmmr/index.json", "format": "bin-grid"},
         "altitude": {"levels_km": ALT_KM, "default": 0},
         "legend": {"unit": "ppm", "colormap": "magma", "min": 0, "max": 40,
                    "labels": [{"value": 1, "label": "clear"}, {"value": 10, "label": "hazy"}, {"value": 40, "label": "storm"}]},
         "info": "How much dust hangs in the air at the chosen height (parts per million by mass). High dust aloft heats the air and changes parachute and landing conditions."},
    ])
    log("registry updated")


if __name__ == "__main__":
    main()
