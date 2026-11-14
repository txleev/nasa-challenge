#!/usr/bin/env bash
# Coarse low-zoom prototype straight from the remote USGS GeoTIFFs (no 11-12 GB downloads).
#  dem-qs.pmtiles    : ~2 km DEM, terrain-RGB z0-6   (reads DEM's internal overviews)
#  viking-qs.pmtiles : ~1.3 km colour, WebP z0-6. Read through Trek WMTS (same Viking MDIM 2.1 mosaic, has
#                      overviews); the USGS GeoTIFF has none, so a /vsicurl subsample would pull ~600 MB.
source "$(dirname "$0")/common.sh"
DEM_URL=/vsicurl/https://planetarymaps.usgs.gov/mosaic/Mars/HRSC_MOLA_Blend/Mars_HRSC_MOLA_BlendDEM_Global_200mp_v2.tif
VIK_URL="WMTS:https://trek.nasa.gov/tiles/Mars/EQ/Mars_Viking_MDIM21_ClrMosaic_global_232m/1.0.0/WMTSCapabilities.xml"
QS_DEG=${QS_DEG:-0.0333}          # ~2 km on Mars
VIK_W=${VIK_W:-16384}             # columns read from Viking

# DEM: geographic source; warp picks an overview level automatically
to_merc "$DEM_URL" "$TMP/dem-qs_merc.tif" -tr "$QS_DEG" "$QS_DEG" -r average -srcnodata -32768 -dstnodata -32768
dem_tiles "$TMP/dem-qs_merc.tif" dem-qs 6 $(hrsc_regions)

# Viking: subsample rows/cols first (nearest = only the rows needed are fetched)
if [[ ! -s "$TMP/viking-qs_src.tif" ]]; then
  log "reading Viking via Trek WMTS at ${VIK_W}px wide"
  gdal_translate -outsize "$VIK_W" 0 -r average -b 1 -b 2 -b 3 \
    "${GTIFF_CO[@]}" "$VIK_URL" "$TMP/viking-qs_src.tif"
fi
to_merc "$TMP/viking-qs_src.tif" "$TMP/viking-qs_merc.tif" -r bilinear -dstalpha
image_tiles "$TMP/viking-qs_merc.tif" viking-qs

ls -lh "$OUT"/*-qs.pmtiles
