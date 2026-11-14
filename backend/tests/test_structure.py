"""Structure and configuration: the project wiring is intact."""
import json

import yaml

from pipeline.config_util import CONFIG_PATH, ROOT, load_config
from pipeline.sources import DEFAULT_SOURCES, REGISTRY


def test_config_has_required_sections():
    cfg = load_config()
    for key in ("site", "sources", "suit", "trek_layers", "donki"):
        assert key in cfg, f"missing config section: {key}"
    assert set(cfg["site"]["bbox"]) == {"lat_min", "lat_max", "lon_min", "lon_max"}


def test_bbox_is_inside_dem_extent():
    """The HiRISE DTM covers lat 18.31-18.67, lon 77.20-77.56 (see docs)."""
    b = load_config()["site"]["bbox"]
    assert 18.31 <= b["lat_min"] < b["lat_max"] <= 18.67
    assert 77.20 <= b["lon_min"] < b["lon_max"] <= 77.56


def test_config_path_points_into_backend():
    assert CONFIG_PATH.exists()
    # ROOT is the backend project root (/app in the container, backend/ locally)
    assert (ROOT / "pyproject.toml").exists()
    yaml.safe_load(CONFIG_PATH.read_text())  # parses


def test_every_source_has_name_and_description():
    for name, cls in REGISTRY.items():
        assert cls.name == name, f"registry key {name} != class name {cls.name}"
        assert cls.description, f"{name} has no description"


def test_default_sources_exclude_opt_in():
    assert "usgs" in REGISTRY
    assert "usgs" not in DEFAULT_SOURCES  # 790 MB download must be explicit
    assert "donki" in DEFAULT_SOURCES


def test_environment_baseline_is_valid_json_with_verified_flags():
    data = json.loads((ROOT / "config" / "environment_baseline.json").read_text())
    assert data["reference"]["verified"] is False
    assert data["radiation"]["gcr_surface_absorbed_mgy_day"]["verified"] is False


def test_migrations_are_present_and_ordered():
    files = sorted((ROOT / "db" / "migrations").glob("*.sql"))
    assert files, "no migrations"
    assert files[0].name.startswith("001_")
