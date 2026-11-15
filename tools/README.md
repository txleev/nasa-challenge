# tools

Offline build scripts. Nothing here runs in the browser and nothing here is needed to run the app:
the results are committed under `web/public/` and `web/src/data/`.

Run with the project virtual environment, from the repository root:

```
.venv/bin/pip install -r tools/requirements.txt
.venv/bin/python -I tools/<script>.py
```

Scripts are added by the tasks of `docs/superpowers/plans/2026-11-14-real-mars-data.md`.
`tools/cache/` holds downloads and is git-ignored.

Network notes (see `docs/superpowers/specs/2026-11-14-real-mars-data-spike.md` for the evidence):

- The USGS GeoTIFFs are read remotely by byte range (`/vsicurl/`). Set `GDAL_HTTP_VERSION=1.1`.
- Large single reads from the striped files fail intermittently. Read in chunks of about 100 rows and retry each chunk.
