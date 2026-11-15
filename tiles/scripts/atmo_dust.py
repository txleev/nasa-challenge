"""Montabone et al. dust climatology (complete kriged "dust scenario" maps) -> per-sol binary grids + registry entry.

Source: https://www-mars.lmd.jussieu.fr/mars/dust_climatology/  (CC BY-SA 3.0; Montabone et al. 2015 Icarus 251,
doi:10.1016/j.icarus.2014.12.034; Montabone et al. 2020 JGR Planets 125, doi:10.1029/2019JE006111 for MY34-35).
Variable cdod610 = 9.3 µm absorption column dust optical depth normalised to 610 Pa (so storms are not confused with
low terrain). Output: pipeline_web/public/data/atmo/dust/MY{yy}/sol{nnn}.bin + index.json. Env: DUST_YEARS="34", DUST_STEP=2.
"""
import os, subprocess, sys
from pathlib import Path

import netCDF4 as nc
import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
from atmo_common import WEB, grid_header, upsert_layers, write_frames, write_index  # noqa: E402

RAW = Path("/work/raw/atmo")
BASE = "https://www-mars.lmd.jussieu.fr/mars/dust_climatology/dataset_v2/"
FILES = {"24": "v2-0", "25": "v2-0", "26": "v2-0", "27": "v2-0", "28": "v2-0", "29": "v2-0", "30": "v2-0",
         "31": "v2-0", "32": "v2-0", "33": "v2-1", "34": "v2-5", "35": "v2-5", "36": "v2-5"}


def log(m):
    print(f"[dust] {m}", file=sys.stderr, flush=True)


def main():
    years = os.environ.get("DUST_YEARS", "34").split()
    step = int(os.environ.get("DUST_STEP", "2"))
    out_years = []
    for my in years:
        name = f"dustscenario_MY{my}_{FILES[my]}.nc"
        dest = RAW / name
        RAW.mkdir(parents=True, exist_ok=True)
        subprocess.run(["bash", "-c", f"source /work/scripts/common.sh; download '{BASE}{name}' '{dest}'"], check=True)
        d = nc.Dataset(dest)
        lat, lon = d["latitude"][:], d["longitude"][:]
        ls, soy = d["Ls"][:], d["SOY"][:]
        cd = d["cdod610"]
        frames = []
        for i in range(0, len(ls), step):
            sol = int(np.floor(soy[i]))
            a = np.ma.filled(cd[i].astype(np.float32), np.nan)
            write_frames(WEB / "atmo" / "dust" / f"MY{my}" / f"sol{sol:03d}.bin", a)
            frames.append({"sol": sol, "ls": round(float(ls[i]), 2)})
        all_cd = np.ma.filled(cd[:], np.nan)
        peak = int(np.nanargmax(np.nanmean(all_cd, axis=(1, 2))))
        log(f"MY{my}: {len(frames)} frames, global-mean CDOD max {np.nanmean(all_cd[peak]):.2f} at Ls {ls[peak]:.0f} "
            f"(sol {soy[peak]:.0f}); clear-season mean {np.nanmean(all_cd[:150]):.2f}; max cell {np.nanmax(all_cd):.2f}")
        write_index(WEB / "atmo" / "dust" / f"MY{my}" / "index.json", {
            "grid": grid_header(lon, lat, "τ"), "file": "sol{t}.bin", "frames_per_file": 1,
            "time": {"dimension": "ls", "frames": frames, "key": "sol", "pad": 3},
            "variable": "cdod610", "marsYear": int(my),
        })
        out_years.append(my)
    my = out_years[-1]
    upsert_layers([{
        "id": "dust-opacity",
        "title": f"Dust in the air (Mars year {my})",
        "group": "Atmosphere",
        "kind": "raster-values",
        "missions": ["mgs", "odyssey", "mro"],
        "source": {"url": f"data/atmo/dust/MY{my}/index.json", "format": "bin-grid"},
        "time": {"dimension": "ls", "values": "from-index", "default": 205},
        "legend": {"unit": "τ", "colormap": "viridis", "min": 0, "max": 1.5,
                   "labels": [{"value": 0.1, "label": "clear sky"}, {"value": 0.5, "label": "dusty"},
                              {"value": 1.0, "label": "dust storm"}, {"value": 1.5, "label": "global storm"}]},
        "opacity": 0.65, "minzoom": 0, "maxzoom": 9,
        "attribution": "Dust climatology: Montabone et al. (2015, 2020), LMD/MCD, CC BY-SA 3.0, from MGS TES, Odyssey THEMIS and MRO MCS",
        "info": ("How much dust hangs in the air: higher means darker skies, less solar power and worse visibility. "
                 "Mars year 34 includes the 2018 planet-wide dust storm (around Ls 190–250) that ended the Opportunity rover."),
        "confidence": "Medium",
        "confidence_reason": "Satellite retrievals gridded at 3°, with gaps filled by kriging; daily. Value is infrared (9.3 µm) dust optical depth scaled to 610 Pa; visible opacity is roughly 2.5× higher.",
    }])
    log("registry updated")


if __name__ == "__main__":
    main()
