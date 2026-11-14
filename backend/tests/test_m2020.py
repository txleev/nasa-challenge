"""Perseverance images: normalisation, waypoint join, view direction, track validation."""
from pipeline.sources.m2020_images import join_to_waypoints, normalize_image
from pipeline.sources.curiosity_path import validate_path
from tests.conftest import load_fixture


def test_normalize_image_flattens_feed_record():
    raw = load_fixture("m2020_images_sample.json")["images"][0]
    rec = normalize_image(raw)
    assert rec["imageid"] == raw["imageid"]
    assert isinstance(rec["site"], int) and isinstance(rec["drive"], int)  # feed gives drive as "0"
    assert rec["url_large"].endswith(".jpg")
    assert rec["mast_az_deg"] is not None


def test_normalize_image_tolerates_missing_fields():
    rec = normalize_image({"imageid": "x", "sol": 1})
    assert rec["site"] is None and rec["url_large"] is None and rec["mast_el_deg"] is None


WAYPOINTS = [
    {"site": 93, "drive": 0, "sol": 2022, "lat": 18.43, "lon": 77.23, "yaw": 90.0},
    {"site": 93, "drive": 10, "sol": 2030, "lat": 18.45, "lon": 77.30, "yaw": 45.0},
]


def test_join_by_site_and_drive_and_computes_view_direction():
    imgs = [{"imageid": "a", "site": 93, "drive": 10, "sol": 2099, "mast_az_deg": 30.0}]
    (out,) = join_to_waypoints(imgs, WAYPOINTS)
    assert out["join"] == "site_drive"
    assert out["lat"] == 18.45 and out["lon"] == 77.30
    assert out["view_dir_deg"] == 75.0  # yaw 45 + mastAz 30


def test_join_falls_back_to_nearest_sol():
    imgs = [{"imageid": "b", "site": 99, "drive": 1, "sol": 2025, "mast_az_deg": None}]
    (out,) = join_to_waypoints(imgs, WAYPOINTS)
    assert out["join"] == "nearest_sol"
    assert out["sol"] == 2025 and out["lat"] in (18.43, 18.45)


def test_join_without_waypoints_leaves_position_empty():
    imgs = [{"imageid": "c", "site": 1, "drive": 1, "sol": 1, "mast_az_deg": 0.0}]
    (out,) = join_to_waypoints(imgs, [])
    assert out["join"] is None and "lat" not in out


def test_view_direction_wraps_at_360():
    imgs = [{"imageid": "d", "site": 93, "drive": 0, "sol": 1, "mast_az_deg": 200.0}]
    (out,) = join_to_waypoints(imgs, WAYPOINTS)
    assert out["view_dir_deg"] == (90.0 + 200.0) % 360


def test_validate_path_accepts_single_linestring():
    gj = {"features": [{"geometry": {"type": "LineString", "coordinates": [[77.2, 18.4], [77.3, 18.45]]}}]}
    assert validate_path(gj) == {"points": 2}


def test_validate_path_rejects_bad_geometry():
    point = {"features": [{"geometry": {"type": "Point", "coordinates": [77.2, 18.4]}}]}
    too_short = {"features": [{"geometry": {"type": "LineString", "coordinates": [[77.2, 18.4]]}}]}
    out_of_range = {"features": [{"geometry": {"type": "LineString", "coordinates": [[77.2, 95.0], [77.3, 18.4]]}}]}
    for bad in (point, too_short, out_of_range, {"features": []}):
        try:
            validate_path(bad)
        except ValueError:
            continue
        raise AssertionError(f"accepted bad path: {bad}")
