"""Database integration: migrations, loaders, run log. Needs DATABASE_URL (see docker-compose.yml)."""
import json

import pytest

from app import db
from pipeline import load_db
from pipeline.run import RunRecorder
from pipeline.sources.m2020_images import join_to_waypoints, normalize_image
from tests.conftest import load_fixture

pytestmark = pytest.mark.db


@pytest.fixture
def sitepack(tmp_path, monkeypatch, fixtures_dir):
    """Build a tiny sitepack + DONKI raw folder in tmp and point the loader at it."""
    sp = tmp_path / "sitepack"
    donki = tmp_path / "donki"
    sp.mkdir()
    donki.mkdir()
    monkeypatch.setattr(load_db, "SITEPACK", sp)
    monkeypatch.setattr(load_db, "DONKI_RAW", donki)

    wp = {
        "count": 2,
        "waypoints": [
            {"sol": 2022, "site": 93, "drive": 0, "lat": 18.4356, "lon": 77.2332, "elev_geoid_m": -1936.4,
             "yaw_deg": 94.0, "roll_deg": 5.6, "pitch_deg": 4.7, "tilt_deg": 7.3, "dist_m": 22.0,
             "final": True},
            {"sol": 2030, "site": 93, "drive": 10, "lat": 18.45, "lon": 77.30, "elev_geoid_m": -2000.0,
             "yaw_deg": 45.0, "roll_deg": 0, "pitch_deg": 0, "tilt_deg": 1, "dist_m": 10.0, "final": False},
        ],
    }
    (sp / "waypoints.json").write_text(json.dumps(wp))
    traverse = {"type": "FeatureCollection", "features": [
        # 3D coordinates on purpose: the real MMGIS traverse carries elevation (Z)
        {"type": "Feature", "properties": {"sol": 2022},
         "geometry": {"type": "LineString", "coordinates": [[77.22, 18.42, -2000.0], [77.23, 18.43, -1990.0]]}},
        {"type": "Feature", "properties": {"sol": 2030},
         "geometry": {"type": "LineString", "coordinates": [[77.30, 18.44, -1980.0], [77.31, 18.45, -1970.0]]}},
    ]}
    (sp / "traverse.geojson").write_text(json.dumps(traverse))

    raw_imgs = load_fixture("m2020_images_sample.json")["images"]
    waypoints = [{"site": w["site"], "drive": w["drive"], "sol": w["sol"], "lat": w["lat"],
                  "lon": w["lon"], "yaw": w["yaw_deg"]} for w in wp["waypoints"]]
    images = join_to_waypoints([normalize_image(i) for i in raw_imgs], waypoints)
    images.append({**normalize_image({"imageid": "no-join", "sol": 1, "site": 1, "drive": 1}), "join": None})
    (sp / "images.json").write_text(json.dumps(images, default=str))

    manifest = {"layers": [{"id": "slope", "title": "Slope", "kind": "raster", "file": "derived/slope_deg.tif",
                            "units": "deg", "crs": "ESRI:103885", "res_m": 2.0, "width": 10, "height": 10,
                            "bounds_projected": [0, 0, 1, 1]}]}
    (sp / "manifest.json").write_text(json.dumps(manifest))
    (sp / "environment_baseline.json").write_text(json.dumps({"reference": {"verified": False}}))

    # DONKI raw: summary + one file per event type (fixtures copied)
    (donki / "mars_space_weather.json").write_text(json.dumps(
        {"window": ["2026-10-15", "2026-11-14"], "risk": "CAUTION", "mars_cme_arrivals": [], "x_class_flares": []}))
    (donki / "cme_2026-10-15_2026-11-14.json").write_text((fixtures_dir / "donki_cme_sample.json").read_text())
    (donki / "flr_2026-10-15_2026-11-14.json").write_text((fixtures_dir / "donki_flr_sample.json").read_text())
    (donki / "sep_2026-10-15_2026-11-14.json").write_text("[]")
    (donki / "wsaenlilsimulations_2026-10-15_2026-11-14.json").write_text(
        (fixtures_dir / "donki_wsa_sample.json").read_text())
    return sp


def _count(conn, table):
    with conn.cursor() as cur:
        cur.execute(f"SELECT count(*) FROM {table}")
        return cur.fetchone()[0]


def test_migrations_are_idempotent(pg):
    assert db.migrate(pg) == []  # fixture already applied them
    with pg.cursor() as cur:
        cur.execute("SELECT count(*) FROM schema_migrations")
        assert cur.fetchone()[0] >= 1


def test_postgis_available(pg):
    with pg.cursor() as cur:
        cur.execute("SELECT PostGIS_Version()")
        assert cur.fetchone()[0]


def test_full_load_populates_tables(pg, sitepack):
    counts = load_db.load_all(pg)
    assert counts["site"] == 1
    assert counts["waypoints"] == 2
    assert counts["traverse_segments"] == 2
    assert counts["images"] == 4
    assert counts["layers"] == 1
    assert counts["environment"] == 1
    assert _count(pg, "space_weather_summaries") == 1
    assert _count(pg, "space_events") > 0


def test_reload_is_idempotent(pg, sitepack):
    load_db.load_all(pg)
    before = {t: _count(pg, t) for t in ("sites", "waypoints", "traverse_segments", "images",
                                          "layers", "space_events", "environment_baselines")}
    load_db.load_all(pg)
    after = {t: _count(pg, t) for t in before}
    # Summaries are a history table, so they grow; everything else must stay put
    assert before == after


def test_site_bbox_is_a_polygon_in_wgs84(pg, sitepack):
    load_db.load_all(pg)
    with pg.cursor() as cur:
        cur.execute("SELECT ST_GeometryType(bbox), ST_SRID(bbox), ST_XMin(bbox) FROM sites")
        gtype, srid, xmin = cur.fetchone()
    assert gtype == "ST_Polygon" and srid == 4326 and 77.0 < xmin < 78.0


def test_images_without_join_have_null_geometry(pg, sitepack):
    load_db.load_all(pg)
    with pg.cursor() as cur:
        cur.execute("SELECT count(*) FROM images WHERE geom IS NULL")
        assert cur.fetchone()[0] == 1


def test_space_events_are_keyed_by_external_id(pg, sitepack):
    load_db.load_all(pg)
    with pg.cursor() as cur:
        cur.execute("SELECT kind, count(*) FROM space_events GROUP BY kind ORDER BY kind")
        kinds = dict(cur.fetchall())
    assert kinds.get("CME") == 2
    assert kinds.get("FLR") == 3


def test_run_recorder_logs_run_and_events(pg):
    rec = RunRecorder(pg, ["fetch", "load"])
    rec.event("donki", "INFO", "ok", {"seconds": 1.2})
    rec.event("load", "ERROR", "boom", {"error_type": "X"})
    rec.failed = 1
    rec.finish("partial")
    with pg.cursor() as cur:
        cur.execute("SELECT status, stages FROM pipeline_runs WHERE id = %s", (rec.run_id,))
        status, stages = cur.fetchone()
        cur.execute("SELECT step, level FROM pipeline_events WHERE run_id = %s ORDER BY id", (rec.run_id,))
        events = cur.fetchall()
    assert status == "partial"
    assert stages == ["fetch", "load"]
    assert events == [("donki", "INFO"), ("load", "ERROR")]


def test_bad_status_is_rejected_by_check_constraint(pg):
    import psycopg

    with pg.cursor() as cur:
        cur.execute("INSERT INTO pipeline_runs (stages) VALUES (ARRAY['fetch']) RETURNING id")
        run_id = cur.fetchone()[0]
    with pytest.raises(psycopg.errors.CheckViolation):
        with pg.cursor() as cur:
            cur.execute("UPDATE pipeline_runs SET status = 'bogus' WHERE id = %s", (run_id,))


def test_success_with_warnings_status_is_accepted(pg):
    """Migration 002 added this status; before it, warnings were recorded as success."""
    with pg.cursor() as cur:
        cur.execute("INSERT INTO pipeline_runs (stages, status) VALUES (ARRAY['fetch'], 'success_with_warnings') RETURNING status")
        assert cur.fetchone()[0] == "success_with_warnings"
