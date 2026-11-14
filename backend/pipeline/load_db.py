"""Load sitepack files and raw source output into PostgreSQL/PostGIS.

Every loader is idempotent: rerunning the pipeline updates rows instead of duplicating
them. Missing inputs are logged as warnings and skipped, so a partial run still loads
what it has. Each loader returns a count for the run log.
"""
from __future__ import annotations

import json
import logging
from pathlib import Path

import psycopg
from psycopg.types.json import Jsonb

from pipeline.config_util import ROOT, load_config

log = logging.getLogger("pipeline.load_db")

SITEPACK = ROOT / "data" / "sitepack"
DONKI_RAW = ROOT / "data" / "raw" / "donki"


def _read_json(path: Path):
    if not path.exists():
        log.warning("missing input, skipping", extra={"path": str(path.relative_to(ROOT))})
        return None
    return json.loads(path.read_text())


def upsert_site(conn: psycopg.Connection) -> int:
    cfg = load_config()["site"]
    b = cfg["bbox"]
    bbox_wkt = (
        f"POLYGON(({b['lon_min']} {b['lat_min']}, {b['lon_max']} {b['lat_min']}, "
        f"{b['lon_max']} {b['lat_max']}, {b['lon_min']} {b['lat_max']}, {b['lon_min']} {b['lat_min']}))"
    )
    manifest = _read_json(SITEPACK / "manifest.json") or {}
    with conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO sites (name, body, bbox, manifest, updated_at)
            VALUES (%s, %s, ST_GeomFromText(%s, 4326), %s, now())
            ON CONFLICT (name) DO UPDATE
               SET body = EXCLUDED.body, bbox = EXCLUDED.bbox,
                   manifest = EXCLUDED.manifest, updated_at = now()
            RETURNING id
            """,
            (cfg["name"], cfg.get("body", "Mars"), bbox_wkt, Jsonb(manifest)),
        )
        return cur.fetchone()[0]


def load_layers(conn, site_id: int) -> int:
    manifest = _read_json(SITEPACK / "manifest.json")
    if not manifest:
        return 0
    n = 0
    with conn.cursor() as cur:
        for layer in manifest.get("layers", []):
            cur.execute(
                """
                INSERT INTO layers (site_id, layer_id, title, kind, uri, units, res_m, width, height, meta)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (site_id, layer_id) DO UPDATE
                   SET title = EXCLUDED.title, uri = EXCLUDED.uri, units = EXCLUDED.units,
                       res_m = EXCLUDED.res_m, width = EXCLUDED.width, height = EXCLUDED.height,
                       meta = EXCLUDED.meta
                """,
                (
                    site_id, layer["id"], layer["title"], layer["kind"], layer["file"],
                    layer.get("units"), layer.get("res_m"), layer.get("width"), layer.get("height"),
                    Jsonb({"crs": layer.get("crs"), "bounds_projected": layer.get("bounds_projected")}),
                ),
            )
            n += 1
    return n


def load_waypoints(conn, site_id: int) -> int:
    data = _read_json(SITEPACK / "waypoints.json")
    if not data:
        return 0
    with conn.cursor() as cur:
        for w in data["waypoints"]:
            cur.execute(
                """
                INSERT INTO waypoints (site_id, sol, site, drive, geom, elev_geoid_m, yaw_deg,
                                       roll_deg, pitch_deg, tilt_deg, dist_m, is_final)
                VALUES (%s, %s, %s, %s, ST_SetSRID(ST_MakePoint(%s, %s), 4326), %s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (site_id, site, drive, sol) DO UPDATE
                   SET geom = EXCLUDED.geom, yaw_deg = EXCLUDED.yaw_deg, roll_deg = EXCLUDED.roll_deg,
                       pitch_deg = EXCLUDED.pitch_deg, tilt_deg = EXCLUDED.tilt_deg,
                       dist_m = EXCLUDED.dist_m, is_final = EXCLUDED.is_final
                """,
                (
                    site_id, w["sol"], w["site"], w["drive"], w["lon"], w["lat"],
                    w.get("elev_geoid_m"), w.get("yaw_deg"), w.get("roll_deg"),
                    w.get("pitch_deg"), w.get("tilt_deg"), w.get("dist_m"), bool(w.get("final")),
                ),
            )
    return len(data["waypoints"])


def load_traverse(conn, site_id: int) -> int:
    gj = _read_json(SITEPACK / "traverse.geojson")
    if not gj:
        return 0
    rows = []
    for f in gj.get("features", []):
        geom = f["geometry"]
        if geom["type"] != "LineString":
            continue
        rows.append((site_id, f["properties"].get("sol"), json.dumps(geom)))
    # Full replace: a traverse is one dataset, so stale segments must not survive a reload.
    with conn.cursor() as cur:
        cur.execute("DELETE FROM traverse_segments WHERE site_id = %s", (site_id,))
        # The MMGIS traverse carries Z (elevation); the column is 2D, so drop it explicitly
        cur.executemany(
            "INSERT INTO traverse_segments (site_id, sol, geom) "
            "VALUES (%s, %s, ST_Force2D(ST_SetSRID(ST_GeomFromGeoJSON(%s), 4326)))",
            rows,
        )
    return len(rows)


def load_images(conn, site_id: int) -> int:
    images = _read_json(SITEPACK / "images.json")
    if not images:
        return 0
    with conn.cursor() as cur:
        for img in images:
            has_pos = img.get("lon") is not None and img.get("lat") is not None
            # The point is NULL when the image could not be joined to a waypoint
            geom_sql = "ST_SetSRID(ST_MakePoint(%s, %s), 4326)" if has_pos else "NULL"
            geom_args = (img["lon"], img["lat"]) if has_pos else ()
            cur.execute(
                f"""
                INSERT INTO images (imageid, site_id, sol, site, drive, camera, geom, mast_az_deg,
                                    mast_el_deg, view_dir_deg, join_method, url_small, url_large,
                                    url_full, date_utc, link, credit)
                VALUES (%s, %s, %s, %s, %s, %s, {geom_sql}, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (imageid) DO UPDATE
                   SET site_id = EXCLUDED.site_id, geom = EXCLUDED.geom,
                       view_dir_deg = EXCLUDED.view_dir_deg, join_method = EXCLUDED.join_method,
                       fetched_at = now()
                """,
                (
                    img["imageid"], site_id, img["sol"], img["site"], img["drive"], img["camera"],
                    *geom_args,
                    img["mast_az_deg"], img["mast_el_deg"], img.get("view_dir_deg"), img.get("join"),
                    img["url_small"], img["url_large"], img["url_full"], img["date_utc"],
                    img["link"], img["credit"],
                ),
            )
    return len(images)


def _latest(pattern: str, directory: Path) -> Path | None:
    files = sorted(directory.glob(pattern))
    return files[-1] if files else None


def load_space_weather(conn, site_id: int) -> int:
    """Store the risk summary and the raw DONKI events (deduplicated by external id)."""
    summary = _read_json(DONKI_RAW / "mars_space_weather.json")
    if not summary:
        return 0
    n = 0
    with conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO space_weather_summaries (site_id, window_start, window_end, risk, payload)
            VALUES (%s, %s, %s, %s, %s)
            """,
            (site_id, summary["window"][0], summary["window"][1], summary["risk"], Jsonb(summary)),
        )
        n += 1
        for kind, id_key, time_key in (
            ("CME", "activityID", "startTime"),
            ("FLR", "flrID", "beginTime"),
            ("SEP", "sepID", "eventTime"),
            ("WSAEnlilSimulations", "simulationID", "modelCompletionTime"),
        ):
            path = _latest(f"{kind.lower()}_*.json", DONKI_RAW)
            if path is None:
                continue
            for ev in json.loads(path.read_text()) or []:
                ext = ev.get(id_key)
                if not ext:
                    continue
                cur.execute(
                    """
                    INSERT INTO space_events (kind, external_id, event_time, payload)
                    VALUES (%s, %s, %s::timestamp AT TIME ZONE 'UTC', %s)
                    ON CONFLICT (kind, external_id) DO UPDATE
                       SET payload = EXCLUDED.payload, fetched_at = now()
                    """,
                    (kind, ext, _ts(ev.get(time_key)), Jsonb(ev)),
                )
                n += 1
    return n


def _ts(value: str | None):
    """DONKI timestamps look like '2026-10-15T02:04Z'. Return None when unparseable."""
    if not value:
        return None
    v = value.rstrip("Z")
    return v if len(v) >= 16 else None


def load_environment(conn, site_id: int) -> int:
    data = _read_json(SITEPACK / "environment_baseline.json")
    if not data:
        return 0
    with conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO environment_baselines (site_id, payload, updated_at) VALUES (%s, %s, now())
            ON CONFLICT (site_id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = now()
            """,
            (site_id, Jsonb(data)),
        )
    return 1


def load_all(conn: psycopg.Connection) -> dict:
    """Run every loader in one transaction. Any error rolls the whole load back."""
    counts: dict[str, int] = {}
    with conn.transaction():
        site_id = upsert_site(conn)
        counts["site"] = 1
        counts["layers"] = load_layers(conn, site_id)
        counts["waypoints"] = load_waypoints(conn, site_id)
        counts["traverse_segments"] = load_traverse(conn, site_id)
        counts["images"] = load_images(conn, site_id)
        counts["space_weather_rows"] = load_space_weather(conn, site_id)
        counts["environment"] = load_environment(conn, site_id)
    log.info("database load complete", extra={"counts": counts})
    return counts
