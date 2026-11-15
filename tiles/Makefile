# Mars static tile pipeline. Everything runs inside the mars-tiles Docker image.
# Outputs: tiles/out/*.pmtiles (git-ignored), pipeline_web/public/data/*.json|geojson (small, committed)
# Raw downloads cache: data/raw/tiles/ (git-ignored)
ROOT    := $(abspath $(CURDIR)/..)
RAWDIR  := $(ROOT)/data/raw/tiles
CTX_CA_BUNDLE ?= $(if $(wildcard certs/ctx-ca.pem),/work/certs/ctx-ca.pem,)
export CTX_CA_BUNDLE
DOCKER  := docker run --rm -u $(shell id -u):$(shell id -g) -e HOME=/tmp -e CTX_CA_BUNDLE -e CTX_PLAN_ONLY -e DUST_YEARS -e DUST_STEP -e REGION -e MACDA_VARS -e MCS_DAYS -e MCS_EVERY -e NGIMS_MONTHS -e NGIMS_EVERY -e STATION_STEP -e STATIONS \
           -v $(CURDIR):/work -v $(RAWDIR):/work/raw -v $(ROOT)/pipeline_web/public/data:/work/webdata \
           -v $(ROOT)/data/processed:/work/processed -w /work mars-tiles

.PHONY: image quickstart dem viking ctx hrsc hidtm hirise labels layers atmo-dust atmo-mcd atmo-marci atmo-mcs atmo-ngims atmo-stations missions all sizes clean-tmp
image:
	@mkdir -p $(RAWDIR) out tmp $(ROOT)/pipeline_web/public/data $(ROOT)/data/processed
	docker build -q -t mars-tiles .

quickstart: image   ## coarse z0-6 prototype via /vsicurl (no big downloads)
	$(DOCKER) bash scripts/quickstart.sh

dem: image          ## HRSC/MOLA blend 200 m -> dem.pmtiles (terrain-RGB z0-9)
	$(DOCKER) bash scripts/dem.sh

viking: image       ## Viking MDIM 2.1 colour 232 m -> viking.pmtiles (WebP z0-8)
	$(DOCKER) bash scripts/viking.sh

ctx: image          ## Murray Lab CTX 5 m, regions.json only -> ctx-<id>.pmtiles z9-14
	$(DOCKER) python3 -I scripts/ctx.py

hrsc: image         ## HRSC 50 m terrain per region (DLR HMC-30 mosaic or PDS DA4 strips) -> tmp/hrsc-<id>_merc.tif
	$(DOCKER) /usr/bin/python3 -I scripts/hrsc.py

hidtm: image        ## HiRISE 1 m DTMs per region focus box -> tmp/hidtm-<id>_merc.tif (feeds dem/quickstart as z11-15 tiles)
	$(DOCKER) /usr/bin/python3 -I scripts/hidtm.py

hirise: image       ## HiRISE 25 cm RED per region focus -> hirise-<id>.pmtiles z13-18 (needs ctx run first for regions.generated.json)
	$(DOCKER) /usr/bin/python3 -I scripts/hirise.py

layers: image       ## mission heatmaps (slope per region, modelled radiation) -> data/processed, copied to pipeline_web/public/data/processed
	$(DOCKER) /usr/bin/python3 -I scripts/layers.py
	mkdir -p $(ROOT)/pipeline_web/public/data/processed && cp -r $(ROOT)/data/processed/. $(ROOT)/pipeline_web/public/data/processed/

atmo-dust: image    ## Montabone dust climatology -> pipeline_web/public/data/atmo/dust/MY{yy}/sol{nnn}.bin (DUST_YEARS, DUST_STEP)
	$(DOCKER) /usr/bin/python3 -I scripts/atmo_dust.py

atmo-mcd: image     ## climate grids by season x local time (MACDA reanalysis now; MCD when available) -> pipeline_web/public/data/atmo/mcd/
	$(DOCKER) /usr/bin/python3 -I scripts/atmo_macda.py

atmo-marci: image   ## MRO MARCI daily weather maps listed in marci_days.json -> out/atmo/marci/{date}.pmtiles
	$(DOCKER) /usr/bin/python3 -I scripts/atmo_marci.py

atmo-mcs: image     ## MRO MCS temperature/dust/ice profiles (MCS_DAYS) -> pipeline_web/public/data/atmo/mcs/
	$(DOCKER) /usr/bin/python3 -I scripts/atmo_mcs.py

atmo-ngims: image   ## MAVEN NGIMS upper-atmosphere passes (NGIMS_MONTHS) -> pipeline_web/public/data/atmo/ngims/
	$(DOCKER) /usr/bin/python3 -I scripts/atmo_ngims.py

atmo-stations: image ## REMS / MEDA / InSight daily weather (STATION_STEP) -> pipeline_web/public/data/atmo/stations/
	$(DOCKER) /usr/bin/python3 -I scripts/atmo_stations.py

missions: image     ## validate pipeline_web/public/data/missions.json, write pipeline_web/public/data/missions/landers.geojson
	$(DOCKER) /usr/bin/python3 -I scripts/missions.py

labels: image       ## IAU nomenclature -> pipeline_web/public/data/nomenclature.geojson
	$(DOCKER) bash scripts/labels.sh

all: labels hrsc hidtm quickstart dem viking ctx hirise sizes

sizes:
	@du -h out/*.pmtiles ../pipeline_web/public/data/* 2>/dev/null || true

clean-tmp:
	rm -rf tmp/*
