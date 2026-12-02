"""Input contract: the measured facts of one trip, as computed by the web app from real elevation and imagery
tiles (pipeline_web/src/trip3d). Ranges are checked so a malformed or hostile payload is rejected before it
reaches the rules or the model."""
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Mode(_Strict):
    id: Literal["foot", "rover", "robot"]
    label: str = Field(max_length=60)
    pace_kmh: float = Field(gt=0, le=50)
    hours_per_sol: float = Field(gt=0, le=24.7)
    max_walk_slope_deg: float = Field(gt=0, le=60)
    no_go_slope_deg: float = Field(gt=0, le=90)
    eva_max_hours: float = Field(gt=0, le=24.7)


class Leg(_Strict):
    from_name: str = Field(max_length=80)
    to_name: str = Field(max_length=80)
    km: float = Field(ge=0, le=5000)
    hours: float = Field(ge=0, le=1e6)
    max_slope_deg: float = Field(ge=0, le=90)
    blocked: bool


class Route(_Strict):
    distance_km: float = Field(ge=0, le=5000)
    surface_km: float = Field(ge=0, le=5000)
    climb_m: float = Field(ge=0, le=100_000)
    descent_m: float = Field(ge=0, le=100_000)
    max_slope_deg: float = Field(ge=0, le=90)
    over_soft_share: float = Field(ge=0, le=1)
    moving_hours: float = Field(ge=0, le=1e6)
    sols: float = Field(ge=0, le=1e5)
    moving_dose_usv: float = Field(ge=0, le=1e7)
    legs: list[Leg] = Field(max_length=50)


class DataQuality(_Strict):
    finest_elevation_cell_m: float = Field(gt=0, le=100_000)
    elevation_sources: list[str] = Field(max_length=8)
    imagery_sources: list[str] = Field(max_length=8)
    core_width_km: float = Field(gt=0, le=10_000)


class Schedule(_Strict):
    """Daylight-only timeline computed in the web app (Mars24 sun position, travel only with the sun above 5°)."""
    start_ls: float = Field(ge=0, le=360)
    elapsed_sols: float = Field(ge=0, le=1e5)
    nights_out: int = Field(ge=0, le=100_000)
    stay_hours: float = Field(ge=0, le=1e6)
    wait_hours: float = Field(ge=0, le=1e6)
    daylight_hours: float = Field(ge=0, le=24.7)
    dust_season: bool


class TripFacts(_Strict):
    name: str = Field(default="", max_length=120)
    kind: Literal["planned", "past"]
    notes: str = Field(default="", max_length=1500)
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=360)
    waypoint_count: int = Field(ge=1, le=200)
    mode: Mode
    route: Route
    data: DataQuality
    schedule: Schedule | None = None
