"""Validate pipeline_web/public/data/missions.json against missions.schema.json; write missions/landers.geojson.

The validator covers the JSON-Schema subset the schema uses (type, required, enum, pattern, minItems, minimum/maximum,
items, properties, additionalProperties: false) so no extra dependency is needed. Also checks unique ids and that every
mission id referenced from layers.json exists.
"""
import json, re, sys
from pathlib import Path

WEB = Path("/work/webdata")
TYPES = {"string": str, "number": (int, float), "boolean": bool, "array": list, "object": dict, "null": type(None)}


def validate(v, s, path="$"):
    errs = []
    if "enum" in s and v not in s["enum"]:
        errs.append(f"{path}: {v!r} not in {s['enum']}")
    if "type" in s:
        ts = s["type"] if isinstance(s["type"], list) else [s["type"]]
        if not any(isinstance(v, TYPES[t]) and not (t == "number" and isinstance(v, bool)) for t in ts):
            return errs + [f"{path}: expected {ts}, got {type(v).__name__}"]
    if isinstance(v, str) and "pattern" in s and not re.search(s["pattern"], v):
        errs.append(f"{path}: {v!r} does not match {s['pattern']}")
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        if "minimum" in s and v < s["minimum"]:
            errs.append(f"{path}: {v} < {s['minimum']}")
        if "maximum" in s and v > s["maximum"]:
            errs.append(f"{path}: {v} > {s['maximum']}")
    if isinstance(v, list):
        if len(v) < s.get("minItems", 0):
            errs.append(f"{path}: fewer than {s['minItems']} items")
        for i, x in enumerate(v):
            errs += validate(x, s.get("items", {}), f"{path}[{i}]")
    if isinstance(v, dict):
        for k in s.get("required", []):
            if k not in v:
                errs.append(f"{path}: missing {k}")
        props = s.get("properties", {})
        for k, x in v.items():
            if k in props:
                errs += validate(x, props[k], f"{path}.{k}")
            elif s.get("additionalProperties") is False:
                errs.append(f"{path}: unexpected field {k}")
    return errs


def main():
    data = json.loads((WEB / "missions.json").read_text())
    schema = json.loads((WEB / "missions.schema.json").read_text())
    errs = validate(data, schema)
    ids = [m["id"] for m in data["missions"]]
    errs += [f"duplicate id {i}" for i in set(ids) if ids.count(i) > 1]
    reg = WEB / "layers.json"
    if reg.exists():
        for l in json.loads(reg.read_text())["layers"]:
            errs += [f"layers.json {l['id']}: unknown mission {m}" for m in l.get("missions", []) if m not in ids]
    if errs:
        print("\n".join(errs), file=sys.stderr)
        sys.exit(1)
    feats = []
    for m in data["missions"]:
        for s in m.get("landingSites", []):
            feats.append({"type": "Feature", "geometry": {"type": "Point", "coordinates": [s["lon"], s["lat"]]},
                          "properties": {"mission": m["id"], "name": s["name"], "date": s["date"], "type": m["type"],
                                         "agency": m["agency"], "source": s["source"], "verified": s["verified"]}})
    out = WEB / "missions" / "landers.geojson"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({"type": "FeatureCollection", "features": feats}, indent=1, ensure_ascii=False) + "\n")
    unverified = sum(not f["properties"]["verified"] for f in feats)
    sys.path.insert(0, str(Path(__file__).parent))
    from atmo_common import upsert_layers
    upsert_layers([{
        "id": "landing-sites", "title": "Landing sites", "group": "Missions", "kind": "vector-points",
        "missions": sorted({f["properties"]["mission"] for f in feats}),
        "source": {"url": "data/missions/landers.geojson", "format": "geojson"},
        "legend": {"unit": "", "colormap": "", "min": 0, "max": 0,
                   "labels": [{"value": 0, "label": "lander / rover landing point (click for details)"}]},
        "opacity": 1, "minzoom": 0, "maxzoom": 18,
        "attribution": "Landing sites: mission publications (source per point)",
        "info": "Where every lander and rover touched down. Click a point to see the mission and where its data lives.",
        "confidence": "Medium",
        "confidence_reason": f"Published coordinates to about 0.01°; {unverified} of {len(feats)} not yet checked by hand against their source.",
        "defaultVisible": True,
    }])
    print(f"[missions] OK: {len(ids)} missions valid; {len(feats)} landing sites -> {out.name} ({unverified} not yet verified)", file=sys.stderr)


if __name__ == "__main__":
    main()
