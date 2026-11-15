---
name: data-contract
description: JSON schemas for every file in data/processed/ consumed by pipeline_web/. Read before writing or reading any pipeline output. The ONLY shared interface; change only with the team's agreement.
---
# Data contract (all under `data/processed/`; lon -180..180, lat planetocentric)
Common: `confidence` ∈ "High" | "Medium" | "Low"; every number has a `unit` + `source`. Per-site files live under `<site>/`.

## layers.json — `{ "layers": [Layer] }`
```json
{"id":"slope_jezero","title":"Slope","description":"How steep the ground is; steeper = harder to walk and land.",
 "kind":"heatmap|tiles|vector","site":"jezero","units":"deg",
 "legend":{"palette":"viridis","stops":[{"value":0,"color":"#440154","label":"flat"},{"value":30,"color":"#fde725","label":"too steep"}]},
 "source":"USGS Astrogeology, MOLA","confidence":"Medium","confidence_reason":"463 m/px; misses boulders",
 "png":"jezero/slope.png","bounds":[[18.0,77.0],[19.0,78.0]],
 "tile_url":null,"geojson":null,"default_visible":true}
```
Exactly one of png+bounds / tile_url / geojson is set. `site` null for global layers. At most 5 `default_visible: true`.

## <site>/site_scorecard.json
```json
{"site":"jezero","title":"Jezero Crater","lon":77.5,"lat":18.4,
 "score":72,"verdict":"GO|CAUTION|NO-GO","summary":"one plain sentence",
 "top_factors":[{"factor":"slope","effect":-8,"reason":"...","source":"...","confidence":"High"}],
 "limitations":[{"text":"...","severity":"high|medium|low","source":"..."}],
 "requirements":{"gear":["..."],"eva_limit_h":4,"crew":4,"rover":"pressurised|unpressurised|none","power":"... (kW, heating)",
   "reasons":{"eva_limit_h":"...","crew":"...","rover":"...","power":"..."}},
 "confidence":"Medium","validation":{"rover":"Perseverance","observed":"...","matches":true}}
```
top_factors: exactly 3, sorted by |effect|. limitations: top 3. `validation` only for Jezero/Gale.

## comparison.json
`{"sites":["jezero","gale"],"metrics":[{"id":"score","title":"Feasibility","unit":"0-100","values":{"jezero":72,"gale":65},"better":"higher","source":"...","confidence":"Medium"}]}` (2-4 sites).

## space_weather.json (derived from DONKI `mars_space_weather.json`)
```json
{"updated":"ISO8601","window_days":30,
 "events":[{"type":"CME|FLR|SEP","id":"...","time":"ISO8601","class":"M1.2|null","mars_impact":true,"note":"plain text","link":"..."}],
 "mars_arrivals":[{"cme_id":"...","arrival":"ISO8601","source":"WSA-Enlil"}],
 "source":"CCMC DONKI"}
```
Empty lists are valid (= quiet sun).

## discoveries.geojson — FeatureCollection of Points
properties: `title, date (YYYY-MM-DD), type ("ice exposure"|"new impact"|"cave/pit"|"mineral find"|...), why_it_matters (1 line), source_url`.
Never invent entries; if unsure, omit and leave a TODO.

## <site>/terrain_gallery.json
`{"site":"jezero","images":[{"id":"...","url":"...","thumb":"...","sol":123,"camera":"...","lon":0,"lat":0,"caption":"what the ground looks like","credit":"NASA/JPL-Caltech"}]}`

## <site>/route.geojson (optional)
LineString; properties `name, length_km, max_slope_deg, source`.
