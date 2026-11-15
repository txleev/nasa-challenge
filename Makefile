SITE ?= jezero
PY ?= python

.PHONY: fetch process web test
fetch:   ## download + cache raw data for SITE
	$(PY) -m pipeline.run fetch --site $(SITE)
process: ## build heatmaps/scorecards into data/processed for SITE
	$(PY) -m pipeline.run process --site $(SITE)
web:     ## start the frontend dev server
	cd pipeline_web && npm run dev
test:
	pytest -q

# --- Mars basemap tiles (tiles/, GDAL in Docker) ---
.PHONY: tiles-quickstart tiles-all tiles-serve web-test analysis analysis-setup analysis-test
tiles-quickstart: ## coarse global DEM + Viking via /vsicurl and Trek WMTS (~10 min)
	$(MAKE) -C tiles labels quickstart
	CTX_PLAN_ONLY=1 $(MAKE) -C tiles ctx
tiles-all:        ## full-resolution tiles (tens of GB download, hours)
	$(MAKE) -C tiles all
tiles-serve:      ## serve tiles/out with Range + CORS on :8787
	cd pipeline_web && npm run tiles:serve
analysis-setup:   ## Python venv for the trip analysis server (one-off)
	python3 -m venv .venv && .venv/bin/pip install -q -r pipeline/requirements.txt
analysis:         ## trip analysis server on :8788 (set ANTHROPIC_API_KEY for the AI summary)
	.venv/bin/python -m pipeline.analysis.server
analysis-test:
	.venv/bin/python -m pytest -q pipeline/tests
web-test:
	cd pipeline_web && npx vitest run

# --- Atmosphere + missions (prompt: mars-missions-and-atmosphere) ---
.PHONY: atmo-dust atmo-mcd atmo-marci atmo-mcs atmo-ngims atmo-stations missions
atmo-dust atmo-mcd atmo-marci atmo-mcs atmo-ngims atmo-stations missions:
	$(MAKE) -C tiles $@
