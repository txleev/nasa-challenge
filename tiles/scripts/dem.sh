#!/usr/bin/env bash
# Full-resolution global DEM: MOLA-HRSC blend 200 m (USGS, ~11 GB) -> out/dem.pmtiles (terrain-RGB 512 px, z0-8)
source "$(dirname "$0")/common.sh"
URL=https://planetarymaps.usgs.gov/mosaic/Mars/HRSC_MOLA_Blend/Mars_HRSC_MOLA_BlendDEM_Global_200mp_v2.tif
SRC="$RAW/Mars_HRSC_MOLA_BlendDEM_Global_200mp_v2.tif"

download "$URL" "$SRC"
# rio-rgbify writes 512 px tiles: z8@512 px = 306 m/px Earth-frame; 200 m Mars = ~376 m Earth-frame, so z8 is native.
to_merc "$SRC" "$TMP/dem_merc.tif" -r bilinear -srcnodata -32768 -dstnodata -32768
dem_tiles "$TMP/dem_merc.tif" dem 8 $(hrsc_regions)
ls -lh "$OUT/dem.pmtiles"
