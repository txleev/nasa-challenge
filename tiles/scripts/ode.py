"""PDS Geosciences Orbital Data Explorer (ODE) REST search: finds HRSC DTMs and HiRISE RDRs by bbox.
Only an index; the files themselves come from the PDS / HiRISE archives (approved sources)."""
import json, sys, urllib.parse, urllib.request
from pathlib import Path

ODE = "https://oderest.rsl.wustl.edu/live2/"


def search(cache: Path, ihid, iid, pt, bbox, limit=500):
    """bbox = [west, south, east, north] in -180..180. Cached as JSON. Returns list of product dicts."""
    if not cache.exists():
        w, s, e, n = bbox
        q = dict(query="product", results="fmp", output="JSON", target="mars", limit=limit, ihid=ihid, iid=iid, pt=pt,
                 westlon=w % 360 if w < 0 else w, eastlon=e % 360 if e < 0 else e, minlat=s, maxlat=n)
        with urllib.request.urlopen(f"{ODE}?{urllib.parse.urlencode(q)}", timeout=20) as r:
            cache.write_bytes(r.read())
    res = json.loads(cache.read_text()).get("ODEResults", {})
    if res.get("Status") != "Success":
        print(f"[ode] {res.get('Error', 'no results')}", file=sys.stderr)
        return []
    prods = (res.get("Products") or {}).get("Product") or []
    return prods if isinstance(prods, list) else [prods]


def files(prod):
    f = prod.get("Product_files", {}).get("Product_file", [])
    return f if isinstance(f, list) else [f]


def file_url(prod, suffix):
    for f in files(prod):
        if f["URL"].lower().endswith(suffix.lower()):
            return f["URL"], int(float(f.get("KBytes") or 0))
    return None, 0
