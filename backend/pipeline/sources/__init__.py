"""Source registry: name -> class.

Order is the default run order. `default_enabled = False` means the source runs only
when named explicitly with --only (for example the 790 MB geology download).
"""
from pipeline.sources.curiosity_path import CuriosityPath
from pipeline.sources.dem import DEM
from pipeline.sources.donki import DONKI
from pipeline.sources.environment import Environment
from pipeline.sources.m2020_images import M2020Images
from pipeline.sources.m2020_track import M2020Track
from pipeline.sources.trek import TrekWMTS
from pipeline.sources.usgs import USGSGeology
from pipeline.sources.worldview import Worldview

REGISTRY = {
    "dem": DEM,
    "m2020_track": M2020Track,
    "m2020_images": M2020Images,
    "trek": TrekWMTS,
    "donki": DONKI,
    "environment": Environment,
    "curiosity_path": CuriosityPath,
    "worldview": Worldview,
    "usgs": USGSGeology,
}

DEFAULT_SOURCES = [name for name, cls in REGISTRY.items() if getattr(cls, "default_enabled", True)]
