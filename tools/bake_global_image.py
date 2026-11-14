"""Bake the globe picture: stitch NASA Trek zoom 4 tiles (Viking MDIM 2.1 colour mosaic) into one 8192 x 4096 JPEG.

    .venv/bin/python -I tools/bake_global_image.py

Writes web/public/mars-8k.jpg. Tiles are cached in tools/cache/trek_z4/, so a second run needs no network.
"""

import http.client
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image

BASE = "https://trek.nasa.gov/tiles/Mars/EQ/Mars_Viking_MDIM21_ClrMosaic_global_232m/1.0.0//default/default028mm"
TILE_SIZE = 256
ZOOM = 4
ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "web" / "public" / "mars-8k.jpg"


def grid_size(z: int) -> tuple[int, int]:
    """(columns, rows) of the Trek tile matrix at zoom z: 2 x 1 at zoom 0, doubling each level."""
    return 2 * 2**z, 2**z


def cache_dir(zoom: int) -> Path:
    return ROOT / "tools" / "cache" / f"trek_z{zoom}"


def tile_url(z: int, row: int, col: int) -> str:
    return f"{BASE}/{z}/{row}/{col}.jpg"


def stitch(tiles: dict[tuple[int, int], Image.Image], columns: int, rows: int, tile_size: int) -> Image.Image:
    """Tiles are keyed by (row, col); row 0 is the northern edge and col 0 the western."""
    image = Image.new("RGB", (columns * tile_size, rows * tile_size))
    for row in range(rows):
        for col in range(columns):
            tile = tiles.get((row, col))
            if tile is None:
                raise ValueError(f"missing tile row {row}, column {col}")
            if tile.size != (tile_size, tile_size):
                raise ValueError(f"tile row {row}, column {col} is {tile.size}, expected {tile_size} square")
            image.paste(tile.convert("RGB"), (col * tile_size, row * tile_size))
    return image


def fetch(row: int, col: int, zoom: int = ZOOM) -> Path:
    """Download one tile into the cache (once) and return its path."""
    path = cache_dir(zoom) / f"{row}_{col}.jpg"
    if path.exists():
        return path
    path.parent.mkdir(parents=True, exist_ok=True)
    for attempt in range(8):
        try:
            with urllib.request.urlopen(tile_url(zoom, row, col), timeout=60) as response:
                data = response.read()
            path.write_bytes(data)
            return path
        except (OSError, http.client.HTTPException) as error:
            if attempt == 7:
                raise RuntimeError(f"tile row {row}, column {col} failed: {error}") from error
            time.sleep(2 * (attempt + 1))
    raise AssertionError("unreachable")


def main() -> None:
    columns, rows = grid_size(ZOOM)
    wanted = [(row, col) for row in range(rows) for col in range(columns)]
    with ThreadPoolExecutor(max_workers=3) as pool:
        paths = list(pool.map(lambda rc: fetch(*rc), wanted))
    tiles = {rc: Image.open(path) for rc, path in zip(wanted, paths)}
    image = stitch(tiles, columns, rows, TILE_SIZE)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    image.save(OUT, "JPEG", quality=88, optimize=True, progressive=True)
    print(f"wrote {OUT.relative_to(ROOT)}: {image.size[0]}x{image.size[1]}, {OUT.stat().st_size / 1e6:.1f} MB", file=sys.stderr)


if __name__ == "__main__":
    main()
