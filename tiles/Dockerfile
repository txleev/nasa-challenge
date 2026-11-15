# Tile toolchain: GDAL 3.10 (+ numpy, system python) + pmtiles CLI
FROM ghcr.io/osgeo/gdal:ubuntu-small-3.10.3
RUN apt-get update && apt-get install -y --no-install-recommends python3-pip python3-venv curl ca-certificates unzip make \
 && rm -rf /var/lib/apt/lists/*
# netCDF4 (with OPeNDAP): atmosphere grids (Montabone dust climatology, MACDA reanalysis). Pinned.
RUN pip3 install --no-cache-dir --break-system-packages netCDF4==1.7.2
RUN curl -sL https://github.com/protomaps/go-pmtiles/releases/download/v1.31.2/go-pmtiles_1.31.2_Linux_x86_64.tar.gz \
  | tar -xz -C /usr/local/bin pmtiles
ENV PROJ_IGNORE_CELESTIAL_BODY=YES GDAL_HTTP_TIMEOUT=20 GDAL_HTTP_MAX_RETRY=2 GDAL_HTTP_RETRY_DELAY=3
WORKDIR /work
