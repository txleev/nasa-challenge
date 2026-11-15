import type { Vector3 } from 'three'
import { latLonToVector3 } from '../lib/geo'
import { MARS_RADIUS } from './constants'

const DEG = Math.PI / 180
/** Vertical field of view of the camera and the screen height the detail rule is tuned for. */
const FOV_DEG = 40
const REFERENCE_HEIGHT_PX = 1080
/**
 * How many screen pixels wide one tile pixel may be before a finer zoom is wanted. Strict one-to-one would ask for
 * zoom 4 from the starting orbit; two and a half keeps orbit coarse and still sharpens clearly on approach.
 */
const TILE_PIXEL_TOLERANCE = 2.5

export interface TileGrid {
  maxZoom: number
  tileSize: number
  columns(z: number): number
  rows(z: number): number
}

/** x counts east from longitude -180; y counts south from latitude +90. */
export interface TileId {
  z: number
  x: number
  y: number
}

export interface Bounds {
  latMin: number
  latMax: number
  lonMin: number
  lonMax: number
}

export function tileBounds(grid: TileGrid, { z, x, y }: TileId): Bounds {
  const columns = grid.columns(z)
  const rows = grid.rows(z)
  return {
    lonMin: -180 + (360 * x) / columns,
    lonMax: -180 + (360 * (x + 1)) / columns,
    latMax: 90 - (180 * y) / rows,
    latMin: 90 - (180 * (y + 1)) / rows,
  }
}

/** Smallest zoom whose tile pixels are no more than a few screen pixels wide at the nearest point of the globe. */
export function zoomForDistance(grid: TileGrid, cameraDistance: number): number {
  const surfaceDistance = Math.max(cameraDistance - MARS_RADIUS, 1e-6)
  const screenPixel = (2 * surfaceDistance * Math.tan((FOV_DEG / 2) * DEG)) / REFERENCE_HEIGHT_PX
  for (let z = 0; z < grid.maxZoom; z++) {
    const tilePixel = (2 * Math.PI * MARS_RADIUS) / (grid.columns(z) * grid.tileSize)
    if (tilePixel <= screenPixel * TILE_PIXEL_TOLERANCE) return z
  }
  return grid.maxZoom
}

/** Angular radius, in radians, of the smallest cap around a tile's centre that holds the whole tile. */
function angularRadius(b: Bounds): number {
  const latMid = (b.latMin + b.latMax) / 2
  const lonMid = (b.lonMin + b.lonMax) / 2
  const centre = latLonToVector3(latMid, lonMid, 1)
  let widest = 0
  for (const lat of [b.latMin, latMid, b.latMax]) {
    for (const lon of [b.lonMin, lonMid, b.lonMax]) {
      widest = Math.max(widest, Math.acos(Math.min(1, centre.dot(latLonToVector3(lat, lon, 1)))))
    }
  }
  return widest
}

/** Tiles of zoom `z` that can be seen from `cameraPosition`: inside the horizon cap, widened by each tile's own size. */
export function visibleTiles(grid: TileGrid, z: number, cameraPosition: Vector3): TileId[] {
  const distance = cameraPosition.length()
  const direction = cameraPosition.clone().divideScalar(distance)
  const horizon = Math.acos(Math.min(1, MARS_RADIUS / Math.max(distance, MARS_RADIUS)))
  const columns = grid.columns(z)
  const rows = grid.rows(z)
  const tiles: TileId[] = []

  for (let y = 0; y < rows; y++) {
    const first = tileBounds(grid, { z, x: 0, y })
    const reach = horizon + angularRadius(first)
    if (reach >= Math.PI) {
      for (let x = 0; x < columns; x++) tiles.push({ z, x, y })
      continue
    }
    const minCos = Math.cos(reach)
    const latMid = (first.latMin + first.latMax) / 2
    for (let x = 0; x < columns; x++) {
      const lonMid = -180 + (360 * (x + 0.5)) / columns
      if (direction.dot(latLonToVector3(latMid, lonMid, 1)) >= minCos) tiles.push({ z, x, y })
    }
  }
  return tiles
}

/** Texture coordinates of a point for an equirectangular map on three's SphereGeometry. */
export function uvFromLatLon(latDeg: number, lonDeg: number): { u: number; v: number } {
  return { u: (lonDeg + 180) / 360, v: (latDeg + 90) / 180 }
}
