# Backend

Data pipeline, PostGIS loader and (next) API for the Martian Survival Map. The React frontend will sit next to this directory.

## Layout

```
backend/
  app/                  runtime: settings, logging, database connection + migrations
  db/migrations/        SQL migrations, applied in order (001_init.sql = first schema slice)
  pipeline/             pipeline code
    sources/            one module per data source (DataSource subclasses, registry in __init__.py)
    run.py              entry point: fetch -> derive -> load
    load_db.py          sitepack + raw output -> PostgreSQL/PostGIS (idempotent)
    derive.py, costmap.py, manifest.py   terrain stage
  config/               environment_baseline.json (RAD/REMS constants, marked verified:false)
  pipeline/config.yaml  site bbox, source URLs, suit limits
  tests/                pytest suite (unit + database integration)
  docs/                 source status and database architecture
  data/                 raw + derived files (gitignored, bind-mounted in compose)
  Dockerfile            one image: pipeline, loader, tests
  docker-compose.yml    backend + PostGIS (postgis/postgis:16-3.4)
```

## Run with Docker (recommended)

```bash
cd backend
docker compose up -d db                       # PostGIS, wait until healthy
docker compose run --rm backend               # fetch -> derive -> load, JSON logs
docker compose run --rm backend python -m pytest -q   # 66 tests incl. DB integration
docker compose down                           # keeps the database; add -v to wipe it
```

Logs are one JSON object per line. Every run is recorded in `pipeline_runs`, and each step in `pipeline_events`:

```bash
docker compose exec db psql -U mars -d mars -c "select id, status, started_at from pipeline_runs order by id;"
docker compose exec db psql -U mars -d mars -c "select step, level, message from pipeline_events where run_id = 3;"
```

## Run locally (no Docker)

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python -m pipeline.run --stages fetch,derive        # no database needed
DATABASE_URL=postgresql://mars:mars@localhost:5432/mars .venv/bin/python -m pipeline.run
.venv/bin/python -m pytest -q                                  # DB tests skip without DATABASE_URL
.venv/bin/python -m pytest -q -m "not network"                 # offline
```

## Options

| Flag / env | Meaning |
|---|---|
| `--stages fetch,derive,load` | Choose stages. `load` needs `DATABASE_URL`. |
| `--only donki,trek` | Run only these fetch sources. `usgs` (790 MB) is opt-in. |
| `--list` | List sources. |
| `DATABASE_URL` | PostgreSQL DSN. |
| `LOG_LEVEL` / `LOG_FORMAT` | `INFO` by default. `text` locally, `json` in the container. |

## Database

Schema slice 001 covers: `sites`, `layers`, `waypoints`, `traverse_segments`, `images`, `space_events`, `space_weather_summaries`, `environment_baselines`, plus the run log `pipeline_runs` and `pipeline_events`. Spatial columns are PostGIS geometries (SRID 4326) with GiST indexes.

Loaders are idempotent: rerunning updates rows instead of duplicating them. The traverse is replaced in full each run. The space-weather summary is append-only, so it keeps a history.

Plans, routes, trips and telemetry come later (see `docs/data-architecture.md`).
