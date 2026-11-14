#!/usr/bin/env bash
# Full-resolution global colour: Viking MDIM 2.1 colorized 232 m (USGS, ~12 GB) -> out/viking.pmtiles (WebP z0-8)
source "$(dirname "$0")/common.sh"
URL=https://planetarymaps.usgs.gov/mosaic/Mars_Viking_MDIM21_ClrMosaic_global_232m.tif
SRC="$RAW/Mars_Viking_MDIM21_ClrMosaic_global_232m.tif"

download "$URL" "$SRC"
# Fix the Mercator output to exactly z8 (256 * 2^8 px across the world) so tiles align.
WORLD=20037508.342789244
to_merc "$SRC" "$TMP/viking_merc.tif" -r bilinear -dstalpha
if [[ ! -s "$TMP/viking_z8.tif" ]]; then
  gdalwarp -overwrite -ts 65536 0 -r average "${WARP_PERF[@]}" "${GTIFF_CO[@]}" "$TMP/viking_merc.tif" "$TMP/viking_z8.tif"
fi
image_tiles "$TMP/viking_z8.tif" viking
ls -lh "$OUT/viking.pmtiles"
