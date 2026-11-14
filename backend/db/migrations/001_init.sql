-- 001: first schema slice. Covers what the pipeline produces today.
-- Deferred (see docs/data-architecture.md): plans/routes/trips, trip telemetry
-- (TimescaleDB hypertables), users/crews.

CREATE EXTENSION IF NOT EXISTS postgis;

-- Run log: one row per pipeline invocation, one event row per source/stage step.
CREATE TABLE pipeline_runs (
    id           bigserial PRIMARY KEY,
    started_at   timestamptz NOT NULL DEFAULT now(),
    finished_at  timestamptz,
    stages       text[]      NOT NULL,
    status       text        NOT NULL DEFAULT 'running'
                 CHECK (status IN ('running', 'success', 'partial', 'failed')),
    details      jsonb       NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE pipeline_events (
    id          bigserial PRIMARY KEY,
    run_id      bigint      NOT NULL REFERENCES pipeline_runs(id) ON DELETE CASCADE,
    ts          timestamptz NOT NULL DEFAULT now(),
    step        text        NOT NULL,           -- source name or stage name
    level       text        NOT NULL CHECK (level IN ('INFO', 'WARNING', 'ERROR')),
    message     text        NOT NULL,
    details     jsonb       NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX pipeline_events_run_idx ON pipeline_events (run_id, ts);

-- Sites: one row per study area (Jezero delta for now).
CREATE TABLE sites (
    id          serial PRIMARY KEY,
    name        text        NOT NULL UNIQUE,
    body        text        NOT NULL DEFAULT 'Mars',
    bbox        geometry(Polygon, 4326) NOT NULL,
    manifest    jsonb       NOT NULL DEFAULT '{}'::jsonb,
    updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Raster layers live in files (sitepack); the DB keeps where they are and what they are.
CREATE TABLE layers (
    id          serial PRIMARY KEY,
    site_id     integer     NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
    layer_id    text        NOT NULL,           -- slope, cost, passable, ...
    title       text        NOT NULL,
    kind        text        NOT NULL,
    uri         text        NOT NULL,           -- relative path in the sitepack for now; s3:// later
    units       text,
    res_m       double precision,
    width       integer,
    height      integer,
    meta        jsonb       NOT NULL DEFAULT '{}'::jsonb,
    UNIQUE (site_id, layer_id)
);

-- Perseverance waypoints: rover position per drive.
CREATE TABLE waypoints (
    id          bigserial PRIMARY KEY,
    site_id     integer     NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
    sol         integer,
    site        integer,
    drive       integer,
    geom        geometry(Point, 4326) NOT NULL,
    elev_geoid_m double precision,
    yaw_deg     double precision,
    roll_deg    double precision,
    pitch_deg   double precision,
    tilt_deg    double precision,
    dist_m      double precision,
    is_final    boolean     NOT NULL DEFAULT false,
    UNIQUE (site_id, site, drive, sol)
);
CREATE INDEX waypoints_geom_idx ON waypoints USING GIST (geom);

-- Perseverance driven path, one row per sol segment.
CREATE TABLE traverse_segments (
    id          bigserial PRIMARY KEY,
    site_id     integer     NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
    sol         integer,
    geom        geometry(LineString, 4326) NOT NULL
);
CREATE INDEX traverse_segments_geom_idx ON traverse_segments USING GIST (geom);

-- Raw-image index. Position comes from the waypoint join; NULL when no join.
CREATE TABLE images (
    imageid         text PRIMARY KEY,
    site_id         integer     REFERENCES sites(id) ON DELETE CASCADE,
    sol             integer,
    site            integer,
    drive           integer,
    camera          text,
    geom            geometry(Point, 4326),
    mast_az_deg     double precision,
    mast_el_deg     double precision,
    view_dir_deg    double precision,
    join_method     text,                       -- site_drive | nearest_sol | NULL
    url_small       text,
    url_large       text,
    url_full        text,
    date_utc        timestamptz,
    link            text,
    credit          text,
    fetched_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX images_geom_idx ON images USING GIST (geom);

-- Space-weather events (DONKI). external_id is the DONKI event id.
CREATE TABLE space_events (
    id          bigserial PRIMARY KEY,
    kind        text        NOT NULL CHECK (kind IN ('CME', 'FLR', 'SEP', 'WSAEnlilSimulations')),
    external_id text        NOT NULL,
    event_time  timestamptz,
    payload     jsonb       NOT NULL,
    fetched_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (kind, external_id)
);
CREATE INDEX space_events_time_idx ON space_events (event_time);

-- One risk summary per pipeline run; keeps history of GO / CAUTION / NO-GO.
CREATE TABLE space_weather_summaries (
    id           bigserial PRIMARY KEY,
    site_id      integer     REFERENCES sites(id) ON DELETE CASCADE,
    window_start date        NOT NULL,
    window_end   date        NOT NULL,
    risk         text        NOT NULL CHECK (risk IN ('GO', 'CAUTION', 'NO-GO')),
    payload      jsonb       NOT NULL,
    created_at   timestamptz NOT NULL DEFAULT now()
);

-- Environment baseline (RAD/REMS constants). One current row per site.
CREATE TABLE environment_baselines (
    site_id     integer PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,
    payload     jsonb       NOT NULL,
    updated_at  timestamptz NOT NULL DEFAULT now()
);
