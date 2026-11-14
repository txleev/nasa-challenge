#!/usr/bin/env bash
# Shared helpers for the tile pipeline. Runs inside the mars-tiles Docker image.
set -euo pipefail

RAW=${RAW:-/work/raw}
TMP=${TMP:-/work/tmp}
OUT=${OUT:-/work/out}
mkdir -p "$RAW" "$TMP" "$OUT"

export PROJ_IGNORE_CELESTIAL_BODY=YES
MARS_LONGLAT="+proj=longlat +R=3396190 +no_defs"
GTIFF_CO=(-co TILED=YES -co COMPRESS=DEFLATE -co BIGTIFF=YES)
WARP_PERF=(-multi -wo NUM_THREADS=ALL_CPUS -wm 2048 --config GDAL_CACHEMAX 2048)

log() { printf '\033[1;33m[tiles]\033[0m %s\n' "$*" >&2; }

# download URL DEST — skips if DEST exists, resumes partial files, one file at a time.
download() {
  local url=$1 dest=$2
  if [[ -s "$dest" ]]; then log "have $(basename "$dest")"; return 0; fi
  log "downloading $url"
  curl -fsSL --retry 2 --retry-delay 5 --connect-timeout 20 -C - ${CURL_EXTRA:-} -o "$dest.part" "$url"
  mv "$dest.part" "$dest"
}

# to_merc SRC OUT [extra gdalwarp args for step 1...]
# 1) Mars projected/geographic -> Mars lon/lat degrees
# 2) relabel as WGS84 (metadata only)
# 3) -> EPSG:3857 clipped to Mercator limits
to_merc() {
  local src=$1 out=$2; shift 2
  local geo="$TMP/$(basename "${out%.tif}")_geo.tif"
  if [[ -s "$out" ]]; then log "have $(basename "$out")"; return 0; fi
  log "step 1: $src -> Mars lon/lat"
  local gte=(); [[ "${MERC_CLIP:-1}" == 1 ]] && gte=(-te -180 -90 180 90)
  gdalwarp -overwrite -t_srs "$MARS_LONGLAT" "${gte[@]}" "$@" "${WARP_PERF[@]}" "${GTIFF_CO[@]}" "$src" "$geo"
  gdalinfo "$geo" | grep -E "Upper Left|Lower Right" >&2
  log "step 2: relabel as EPSG:4326"
  gdal_edit.py -a_srs EPSG:4326 "$geo"
  log "step 3: -> EPSG:3857"
  # Global layers are clipped to the Mercator limits; regional ones (MERC_CLIP=0) keep their own extent.
  local clip=(); [[ "${MERC_CLIP:-1}" == 1 ]] && clip=(-te -180 -85.0511 180 85.0511 -te_srs EPSG:4326)
  local tr=(); [[ -n "${MERC_TR:-}" ]] && tr=(-tr "$MERC_TR" "$MERC_TR" -tap)
  gdalwarp -overwrite -t_srs EPSG:3857 "${clip[@]}" "${tr[@]}" \
    -r "${RESAMPLE:-bilinear}" "${WARP_PERF[@]}" "${GTIFF_CO[@]}" "$geo" "$out"
  rm -f "$geo"
}

# dem_tiles MERC_TIF NAME MAXZ [id:region_merc.tif:zmin:zmax ...]
# Terrain-RGB (mapbox encoding, 512 px, 1.6 m steps) PMTiles via scripts/demtiles.py (GDAL + numpy).
dem_tiles() {
  local merc=$1 name=$2 maxz=$3; shift 3
  [[ -s "$OUT/$name.pmtiles" ]] && { log "have $name.pmtiles"; return 0; }
  for f in "$merc" $(printf '%s\n' "$@" | cut -d: -f2 | tr '+' '\n' | sort -u); do
    [[ -s "$f.ovr" ]] || gdaladdo -q -ro -r average --config COMPRESS_OVERVIEW DEFLATE "$f" 2 4 8 16 32 64 128 256
  done
  local regs=(); for r in "$@"; do regs+=(--region "$r"); done
  /usr/bin/python3 /work/scripts/demtiles.py "$TMP/$name.mbtiles" --global "$merc" --gmax "$maxz" "${regs[@]}"
  pmtiles convert "$TMP/$name.mbtiles" "$OUT/$name.pmtiles"
  rm -f "$TMP/$name.mbtiles"
}

# image_tiles MERC_TIF NAME [OVERVIEW_FACTORS] — WebP raster PMTiles; native zoom chosen by GDAL from resolution
image_tiles() {
  local merc=$1 name=$2 levels=${3:-"2 4 8 16 32 64 128 256"}
  [[ -s "$OUT/$name.pmtiles" ]] && { log "have $name.pmtiles"; return 0; }
  rm -f "$TMP/$name.mbtiles"
  gdal_translate -of MBTILES -co TILE_FORMAT=WEBP -co QUALITY=85 -co RESAMPLING=BILINEAR \
    ${MBT_EXTRA:-} "$merc" "$TMP/$name.mbtiles"
  gdaladdo -r average "$TMP/$name.mbtiles" $levels
  pmtiles convert "$TMP/$name.mbtiles" "$OUT/$name.pmtiles"
  rm -f "$TMP/$name.mbtiles"
}

# hrsc_regions — dem_tiles region args: HRSC 50 m (hrsc.py) from global max+1 to z10, then HiRISE 1 m DTMs
# (hidtm.py) at z11-15 in focus boxes, stacked on that region's HRSC so partly covered tiles stay 50 m, not 2 km.
# Zoom ranges never overlap, so no tile is written twice.
hrsc_regions() {
  for f in "$TMP"/hrsc-*_merc.tif; do
    [[ -s "$f" ]] || continue
    local id=$(basename "$f" _merc.tif); echo "${id#hrsc-}:$f:auto:10"
  done
  for f in "$TMP"/hidtm-*_merc.tif; do
    [[ -s "$f" ]] || continue
    local id=$(basename "$f" _merc.tif); id=${id#hidtm-}
    local base="$TMP/hrsc-${id}_merc.tif"
    if [[ -s "$base" ]]; then echo "hidtm-$id:$base+$f:11:15"; else echo "hidtm-$id:$f:11:15"; fi
  done
}
