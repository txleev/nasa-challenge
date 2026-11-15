#!/usr/bin/env bash
# IAU/USGS Gazetteer of Planetary Nomenclature (Mars center points) -> pipeline_web/public/data/nomenclature.geojson
source "$(dirname "$0")/common.sh"
URL=https://planetarynames.wr.usgs.gov/shapefiles/MARS_nomenclature_center_pts.zip
ZIP="$RAW/MARS_nomenclature_center_pts.zip"
DEST=/work/webdata/nomenclature.geojson

download "$URL" "$ZIP"
mkdir -p "$TMP/nomen" && unzip -oq "$ZIP" -d "$TMP/nomen"
SHP=$(find "$TMP/nomen" -name '*.shp' | head -1)
LAYER=$(basename "$SHP" .shp)
ogrinfo -so "$SHP" "$LAYER" | grep -E "^(clean_name|name|type|diameter|link|approval|center_lon|center_lat|Feature Count).*" >&2 || true

# Keep approved names only; lon normalised to -180..180; 4-decimal coordinates keep the file small.
ogr2ogr -f GeoJSON "$DEST" "$SHP" -lco COORDINATE_PRECISION=4 -lco RFC7946=NO \
  -dialect SQLITE -sql "
  SELECT clean_name AS name, type, CAST(diameter AS REAL) AS diameter_km, link,
         MakePoint(CASE WHEN center_lon > 180 THEN center_lon - 360 ELSE center_lon END, center_lat) AS geometry
  FROM \"$LAYER\"
  WHERE approval LIKE 'Adopted%' OR approval IS NULL"
log "features: $(grep -o '"type": "Feature"' "$DEST" | wc -l)  size: $(du -h "$DEST" | cut -f1)"
