/**
 * Build the frontend site pack from real data sources.
 *
 *   npm run sitepack        (~3–6 min; only the needed parts of each GeoTIFF are downloaded)
 *
 * Three nested levels, finest wins:
 *   core    HiRISE DTM 1 m (pipeline bbox from backend/pipeline/config.yaml) sampled at 20 m,
 *           image: HiRISE orthomosaic 25 cm, resampled to ~3.5 m
 *   region  CTX DTM 20 m (Mars 2020 TRN footprint, ~30 × 30 km) sampled at 50 m,
 *           image: Robbins global CTX mosaic 6 m
 *   wide    HRSC–MOLA blended DEM 200 m over ~120 × 120 km around the crater,
 *           image: Robbins global CTX mosaic (overview)
 * The Mars 2020 TRN products (co-registered to HiRISE, used for rover navigation) are the
 * position reference: the Robbins mosaic and the HRSC–MOLA DEM are shifted onto them by
 * measured correlation. Accuracy checks are written to meta.json → checks.
 *
 * Also: Perseverance traverse + waypoints (NASA/JPL MMGIS), IAU feature names (USGS
 * Gazetteer of Planetary Nomenclature), DONKI space-weather snapshot (CCMC).
 * All rasters: Mars 2000 sphere, R = 3 396 190 m, planetocentric latitude, east longitude.
 */
import { fromUrl } from 'geotiff'
import jpeg from 'jpeg-js'
import fs from 'node:fs/promises'
import path from 'node:path'
import zlib from 'node:zlib'

// S3 range requests fail now and then on long runs: retry every fetch (geotiff.js uses this too).
const rawFetch = globalThis.fetch
globalThis.fetch = async (url, init) => {
  for (let t = 0; ; t++) {
    try {
      const res = await rawFetch(url, init)
      if (res.status < 500 || t >= 6) return res
    } catch (e) {
      if (t >= 6) throw e
    }
    await new Promise((r) => setTimeout(r, 500 * 2 ** t))
  }
}

const OUT = path.resolve(import.meta.dirname, '../public/sitepack')
const S3 = 'https://asc-pds-services.s3.us-west-2.amazonaws.com/mosaic/'
const SRC = {
  hiriseDtm: S3 + 'mars2020_trn/HiRISE/JEZ_hirise_soc_006_DTM_MOLAtopography_DeltaGeoid_1m_Eqc_latTs0_lon0_blend40.tif',
  hiriseOrtho: S3 + 'mars2020_trn/HiRISE/JEZ_hirise_soc_006_orthoMosaic_25cm_Eqc_latTs0_lon0_first.tif',
  ctxDtm: S3 + 'mars2020_trn/CTX/JEZ_ctx_B_soc_008_DTM_MOLAtopography_DeltaGeoid_20m_Eqc_latTs0_lon0.tif',
  ctxOrtho: S3 + 'mars2020_trn/CTX/JEZ_ctx_B_soc_008_orthoMosaic_6m_Eqc_latTs0_lon0.tif',
  robbins: S3 + 'Mars/Mars_MRO_CTX_Equi_Mosaics_Robbins/6mpp/MC13_6mpp.16bit.tif',
  hrscMola: S3 + 'Mars/HRSC_MOLA_Blend/Mars_HRSC_MOLA_BlendDEM_Global_200mp_v2.tif',
  traverse: 'https://mars.nasa.gov/mmgis-maps/M20/Layers/json/M20_traverse.json',
  waypoints: 'https://mars.nasa.gov/mmgis-maps/M20/Layers/json/M20_waypoints.json',
  nomenclature: 'https://planetarynames.wr.usgs.gov/shapefiles/MARS_nomenclature_center_pts.zip',
  donki: 'https://ccmc.gsfc.nasa.gov/DONKI-API/get',
}

// backend/pipeline/config.yaml
const PIPELINE_BBOX = { latMin: 18.4, latMax: 18.52, lonMin: 77.2, lonMax: 77.48 }
const SUIT = { maxWalkSlopeDeg: 20, noGoSlopeDeg: 30, evaMaxHours: 6 }
// Wide context around Jezero (IAU crater centre 18.41° N, 77.69° E; diameter ≈ 45 km)
const WIDE = { latN: 19.42, latS: 17.38, lonW: 76.44, lonE: 78.58 }
// Outer ring so the view never runs out of terrain (≈ 700 × 700 km, Syrtis Major / Isidis rim)
const OUTER = { latN: 24.4, latS: 12.4, lonW: 71.2, lonE: 83.8 }

const R = 3396190
const D2R = Math.PI / 180
const CELL = { outer: 1.5, wide: 0.2, region: 0.05, core: 0.01 } // km
const TEX = { outer: 4096, wide: 4096, region: 4096, coreW: 4096 }
const FEATHER_KM = { wide: 4, region: 1.5, core: 0.4 }
// HiRISE detail tiles for close zoom: 1 m/px, 512 px (= 512 m) each, loaded on demand by the app
const TILE = { px: 512, mpp: 1 }

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)
const isNoF = (v) => !(v > -1e30)

// ---------------------------------------------------------------- helpers

async function pool(items, size, fn) {
  let next = 0
  await Promise.all(Array.from({ length: size }, async () => { while (next < items.length) { const i = next++; await fn(items[i], i) } }))
}

async function fetchRetry(url, init, tries = 4) {
  for (let i = 0; ; i++) {
    try {
      const res = await fetch(url, init)
      if (res.ok || res.status === 206) return res
      throw new Error(`${res.status} ${url}`)
    } catch (e) {
      if (i >= tries - 1) throw e
      await new Promise((r) => setTimeout(r, 500 * 2 ** i))
    }
  }
}

async function getJson(url, params) {
  const u = new URL(url)
  for (const [k, v] of Object.entries(params ?? {})) u.searchParams.set(k, v)
  const text = await (await fetchRetry(u, { headers: { 'User-Agent': 'mars-sitepack-builder/1.0' } })).text()
  return text.trim() ? JSON.parse(text) : []
}

function bilinear(arr, w, h, px, py, isNo = isNoF) {
  if (!(px >= 0 && py >= 0 && px <= w - 1 && py <= h - 1)) return NaN
  const i = Math.min(Math.floor(px), w - 2), j = Math.min(Math.floor(py), h - 2)
  const fx = px - i, fy = py - j, k = j * w + i
  const a = arr[k], b = arr[k + 1], c = arr[k + w], d = arr[k + w + 1]
  if (isNo(a) || isNo(b) || isNo(c) || isNo(d)) {
    const n = arr[Math.round(py) * w + Math.round(px)]
    return isNo(n) ? NaN : n
  }
  return a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + c * (1 - fx) * fy + d * fx * fy
}

/** readRasters with retries — S3 range requests through geotiff.js fail now and then. */
async function readR(img, opts) {
  for (let t = 0; ; t++) {
    try {
      return await img.readRasters(opts)
    } catch (e) {
      if (t >= 5) throw e
      await new Promise((r) => setTimeout(r, 1000 * 2 ** t))
    }
  }
}

const smooth = (t) => { const x = Math.max(0, Math.min(1, t)); return x * x * (3 - 2 * x) }
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)] }

/** Georeferencing for an equirectangular GeoTIFF (lon0 = 0 or 180), metres on the Mars sphere or degrees. */
async function openTif(url, { lon0 = 0, degrees = false } = {}) {
  let tif, img
  for (let t = 0; ; t++) {
    try {
      tif = await fromUrl(url, { cacheSize: 256 })
      img = await tif.getImage(0)
      break
    } catch (e) {
      if (t >= 5) throw e
      await new Promise((r) => setTimeout(r, 1000 * 2 ** t))
    }
  }
  const [x0, y0, x1, y1] = img.getBoundingBox()
  const toDeg = degrees ? (v) => v : (v) => v / R / D2R
  const g = { url, tif, img, w: img.getWidth(), h: img.getHeight(), lonL: toDeg(x0) + lon0, lonR: toDeg(x1) + lon0, latB: toDeg(y0), latT: toDeg(y1), dx: 0, dy: 0 }
  g.degPerPxX = (g.lonR - g.lonL) / g.w
  g.degPerPxY = (g.latT - g.latB) / g.h
  return g
}
/** Fractional pixel (centre-based) for lon/lat, including a measured shift (metres east / south). */
function toPx(g, lon, lat) {
  const kmLat = (R * D2R) / 1000
  const kmLon = kmLat * Math.cos(lat * D2R)
  const lonS = lon + g.dx / 1000 / kmLon
  const latS = lat - g.dy / 1000 / kmLat
  return [(lonS - g.lonL) / g.degPerPxX - 0.5, (g.latT - latS) / g.degPerPxY - 0.5]
}

/** Read rows of an uncompressed, one-row-per-strip GeoTIFF with byte-range requests (columns c0..c1). */
async function readStripRows(g, rows, c0, c1, type) {
  const fd = g.img.getFileDirectory()
  const bps = type.BYTES_PER_ELEMENT
  const out = new Map()
  await pool(rows, 24, async (row) => {
    const start = fd.StripOffsets[row] + c0 * bps
    const res = await fetchRetry(g.url, { headers: { Range: `bytes=${start}-${start + (c1 - c0) * bps - 1}` } })
    const buf = Buffer.from(await res.arrayBuffer())
    const arr = new type(c1 - c0)
    for (let i = 0; i < c1 - c0; i++) arr[i] = type === Float32Array ? buf.readFloatLE(i * 4) : type === Int16Array ? buf.readInt16LE(i * 2) : buf[i]
    out.set(row, arr)
  })
  return out
}

/** Read a lon/lat window of a tiled GeoTIFF at the overview closest to `metresPerPx`. */
async function readWindow(g, box, metresPerPx, nativeM) {
  const count = await g.tif.getImageCount()
  let level = 0
  for (let i = 0; i < count; i++) if (nativeM * 2 ** i <= metresPerPx * 1.01) level = i
  const img = await g.tif.getImage(level)
  const f = g.w / img.getWidth()
  const [ax, ay] = toPx(g, box.lonW, box.latN)
  const [bx, by] = toPx(g, box.lonE, box.latS)
  const x0 = Math.max(0, Math.floor(ax / f) - 2), y0 = Math.max(0, Math.floor(ay / f) - 2)
  const x1 = Math.min(img.getWidth(), Math.ceil(bx / f) + 3), y1 = Math.min(img.getHeight(), Math.ceil(by / f) + 3)
  // Read in 1024 px chunks with retries (one huge read fans out into too many parallel requests).
  const w = x1 - x0, h = y1 - y0
  const data = new Int16Array(w * h)
  const chunks = []
  for (let cy = y0; cy < y1; cy += 1024) for (let cx = x0; cx < x1; cx += 1024) chunks.push([cx, cy, Math.min(x1, cx + 1024), Math.min(y1, cy + 1024)])
  await pool(chunks, 3, async (win) => {
    for (let t = 0; ; t++) {
      try {
        const [part] = await img.readRasters({ window: win })
        const cw = win[2] - win[0]
        for (let r = 0; r < win[3] - win[1]; r++) data.set(part.subarray(r * cw, (r + 1) * cw), (win[1] - y0 + r) * w + (win[0] - x0))
        return
      } catch (e) {
        if (t >= 4) throw e
        await new Promise((r) => setTimeout(r, 1000 * 2 ** t))
      }
    }
  })
  return { data, w, h, f, x0, y0, level }
}

function nccShift(a, b, n, maxShift, valid) {
  let best = { score: -2, dx: 0, dy: 0 }
  for (let dy = -maxShift; dy <= maxShift; dy++) {
    for (let dx = -maxShift; dx <= maxShift; dx++) {
      let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0, c = 0
      for (let y = maxShift; y < n - maxShift; y += 2) {
        for (let x = maxShift; x < n - maxShift; x += 2) {
          const va = a[y * n + x], vb = b[(y + dy) * n + x + dx]
          if (!valid(va, vb)) continue
          sa += va; sb += vb; saa += va * va; sbb += vb * vb; sab += va * vb; c++
        }
      }
      if (c < 100) continue
      const cov = sab / c - (sa / c) * (sb / c)
      const s = cov / Math.sqrt((saa / c - (sa / c) ** 2) * (sbb / c - (sb / c) ** 2))
      if (s > best.score) best = { score: s, dx, dy }
    }
  }
  return best
}

// ---------------------------------------------------------------- frame (origin = NW corner of the wide box)

await fs.mkdir(OUT, { recursive: true })
const frame = { ...OUTER }
frame.latRef = (frame.latN + frame.latS) / 2
frame.kmPerDegLat = (R * D2R) / 1000
frame.kmPerDegLon = frame.kmPerDegLat * Math.cos(frame.latRef * D2R)
const toLonLat = (x, y) => [frame.lonW + x / frame.kmPerDegLon, frame.latN - y / frame.kmPerDegLat]
const toKm = (lon, lat) => [(lon - frame.lonW) * frame.kmPerDegLon, (frame.latN - lat) * frame.kmPerDegLat]
frame.width_km = (frame.lonE - frame.lonW) * frame.kmPerDegLon
frame.height_km = (frame.latN - frame.latS) * frame.kmPerDegLat
const checks = {}

function gridFor(box, cell) {
  const [x0, y0] = toKm(box.lonW, box.latN)
  const [x1, y1] = toKm(box.lonE, box.latS)
  return { x0, y0, cell, nx: Math.floor((x1 - x0) / cell) + 1, ny: Math.floor((y1 - y0) / cell) + 1 }
}
const sampler = (grid, arr) => (x, y) => bilinear(arr, grid.nx, grid.ny, Math.max(0, Math.min(grid.nx - 1, (x - grid.x0) / grid.cell)), Math.max(0, Math.min(grid.ny - 1, (y - grid.y0) / grid.cell)))
const edgeDist = (grid, i, j) => Math.min(i, j, grid.nx - 1 - i, grid.ny - 1 - j) * grid.cell
const kmBox = (b) => { const [x0, y0] = toKm(b.lonW, b.latN); const [x1, y1] = toKm(b.lonE, b.latS); return { x0, y0, x1, y1 } }

// ---------------------------------------------------------------- region: CTX DTM (reference)

log('CTX DTM 20 m (Mars 2020 TRN)…')
const ctx = await openTif(SRC.ctxDtm)
const [ctxDem] = await readR(ctx.img)
const ins = 3 * ctx.degPerPxX
const regionBox = { lonW: ctx.lonL + ins, lonE: ctx.lonR - ins, latN: ctx.latT - ins, latS: ctx.latB + ins }
const region = gridFor(regionBox, CELL.region)
const ctxAt = (lon, lat) => bilinear(ctxDem, ctx.w, ctx.h, ...toPx(ctx, lon, lat))

// ---------------------------------------------------------------- wide: HRSC–MOLA, aligned to CTX

log('HRSC–MOLA blended DEM 200 m…')
const hrsc = await openTif(SRC.hrscMola, { degrees: true })
const pad = 0.05
const [hcA, hrA] = toPx(hrsc, WIDE.lonW - pad, WIDE.latN + pad)
const [hcB, hrB] = toPx(hrsc, WIDE.lonE + pad, WIDE.latS - pad)
const hc0 = Math.floor(hcA), hc1 = Math.ceil(hcB) + 1, hr0 = Math.floor(hrA), hr1 = Math.ceil(hrB) + 1
const hrows = await readStripRows(hrsc, Array.from({ length: hr1 - hr0 }, (_, i) => hr0 + i), hc0, hc1, Int16Array)
const hw = hc1 - hc0, hh = hr1 - hr0
const hData = new Float32Array(hw * hh)
for (let r = 0; r < hh; r++) { const row = hrows.get(hr0 + r); for (let c = 0; c < hw; c++) hData[r * hw + c] = row[c] === -32768 ? NaN : row[c] }
const hrscAt = (lon, lat) => { const [px, py] = toPx(hrsc, lon, lat); return bilinear(hData, hw, hh, px - hc0, py - hr0, Number.isNaN) }

// Align HRSC–MOLA to the CTX DTM: search a ±1 km shift minimising the mean absolute difference.
{
  let best = { mad: Infinity, dx: 0, dy: 0, bias: 0 }
  const pts = []
  for (let k = 0; k < 1600; k++) {
    const lon = regionBox.lonW + (regionBox.lonE - regionBox.lonW) * ((k % 40) + 0.5) / 40
    const lat = regionBox.latS + (regionBox.latN - regionBox.latS) * (Math.floor(k / 40) + 0.5) / 40
    const v = ctxAt(lon, lat)
    if (!Number.isNaN(v)) pts.push([lon, lat, v])
  }
  for (let dy = -1000; dy <= 1000; dy += 100) {
    for (let dx = -1000; dx <= 1000; dx += 100) {
      hrsc.dx = dx; hrsc.dy = dy
      const diffs = pts.map(([lon, lat, v]) => hrscAt(lon, lat) - v).filter(Number.isFinite)
      const bias = median(diffs)
      const mad = diffs.reduce((s, d) => s + Math.abs(d - bias), 0) / diffs.length
      if (mad < best.mad) best = { mad, dx, dy, bias }
    }
  }
  hrsc.dx = best.dx; hrsc.dy = best.dy
  checks.hrscVsCtxDtm = { shiftEastM: best.dx, shiftSouthM: best.dy, medianOffsetM: +best.bias.toFixed(1), meanAbsDiffM: +best.mad.toFixed(1), samples: pts.length }
  log('  HRSC→CTX', checks.hrscVsCtxDtm)
}

log('HRSC–MOLA outer ring (every 3rd row, averaged to 1.5 km)…')
const outer = gridFor(OUTER, CELL.outer)
const outerDem = new Float32Array(outer.nx * outer.ny)
{
  const [oc0, or0] = toPx(hrsc, OUTER.lonW - 0.05, OUTER.latN + 0.05)
  const [oc1, or1] = toPx(hrsc, OUTER.lonE + 0.05, OUTER.latS - 0.05)
  const rows = []
  for (let r = Math.floor(or0); r <= Math.ceil(or1); r += 3) rows.push(r)
  const c0 = Math.floor(oc0), c1 = Math.ceil(oc1)
  const got = await readStripRows(hrsc, rows, c0, c1, Int16Array)
  const sum = new Float64Array(outer.nx * outer.ny), cnt = new Uint32Array(outer.nx * outer.ny)
  for (const r of rows) {
    const row = got.get(r)
    const lat = hrsc.latT - (r + 0.5) * hrsc.degPerPxY
    for (let c = 0; c < row.length; c += 2) {
      if (row[c] === -32768) continue
      const lon = hrsc.lonL + (c0 + c + 0.5) * hrsc.degPerPxX
      const [x, y] = toKm(lon, lat)
      const i = Math.round((x - outer.x0) / outer.cell), j = Math.round((y - outer.y0) / outer.cell)
      if (i < 0 || j < 0 || i >= outer.nx || j >= outer.ny) continue
      sum[j * outer.nx + i] += row[c]; cnt[j * outer.nx + i]++
    }
  }
  let fill = 0
  for (let k = 0; k < outerDem.length; k++) outerDem[k] = cnt[k] ? (fill = sum[k] / cnt[k] - checks.hrscVsCtxDtm.medianOffsetM) : fill
}
const outerAt = sampler(outer, outerDem)
log(`  outer ${outer.nx}×${outer.ny} @ ${outer.cell * 1000} m`)

const wide = gridFor(WIDE, CELL.wide)
const wideDem = new Float32Array(wide.nx * wide.ny)
for (let j = 0; j < wide.ny; j++) for (let i = 0; i < wide.nx; i++) {
  const x = wide.x0 + i * wide.cell, y = wide.y0 + j * wide.cell
  const v = hrscAt(...toLonLat(x, y)) - checks.hrscVsCtxDtm.medianOffsetM
  const o = outerAt(x, y)
  wideDem[j * wide.nx + i] = Number.isNaN(v) ? o : o + (v - o) * smooth(edgeDist(wide, i, j) / FEATHER_KM.wide)
}
{ let fill = 0; for (let k = 0; k < wideDem.length; k++) if (Number.isNaN(wideDem[k])) { wideDem[k] = fill } else fill = wideDem[k] }
const wideAt = sampler(wide, wideDem)
log(`  wide ${wide.nx}×${wide.ny} @ ${wide.cell * 1000} m, ${frame.width_km.toFixed(0)}×${frame.height_km.toFixed(0)} km`)

const regionDem = new Float32Array(region.nx * region.ny)
for (let j = 0; j < region.ny; j++) for (let i = 0; i < region.nx; i++) {
  const x = region.x0 + i * region.cell, y = region.y0 + j * region.cell
  const v = ctxAt(...toLonLat(x, y))
  const w = wideAt(x, y)
  regionDem[j * region.nx + i] = Number.isNaN(v) ? w : w + (v - w) * smooth(edgeDist(region, i, j) / FEATHER_KM.region)
}
const regionAt = sampler(region, regionDem)
log(`  region ${region.nx}×${region.ny} @ ${region.cell * 1000} m`)

// ---------------------------------------------------------------- core: HiRISE DTM

log('HiRISE DTM 1 m rows…')
const hi = await openTif(SRC.hiriseDtm)
const hIns = 5 * hi.degPerPxX
const coreBox = {
  lonW: Math.max(PIPELINE_BBOX.lonMin, hi.lonL + hIns), lonE: Math.min(PIPELINE_BBOX.lonMax, hi.lonR - hIns),
  latN: Math.min(PIPELINE_BBOX.latMax, hi.latT - hIns), latS: Math.max(PIPELINE_BBOX.latMin, hi.latB + hIns),
}
const core = gridFor(coreBox, CELL.core)
const [cA] = toPx(hi, coreBox.lonW, coreBox.latN)
const [cB] = toPx(hi, coreBox.lonE, coreBox.latN)
const c0 = Math.max(0, Math.floor(cA) - 2), c1 = Math.min(hi.w, Math.ceil(cB) + 3)
const rowOf = (j) => Math.max(0, Math.min(hi.h - 1, Math.round(toPx(hi, coreBox.lonW, toLonLat(core.x0, core.y0 + j * core.cell)[1])[1])))
const hiRows = await readStripRows(hi, [...new Set(Array.from({ length: core.ny }, (_, j) => rowOf(j)))], c0, c1, Float32Array)
const coreDem = new Float32Array(core.nx * core.ny)
let filled = 0
for (let j = 0; j < core.ny; j++) {
  const row = hiRows.get(rowOf(j))
  for (let i = 0; i < core.nx; i++) {
    const x = core.x0 + i * core.cell, y = core.y0 + j * core.cell
    const px = toPx(hi, toLonLat(x, y)[0], 0)[0] - c0
    const a = Math.floor(px), f = px - a
    let v = isNoF(row[a]) || isNoF(row[a + 1]) ? (isNoF(row[a]) ? row[a + 1] : row[a]) : row[a] * (1 - f) + row[a + 1] * f
    const base = regionAt(x, y)
    if (isNoF(v)) { v = base; filled++ }
    coreDem[j * core.nx + i] = base + (v - base) * smooth(edgeDist(core, i, j) / FEATHER_KM.core)
  }
}
checks.hiriseGapsFilledFromCtxPct = +((100 * filled) / coreDem.length).toFixed(1)
log(`  core ${core.nx}×${core.ny} @ ${core.cell * 1000} m, ${checks.hiriseGapsFilledFromCtxPct}% gaps filled from CTX`)

// ---------------------------------------------------------------- images

log('Robbins CTX mosaic: measuring offset to Mars 2020 TRN CTX…')
const rob = await openTif(SRC.robbins, { lon0: 180 })
const trn = await openTif(SRC.ctxOrtho)
{
  const shifts = []
  for (const [lon, lat] of [[77.4509, 18.4447], [77.40, 18.50], [77.60, 18.30], [77.25, 18.62], [77.55, 18.60]]) {
    const H = 192, M = 60
    const read = async (g) => { const [px, py] = toPx(g, lon, lat); const x = Math.round(px) - H, y = Math.round(py) - H; return (await readR(g.img, { window: [x, y, x + 2 * H, y + 2 * H] }))[0] }
    const best = nccShift(await read(trn), await read(rob), 2 * H, M, (a, b) => a !== 0 && b !== -32768)
    if (best.score > 0.6) shifts.push([best.dx * 6, best.dy * 6, best.score])
  }
  // content at TRN pixel p appears in Robbins at p + (dx, dy) px → sample Robbins at lon/lat shifted by that
  rob.dx = shifts.length ? median(shifts.map((s) => s[0])) : 0
  rob.dy = shifts.length ? median(shifts.map((s) => s[1])) : 0
  checks.robbinsCtxVsTrn = { shiftEastM: rob.dx, shiftSouthM: rob.dy, matches: shifts.length, scores: shifts.map((s) => +s[2].toFixed(2)) }
  log('  Robbins shift', checks.robbinsCtxVsTrn)
}

async function robbinsSampler(box, mpp) {
  const win = await readWindow(rob, box, mpp, 6)
  log(`  Robbins overview ${win.level} (${6 * 2 ** win.level} m), ${win.w}×${win.h}`)
  return (lon, lat) => {
    const [px, py] = toPx(rob, lon, lat)
    return bilinear(win.data, win.w, win.h, px / win.f - win.x0, py / win.f - win.y0, (v) => v === -32768)
  }
}

// Shared contrast stretch (from the wide view) + Mars colour ramp — same mapping at every level.
const RAMP = [[0, [38, 25, 21]], [0.35, [104, 66, 46]], [0.65, [160, 108, 74]], [1, [222, 182, 142]]]
const ramp = (t) => {
  for (let i = 1; i < RAMP.length; i++) if (t <= RAMP[i][0]) { const [t0, a] = RAMP[i - 1], [t1, b] = RAMP[i], f = (t - t0) / (t1 - t0); return a.map((c, k) => c + (b[k] - c) * f) }
  return RAMP.at(-1)[1]
}
let stretch = null

/** Fill NaN holes by push-pull: average valid pixels down a pyramid, then fill back up. */
function inpaint(v, w, h) {
  if (!v.some(Number.isNaN)) return
  const levels = [{ v, w, h }]
  while (levels.at(-1).v.some(Number.isNaN) && levels.at(-1).w > 1) {
    const p = levels.at(-1), W = Math.ceil(p.w / 2), H = Math.ceil(p.h / 2), q = new Float32Array(W * H)
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      let sm = 0, n = 0
      for (let dj = 0; dj < 2; dj++) for (let di = 0; di < 2; di++) {
        const x = 2 * i + di, y = 2 * j + dj
        if (x < p.w && y < p.h) { const t = p.v[y * p.w + x]; if (!Number.isNaN(t)) { sm += t; n++ } }
      }
      q[j * W + i] = n ? sm / n : NaN
    }
    levels.push({ v: q, w: W, h: H })
  }
  for (let l = levels.length - 2; l >= 0; l--) {
    const p = levels[l], c = levels[l + 1]
    for (let j = 0; j < p.h; j++) for (let i = 0; i < p.w; i++) {
      const k = j * p.w + i
      if (!Number.isNaN(p.v[k])) continue
      // bilinear from the coarser level for smooth fills
      const fx = Math.max(0, Math.min(c.w - 1, (i + 0.5) / 2 - 0.5)), fy = Math.max(0, Math.min(c.h - 1, (j + 0.5) / 2 - 0.5))
      p.v[k] = bilinear(c.v, c.w, c.h, Math.min(fx, c.w - 1), Math.min(fy, c.h - 1), Number.isNaN) || c.v[Math.round(fy) * c.w + Math.round(fx)]
    }
  }
}

/**
 * Luminance → coloured RGBA. Holes in the mosaic are inpainted from the surroundings and get
 * relief shading from `dem` (if given) so they don't read as flat patches. `under` feathers the
 * edges into the coarser level's image.
 */
function renderImage(w, h, box, lum, under, dem) {
  const L = new Float32Array(w * h)
  const hole = new Uint8Array(w * h)
  for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) {
    const x = box.x0 + ((px + 0.5) / w) * (box.x1 - box.x0)
    const y = box.y0 + ((py + 0.5) / h) * (box.y1 - box.y0)
    const v = lum(...toLonLat(x, y), py)
    L[py * w + px] = v
    if (Number.isNaN(v)) hole[py * w + px] = 1
  }
  if (!under) {
    inpaint(L, w, h)
    if (dem) {
      const e = ((box.x1 - box.x0) / w) * 3 // km
      for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) {
        const k = py * w + px
        if (!hole[k]) continue
        const x = box.x0 + ((px + 0.5) / w) * (box.x1 - box.x0), y = box.y0 + ((py + 0.5) / h) * (box.y1 - box.y0)
        const gx = (dem(x + e, y) - dem(x - e, y)) / (2 * e * 1000), gy = (dem(x, y + e) - dem(x, y - e)) / (2 * e * 1000)
        // light from the NW at 45°, same as the orbital images' typical afternoon light
        const shade = (1 + (gx - gy) * 0.7071 * 4) / Math.sqrt(1 + (gx * gx + gy * gy) * 16)
        L[k] *= Math.max(0.6, Math.min(1.4, Number.isFinite(shade) ? shade : 1))
      }
    }
  }
  const rgba = Buffer.alloc(w * h * 4)
  for (let py = 0; py < h; py++) {
    for (let px = 0; px < w; px++) {
      const k = py * w + px
      const x = box.x0 + ((px + 0.5) / w) * (box.x1 - box.x0)
      const y = box.y0 + ((py + 0.5) / h) * (box.y1 - box.y0)
      const v = L[k]
      let c = Number.isNaN(v) ? null : ramp(Math.max(0, Math.min(1, (v - stretch.lo) / (stretch.hi - stretch.lo))))
      if (under) {
        const s = smooth(Math.min(x - box.x0, y - box.y0, box.x1 - x, box.y1 - y) / under.feather)
        if (!c || s < 1) { const u = under.at(x, y); c = c ? u.map((uc, kk) => uc + (c[kk] - uc) * s) : u }
      }
      c ??= ramp(0.45)
      rgba[k * 4] = c[0]; rgba[k * 4 + 1] = c[1]; rgba[k * 4 + 2] = c[2]; rgba[k * 4 + 3] = 255
    }
  }
  return rgba
}
const imageSampler = (img, w, h, box) => (x, y) => {
  const px = Math.max(0, Math.min(w - 1.001, ((x - box.x0) / (box.x1 - box.x0)) * w - 0.5))
  const py = Math.max(0, Math.min(h - 1.001, ((y - box.y0) / (box.y1 - box.y0)) * h - 0.5))
  const i = Math.floor(px), j = Math.floor(py), fx = px - i, fy = py - j
  return [0, 1, 2].map((ch) => {
    const A = (ii, jj) => img[(jj * w + ii) * 4 + ch]
    return A(i, j) * (1 - fx) * (1 - fy) + A(i + 1, j) * fx * (1 - fy) + A(i, j + 1) * (1 - fx) * fy + A(i + 1, j + 1) * fx * fy
  })
}

log('Wide image…')
const wideBox = kmBox(WIDE)
const wideLum = await robbinsSampler(WIDE, ((wideBox.x1 - wideBox.x0) * 1000) / TEX.wide)
{
  const vals = []
  for (let k = 0; k < 40000; k++) { const v = wideLum(WIDE.lonW + (WIDE.lonE - WIDE.lonW) * Math.random(), WIDE.latS + (WIDE.latN - WIDE.latS) * Math.random()); if (!Number.isNaN(v)) vals.push(v) }
  vals.sort((a, b) => a - b)
  stretch = { lo: vals[Math.floor(vals.length * 0.005)], hi: vals[Math.floor(vals.length * 0.995)] }
}
log('Outer image…')
const outerBox = kmBox(OUTER)
const outerLum = await robbinsSampler(OUTER, (frame.width_km * 1000) / TEX.outer)
const outerImg = renderImage(TEX.outer, TEX.outer, outerBox, outerLum, null, outerAt)
await fs.writeFile(path.join(OUT, 'outer.jpg'), jpeg.encode({ data: outerImg, width: TEX.outer, height: TEX.outer }, 85).data)
const wideImg = renderImage(TEX.wide, TEX.wide, wideBox, wideLum, { at: imageSampler(outerImg, TEX.outer, TEX.outer, outerBox), feather: FEATHER_KM.wide })
await fs.writeFile(path.join(OUT, 'wide.jpg'), jpeg.encode({ data: wideImg, width: TEX.wide, height: TEX.wide }, 85).data)

log('Region image…')
const regionBoxKm = kmBox(regionBox)
const regionLum = await robbinsSampler(regionBox, 6)
const regionImg = renderImage(TEX.region, TEX.region, regionBoxKm, regionLum, { at: imageSampler(wideImg, TEX.wide, TEX.wide, wideBox), feather: FEATHER_KM.region })
await fs.writeFile(path.join(OUT, 'region.jpg'), jpeg.encode({ data: regionImg, width: TEX.region, height: TEX.region }, 86).data)

log('HiRISE orthomosaic 25 cm rows…')
const ho = await openTif(SRC.hiriseOrtho)
const coreBoxKm = kmBox(coreBox)
const coreW = TEX.coreW
const coreH = Math.round((coreW * (coreBoxKm.y1 - coreBoxKm.y0)) / (coreBoxKm.x1 - coreBoxKm.x0))
const [oA] = toPx(ho, coreBox.lonW, coreBox.latN)
const [oB] = toPx(ho, coreBox.lonE, coreBox.latN)
const o0 = Math.max(0, Math.floor(oA) - 8), o1 = Math.min(ho.w, Math.ceil(oB) + 9)
const yOfRow = (py) => coreBoxKm.y0 + ((py + 0.5) / coreH) * (coreBoxKm.y1 - coreBoxKm.y0)
const oRowOf = (py) => Math.max(0, Math.min(ho.h - 1, Math.round(toPx(ho, coreBox.lonW, toLonLat(0, yOfRow(py))[1])[1])))
const oRows = await readStripRows(ho, [...new Set(Array.from({ length: coreH }, (_, p) => oRowOf(p)))], o0, o1, Uint8Array)
/** HiRISE DN at lon/lat (nearest fetched row); averages 5 samples along the row (~1.25 m) to reduce aliasing. */
const hiLumRaw = (lon, lat) => {
  const [px] = toPx(ho, lon, lat)
  const py = Math.max(0, Math.min(coreH - 1, Math.round(((toKm(lon, lat)[1] - coreBoxKm.y0) / (coreBoxKm.y1 - coreBoxKm.y0)) * coreH - 0.5)))
  const row = oRows.get(oRowOf(py))
  let s = 0, n = 0
  for (let d = -6; d <= 6; d += 3) { const v = row[Math.round(px) - o0 + d]; if (v) { s += v; n++ } }
  return n ? s / n : NaN
}
// Tone-match HiRISE DN to Robbins CTX DN (linear fit over the core) so the levels blend.
{
  const xs = [], ys = []
  for (let k = 0; k < 8000; k++) {
    const lon = coreBox.lonW + (coreBox.lonE - coreBox.lonW) * Math.random(), lat = coreBox.latS + (coreBox.latN - coreBox.latS) * Math.random()
    let hs = 0, hn = 0
    for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) { const v = hiLumRaw(lon + a * 0.00004, lat + b * 0.00004); if (!Number.isNaN(v)) { hs += v; hn++ } }
    const c = regionLum(lon, lat)
    if (hn === 25 && !Number.isNaN(c)) { xs.push(hs / hn); ys.push(c) }
  }
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length
  let sxy = 0, sxx = 0, syy = 0
  for (let i = 0; i < xs.length; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2 }
  stretch.hiGain = sxy / sxx
  stretch.hiOffset = my - stretch.hiGain * mx
  checks.hiriseToCtxToneFit = { gain: +stretch.hiGain.toFixed(3), r: +(sxy / Math.sqrt(sxx * syy)).toFixed(2), samples: xs.length }
  log('  tone fit', checks.hiriseToCtxToneFit)
}
const hiLum = (lon, lat) => { const v = hiLumRaw(lon, lat); return Number.isNaN(v) ? NaN : stretch.hiOffset + stretch.hiGain * v }
const coreImg = renderImage(coreW, coreH, coreBoxKm, hiLum, { at: imageSampler(regionImg, TEX.region, TEX.region, regionBoxKm), feather: FEATHER_KM.core })
await fs.writeFile(path.join(OUT, 'core.jpg'), jpeg.encode({ data: coreImg, width: coreW, height: coreH }, 86).data)

log('HiRISE detail tiles (1 m/px)…')
const tileKm = (TILE.px * TILE.mpp) / 1000
const tiles = { dir: 'tiles/core', px: TILE.px, km: tileKm, x0: coreBoxKm.x0, y0: coreBoxKm.y0, nx: Math.ceil((coreBoxKm.x1 - coreBoxKm.x0) / tileKm), ny: Math.ceil((coreBoxKm.y1 - coreBoxKm.y0) / tileKm) }
await fs.rm(path.join(OUT, tiles.dir), { recursive: true, force: true })
await fs.mkdir(path.join(OUT, tiles.dir), { recursive: true })
{
  const coreAtImg = imageSampler(coreImg, coreW, coreH, coreBoxKm)
  const pxW = tiles.nx * TILE.px
  const [ta] = toPx(ho, coreBox.lonW, coreBox.latN)
  const [tb] = toPx(ho, toLonLat(coreBoxKm.x0 + tiles.nx * tileKm, 0)[0], coreBox.latN)
  const t0 = Math.max(0, Math.floor(ta) - 4), t1 = Math.min(ho.w, Math.ceil(tb) + 4)
  const colPx = new Float64Array(pxW)
  for (let px = 0; px < pxW; px++) colPx[px] = toPx(ho, toLonLat(coreBoxKm.x0 + (px + 0.5) * TILE.mpp / 1000, 0)[0], coreBox.latN)[0] - t0
  let bytes = 0
  for (let ty = 0; ty < tiles.ny; ty++) {
    // one 512-row band: fetch the ortho row under each output row
    const yOf = (py) => coreBoxKm.y0 + (ty * TILE.px + py + 0.5) * TILE.mpp / 1000
    const rowIdx = Array.from({ length: TILE.px }, (_, py) => Math.round(toPx(ho, coreBox.lonW, toLonLat(0, yOf(py))[1])[1]))
    const valid = rowIdx.filter((r) => r >= 0 && r < ho.h)
    const band = await readStripRows(ho, [...new Set(valid)], t0, t1, Uint8Array)
    for (let tx = 0; tx < tiles.nx; tx++) {
      const rgba = Buffer.alloc(TILE.px * TILE.px * 4)
      for (let py = 0; py < TILE.px; py++) {
        const row = band.get(rowIdx[py])
        const y = yOf(py)
        for (let px = 0; px < TILE.px; px++) {
          const gx = tx * TILE.px + px
          let c = null
          if (row) {
            const cx = Math.round(colPx[gx])
            let sm = 0, n = 0
            for (let d = -2; d <= 1; d++) { const v = row[cx + d]; if (v) { sm += v; n++ } }
            if (n === 4) c = ramp(Math.max(0, Math.min(1, (stretch.hiOffset + stretch.hiGain * (sm / n) - stretch.lo) / (stretch.hi - stretch.lo))))
          }
          c ??= coreAtImg(coreBoxKm.x0 + (gx + 0.5) * TILE.mpp / 1000, y)
          const k = (py * TILE.px + px) * 4
          rgba[k] = c[0]; rgba[k + 1] = c[1]; rgba[k + 2] = c[2]; rgba[k + 3] = 255
        }
      }
      const jpg = jpeg.encode({ data: rgba, width: TILE.px, height: TILE.px }, 80).data
      bytes += jpg.length
      await fs.writeFile(path.join(OUT, tiles.dir, `${tx}_${ty}.jpg`), jpg)
    }
    log(`  band ${ty + 1}/${tiles.ny}`)
  }
  log(`  ${tiles.nx}×${tiles.ny} tiles, ${(bytes / 1e6).toFixed(1)} MB`)
}

// ---------------------------------------------------------------- rover

log('Perseverance traverse + waypoints…')
const trav = await getJson(SRC.traverse)
const roverPath = []
let last = null
for (const f of trav.features) {
  const g = f.geometry
  const lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : []
  for (const line of lines) for (const [lon, lat] of line) {
    const [x, y] = toKm(lon, lat)
    if (last && Math.hypot(x - last[0], y - last[1]) < 0.006) continue
    last = [x, y]
    roverPath.push([+lon.toFixed(6), +lat.toFixed(6), f.properties.sol])
  }
}
const wp = await getJson(SRC.waypoints)
const waypoints = wp.features.map((f) => f.properties).filter((p) => Number.isFinite(p.lon) && Number.isFinite(p.lat))
  .map((p) => ({ sol: p.sol, site: p.site, drive: p.drive, lon: +p.lon.toFixed(6), lat: +p.lat.toFixed(6), elev: Math.round(p.elev_geoid * 10) / 10, distKm: +(p.dist_total_m / 1000).toFixed(2) }))
  .sort((a, b) => a.sol - b.sol || a.site - b.site || a.drive - b.drive)
// Check: rover-reported elevation vs the DEM at the rover's reported coordinates
{
  const coreAt = sampler(core, coreDem)
  const cb = kmBox(coreBox)
  const d = waypoints.map((w) => { const [x, y] = toKm(w.lon, w.lat); return (x > cb.x0 && x < cb.x1 && y > cb.y0 && y < cb.y1 ? coreAt(x, y) : regionAt(x, y)) - w.elev }).filter(Number.isFinite)
  checks.roverElevationVsDem = { waypoints: d.length, medianDiffM: +median(d).toFixed(1), medianAbsDiffM: +median(d.map(Math.abs)).toFixed(1) }
  log('  rover vs DEM', checks.roverElevationVsDem)
}
await fs.writeFile(path.join(OUT, 'traverse.json'), JSON.stringify({ name: trav.name, path: roverPath }))
await fs.writeFile(path.join(OUT, 'waypoints.json'), JSON.stringify({ name: wp.name, waypoints }))
log(`  ${roverPath.length} path points, ${waypoints.length} waypoints, last sol ${waypoints.at(-1)?.sol}`)

// ---------------------------------------------------------------- IAU feature names

log('IAU nomenclature…')
const features = []
try {
  const zip = Buffer.from(await (await fetchRetry(SRC.nomenclature)).arrayBuffer())
  // Find the .dbf via the ZIP central directory, inflate it, parse the dBase records.
  const eocd = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  let p = zip.readUInt32LE(eocd + 16), dbf = null
  for (let n = zip.readUInt16LE(eocd + 10); n > 0; n--) {
    const method = zip.readUInt16LE(p + 10), csize = zip.readUInt32LE(p + 20), nlen = zip.readUInt16LE(p + 28), xlen = zip.readUInt16LE(p + 30), clen = zip.readUInt16LE(p + 32), loc = zip.readUInt32LE(p + 42)
    const name = zip.toString('latin1', p + 46, p + 46 + nlen)
    if (name.toLowerCase().endsWith('.dbf')) {
      const start = loc + 30 + zip.readUInt16LE(loc + 26) + zip.readUInt16LE(loc + 28)
      const data = zip.subarray(start, start + csize)
      dbf = method === 8 ? zlib.inflateRawSync(data) : data
    }
    p += 46 + nlen + xlen + clen
  }
  const nRec = dbf.readUInt32LE(4), hLen = dbf.readUInt16LE(8), rLen = dbf.readUInt16LE(10)
  const fields = []
  for (let o = 32, off = 1; dbf[o] !== 0x0d; o += 32) { const len = dbf[o + 16]; fields.push({ name: dbf.toString('latin1', o, o + 11).replace(/\0.*$/s, '').toLowerCase(), off, len }); off += len }
  const get = (r, n) => { const f = fields.find((x) => x.name === n); return f ? dbf.toString('utf8', hLen + r * rLen + f.off, hLen + r * rLen + f.off + f.len).trim() : '' }
  for (let r = 0; r < nRec; r++) {
    let lon = parseFloat(get(r, 'center_lon')), lat = parseFloat(get(r, 'center_lat'))
    if (lon > 180) lon -= 360
    if (!(lat <= WIDE.latN && lat >= WIDE.latS && lon >= WIDE.lonW && lon <= WIDE.lonE)) continue
    features.push({ name: get(r, 'clean_name') || get(r, 'name'), type: get(r, 'type'), lon: +lon.toFixed(4), lat: +lat.toFixed(4), diameterKm: parseFloat(get(r, 'diameter')) || null })
  }
  features.sort((a, b) => (b.diameterKm ?? 0) - (a.diameterKm ?? 0))
  log(`  fields: ${fields.map((f) => f.name).join(',')}`)
  log(`  ${features.length} named features: ${features.map((f) => `${f.name} (${f.lat}, ${f.lon})`).join('; ')}`)
} catch (e) {
  log('  nomenclature failed:', e.message)
}
await fs.writeFile(path.join(OUT, 'features.json'), JSON.stringify({ source: 'USGS Gazetteer of Planetary Nomenclature (IAU)', features }))

// ---------------------------------------------------------------- DONKI snapshot

log('DONKI snapshot…')
try {
  const end = new Date(), start = new Date(end.getTime() - 30 * 86400e3)
  const q = { startDate: start.toISOString().slice(0, 10), endDate: end.toISOString().slice(0, 10) }
  const [sims, flr, sep] = await Promise.all(['WSAEnlilSimulations', 'FLR', 'SEP'].map((e) => getJson(`${SRC.donki}/${e}`, q)))
  await fs.writeFile(path.join(OUT, 'donki_snapshot.json'), JSON.stringify({ window: [q.startDate, q.endDate], fetched: end.toISOString(), sims, flr, sep }))
} catch (e) {
  log('  DONKI failed (the app fetches it live anyway):', e.message)
}

// ---------------------------------------------------------------- write

const f32 = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength)
await fs.writeFile(path.join(OUT, 'outer_dem.f32'), f32(outerDem))
await fs.writeFile(path.join(OUT, 'wide_dem.f32'), f32(wideDem))
await fs.writeFile(path.join(OUT, 'region_dem.f32'), f32(regionDem))
await fs.writeFile(path.join(OUT, 'core_dem.f32'), f32(coreDem))
await fs.rm(path.join(OUT, 'imagery.jpg'), { force: true })

const level = (grid, file, source, image, box) => ({ ...grid, file, source, image: { file: image, ...kmBox(box) }, bbox: box })
const meta = {
  generated: new Date().toISOString(),
  units: 'x = km east, y = km south of the frame origin (plate carrée at latRef); elevation = metres above the MOLA areoid',
  frame: { ...frame, mars_radius_m: R },
  levels: {
    outer: level(outer, 'outer_dem.f32', 'HRSC–MOLA DEM (1.5 km average)', 'outer.jpg', OUTER),
    wide: level(wide, 'wide_dem.f32', 'HRSC–MOLA DEM 200 m', 'wide.jpg', WIDE),
    region: level(region, 'region_dem.f32', 'CTX DTM 20 m', 'region.jpg', regionBox),
    core: { ...level(core, 'core_dem.f32', 'HiRISE DTM 1 m', 'core.jpg', coreBox), tiles },
  },
  imageNote: 'CTX (Robbins global mosaic) and HiRISE luminance with a Mars colour ramp — not true colour',
  suit: SUIT,
  landing: { name: 'Octavia E. Butler Landing', lon: 77.4509, lat: 18.4447, date: '2021-02-18T20:43:49Z' },
  checks,
  sources: {
    hiriseDtm: { title: 'HiRISE DTM 1 m — USGS Astrogeology, Mars 2020 TRN', url: SRC.hiriseDtm },
    hiriseOrtho: { title: 'HiRISE orthomosaic 25 cm — USGS Astrogeology, Mars 2020 TRN', url: SRC.hiriseOrtho },
    ctxDtm: { title: 'CTX DTM 20 m — USGS Astrogeology, Mars 2020 TRN', url: SRC.ctxDtm },
    robbins: { title: 'Global CTX mosaic 6 m (Robbins et al. 2023) — USGS Astrogeology', url: SRC.robbins },
    hrscMola: { title: 'HRSC–MOLA blended DEM 200 m v2 (Fergason et al. 2018) — USGS Astrogeology', url: SRC.hrscMola },
    traverse: { title: 'Perseverance traverse — NASA/JPL MMGIS', url: SRC.traverse },
    waypoints: { title: 'Perseverance waypoints — NASA/JPL MMGIS', url: SRC.waypoints },
    nomenclature: { title: 'Gazetteer of Planetary Nomenclature — IAU / USGS', url: SRC.nomenclature },
    donki: { title: 'DONKI space weather — NASA GSFC CCMC', url: SRC.donki },
  },
}
await fs.writeFile(path.join(OUT, 'meta.json'), JSON.stringify(meta, null, 2))
log('done →', OUT)
log('checks', JSON.stringify(checks))
