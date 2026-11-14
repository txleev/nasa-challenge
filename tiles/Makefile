# Mars static tile pipeline. Everything runs inside the mars-tiles Docker image.
# Outputs: tiles/out/*.pmtiles (git-ignored), web/public/data/*.json|geojson (small, committed)
# Raw downloads cache: data/raw/tiles/ (git-ignored)
ROOT    := $(abspath $(CURDIR)/..)
RAWDIR  := $(ROOT)/data/raw/tiles
CTX_CA_BUNDLE ?= $(if $(wildcard certs/ctx-ca.pem),/work/certs/ctx-ca.pem,)
export CTX_CA_BUNDLE
DOCKER  := docker run --rm -u $(shell id -u):$(shell id -g) -e HOME=/tmp -e CTX_CA_BUNDLE -e CTX_PLAN_ONLY \
           -v $(CURDIR):/work -v $(RAWDIR):/work/raw -v $(ROOT)/web/public/data:/work/webdata \
           -w /work mars-tiles

.PHONY: image quickstart dem viking ctx hrsc hidtm hirise labels all sizes clean-tmp
image:
	@mkdir -p $(RAWDIR) out tmp $(ROOT)/web/public/data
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

labels: image       ## IAU nomenclature -> web/public/data/nomenclature.geojson
	$(DOCKER) bash scripts/labels.sh

all: labels hrsc hidtm quickstart dem viking ctx hirise sizes

sizes:
	@du -h out/*.pmtiles ../web/public/data/* 2>/dev/null || true

clean-tmp:
	rm -rf tmp/*
