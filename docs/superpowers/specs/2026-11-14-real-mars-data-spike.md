# Real Mars data: spike findings

Run on 2026-11-14 with `rasterio` 1.5.2 (GDAL 3.12.2). Every number below was read from the live service in this session unless it says "not verified".

## Decisions

1. **Globe imagery:** bake one global colour image from NASA Trek tiles (z4 = 8192 x 4096). Trek is verified live, so a runtime `WmtsImageryProvider` stays possible later.
2. **Site imagery:** greyscale CTX. Jezero from the 6 m CTX orthomosaic; Gale from the Robbins 100 m CTX quadrangle MC23; Olympus Mons from MC08 and MC09 mosaicked (see the correction under Per-site sources).
3. **Site elevation:** Jezero from the 20 m CTX DTM; Gale and Olympus Mons from the 200 m MOLA-HRSC blended DEM.
4. **Site tint:** crop of Trek z7 tiles (326 m/px) over each region.
5. **Jezero region is 30 km**, not 80 km. The finest data is 31.9 km wide in the file's equirectangular metres, which is 30.3 km on the ground at 18.5 N, and 30.2 km tall. The region is the largest square on the ground that fits, centred on the map, not on the Gazetteer point. (The spike first said 32 km; that mixed the two widths.)
6. **The 4096 px imagery from the plan is capped at the source's native size.** Upsampling adds nothing.

## Coordinates (Gazetteer center-points file, 2,055 features)

| Feature | Lat | East lon | App lon (-180..180) | Diameter | IAU feature id |
|---|---|---|---|---|---|
| Olympus Mons | 18.6528 | 226.1975 | -133.8025 | 610.13 km | 4453 |
| Jezero | 18.4082 | 77.6873 | 77.6873 | 47.52 km | 14300 |
| Gale | -5.3672 | 137.811 | 137.811 | 154.08 km | 2071 |

Source: `MARS_nomenclature_center_pts.kmz` (USGS Gazetteer of Planetary Nomenclature). Datum GCS_Mars_2000, sphere radius 3396190 m, planetocentric east longitude.

## Globe imagery: NASA Trek WMTS

- Layer `Mars_Viking_MDIM21_ClrMosaic_global_232m`, `image/jpeg`, 256 px tiles, `Access-Control-Allow-Origin: *`.
- Tile matrix set `default028mm`, origin (-180, 90): z0 is 2 x 1 tiles and each level doubles, **up to z7 (256 x 128 tiles, about 326 m/px at the equator)**. z8 and z9 return 404.
- URL: `https://trek.nasa.gov/tiles/Mars/EQ/Mars_Viking_MDIM21_ClrMosaic_global_232m/1.0.0//default/default028mm/{z}/{row}/{col}.jpg`. Checked z2, z7 and the far corner z7/127/255.
- The capabilities file lists a second pair of matrices (3 x 2, 5 x 3) outside this set. They are unused.

## Per-site sources

All files are on `https://asc-pds-services.s3.us-west-2.amazonaws.com/mosaic/` (reached through `https://planetarymaps.usgs.gov/mosaic/`, which redirects there). Byte ranges work.

| Site | Role | File | Native | Extent | Remote read |
|---|---|---|---|---|---|
| all | elevation | `Mars/HRSC_MOLA_Blend/Mars_HRSC_MOLA_BlendDEM_Global_200mp_v2.tif` (11.4 GB) | 200 m, int16, global | whole planet | works, strips only, see below |
| Olympus Mons | imagery | `Mars/Mars_MRO_CTX_Equi_Mosaics_Robbins/100mpp/MC09_100mpp.16bit.tif` (about 650 MB) | 100 m, int16, tiled 512 | lon 225-270 E, lat 0-30 N | 700 km window in 24 s |
| Gale | imagery | `.../100mpp/MC23_100mpp.16bit.tif` | 100 m | lon 135-180 E, lat 30 S-0 | 200 km window in 6.7 s |
| Jezero | imagery | `mars2020_trn/CTX/JEZ_ctx_B_soc_008_orthoMosaic_6m_Eqc_latTs0_lon0.tif` (36 MB) | 6 m, uint8, 5322 x 5040 | lon 77.160-77.699 E, lat 18.211-18.721 N | not read, file is small |
| Jezero | elevation | `mars2020_trn/CTX/JEZ_ctx_B_soc_008_DTM_MOLAtopography_DeltaGeoid_20m_Eqc_latTs0_lon0.tif` (9.7 MB) | 20 m, float32, 1596 x 1512 | same as imagery | not read, file is small |

**Correction (Task 7).** The Olympus Mons row above is wrong: MC09 covers 225-270 E, and the 700 km region reaches from 220.3 E, so MC09 alone leaves the western 5 degrees empty. The "700 km window in 24 s" probe must have been clipped at the file edge. MC08 (`MC08_100mpp.16bit.tif`, 180-225 E, same size and projection) covers the rest, and `tools/bake_site.py` mosaics the two. Gale (MC23, 135-180 E, region 136.1-139.5 E) is fully inside its quad.

Measured with the 200 m DEM: Olympus Mons summit 21,181 m. Gale window height range -4683 to 1456 m. Jezero 80 km window -3189 to -500 m.

Regions and what they resolve (baked sizes are my choice, to be set in `tools/sites.json`):

| Site | Region | Imagery baked | Imagery m/px | Elevation baked | Elevation m/px |
|---|---|---|---|---|---|
| Olympus Mons | 700 km | 4096 | 171 | 2048 | 342 (native 200) |
| Gale | 200 km | 2048 | 98 (native 100) | 1024 | 195 (native 200) |
| Jezero | 30 km | 4096 | 7.3 | 2048 | 14.6 (native 20) |

### Finer data that exists but is not used

- **Jezero HiRISE:** 1 m DTM, 21.4 x 21.5 km (lon 77.223-77.584 E). It misses the crater centre.
- **Gale:** 1 m DEM mosaic, 33.0 x 57.4 km (lon 137.124-137.681 E, lat -5.099 to -4.130). 25 cm orthophoto (24 GB) and a 1 GB HiRISE colour COG over only about 9 x 19 km. All lie north-west of the crater centre.
- **Olympus Mons:** no finer product found than 100 m CTX and 200 m DEM.
- One fixed map per site cannot hold these without a pyramid, which is out of scope.

## Failures and workarounds

- **Large reads from the striped 200 m DEM fail intermittently.** A 3500-row read failed three times (truncated strip), then succeeded in 250 s. Raw `curl` byte ranges at the same offsets always returned full strips, so it is `/vsicurl` through the proxy, not the file. Bake reads in chunks of about 100 rows, one dataset open per chunk, and retries each chunk.
- The Viking colour GeoTIFF (12.7 GB, 92160 x 46080, 232 m, planar strips) opened but a 200 km window read failed at the same kind of chunk. It is not needed: Trek tiles supply colour.
- Murray Lab (`murray-lab.caltech.edu`) fails TLS verification here (`curl` error 60). It offers the 5 m CTX mosaic only as 4 x 4 degree uncompressed zips. Not used, and TLS verification was not bypassed.
- A non-sandboxed shell needs `allowed_domains` for `planetarymaps.usgs.gov`, `asc-pds-services.s3.us-west-2.amazonaws.com` and `trek.nasa.gov`.

## Licences (not decided, needs a specialist)

No product's licence text was read. USGS and NASA products are generally US government works, but the Robbins and Murray CTX mosaics carry citation requests (Dickson et al. 2024 for Murray). The earlier note that HRSC data is CC BY-SA applies to the HRSC DTMs, which this plan does not use. Confirm before the prototype leaves the team.
