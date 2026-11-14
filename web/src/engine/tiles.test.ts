import { SphereGeometry, Vector3 } from 'three'
import { latLonToVector3 } from '../lib/geo'
import { tileBounds, uvFromLatLon, visibleTiles, zoomForDistance, type TileGrid, type TileId } from './tiles'

const grid: TileGrid = { maxZoom: 6, tileSize: 256, columns: (z) => 2 * 2 ** z, rows: (z) => 2 ** z }

/** The tile of zoom z that contains a point (lat 0 belongs to the southern row, lon 180 to the last column). */
function tileAt(z: number, lat: number, lon: number): TileId {
  const x = Math.min(grid.columns(z) - 1, Math.floor(((lon + 180) / 360) * grid.columns(z)))
  const y = Math.min(grid.rows(z) - 1, Math.floor(((90 - lat) / 180) * grid.rows(z)))
  return { z, x, y }
}
const has = (tiles: TileId[], t: TileId) => tiles.some((o) => o.z === t.z && o.x === t.x && o.y === t.y)

describe('tileBounds', () => {
  it('splits the globe into a west and an east half at zoom 0, and quarters at zoom 1', () => {
    expect(tileBounds(grid, { z: 0, x: 0, y: 0 })).toEqual({ latMin: -90, latMax: 90, lonMin: -180, lonMax: 0 })
    expect(tileBounds(grid, { z: 1, x: 0, y: 0 })).toEqual({ latMin: 0, latMax: 90, lonMin: -180, lonMax: -90 })
  })

  it('makes neighbouring tiles share their edges exactly', () => {
    for (const z of [0, 3, 6]) {
      const a = tileBounds(grid, { z, x: 1, y: 1 })
      const east = tileBounds(grid, { z, x: 2, y: 1 })
      const south = tileBounds(grid, { z, x: 1, y: 2 })
      expect(east.lonMin).toBe(a.lonMax)
      expect(south.latMax).toBe(a.latMin)
    }
  })

  it('covers the whole globe at every zoom', () => {
    const last = tileBounds(grid, { z: 4, x: grid.columns(4) - 1, y: grid.rows(4) - 1 })
    expect(last.lonMax).toBe(180)
    expect(last.latMin).toBe(-90)
  })
})

describe('zoomForDistance', () => {
  it('never asks for more detail as the camera moves away', () => {
    let previous = Infinity
    for (let d = 1.001; d < 8; d *= 1.05) {
      const z = zoomForDistance(grid, d)
      expect(z).toBeLessThanOrEqual(previous)
      previous = z
    }
  })

  it('is coarse from orbit, fine near the ground, and never beyond maxZoom', () => {
    expect(zoomForDistance(grid, 3.2)).toBeLessThanOrEqual(2)
    expect(zoomForDistance(grid, 1.01)).toBeGreaterThanOrEqual(4)
    for (const d of [1, 1.0001, 1.5, 3.2, 100]) {
      const z = zoomForDistance(grid, d)
      expect(z).toBeGreaterThanOrEqual(0)
      expect(z).toBeLessThanOrEqual(grid.maxZoom)
    }
  })

  it('stays finite for a camera on or inside the surface', () => {
    expect(zoomForDistance(grid, 1)).toBe(grid.maxZoom)
    expect(zoomForDistance(grid, 0.5)).toBe(grid.maxZoom)
  })
})

describe('visibleTiles', () => {
  it('includes the tile under the camera and excludes the far side', () => {
    const tiles = visibleTiles(grid, 2, latLonToVector3(0, 0, 3))
    expect(has(tiles, tileAt(2, 0, 0))).toBe(true)
    expect(has(tiles, tileAt(2, 10, -10))).toBe(true)
    expect(has(tiles, tileAt(2, 0, 180))).toBe(false)
    expect(tiles.length).toBeLessThan(grid.columns(2) * grid.rows(2))
  })

  it('wraps across the 180 degree seam', () => {
    const tiles = visibleTiles(grid, 3, latLonToVector3(0, 179.9, 2))
    expect(tiles.some((t) => t.x === 0)).toBe(true)
    expect(tiles.some((t) => t.x === grid.columns(3) - 1)).toBe(true)
  })

  it('includes the whole top row from over the north pole', () => {
    const z = 3
    const tiles = visibleTiles(grid, z, new Vector3(0, 3, 0))
    for (let x = 0; x < grid.columns(z); x++) expect(has(tiles, { z, x, y: 0 })).toBe(true)
  })

  it('returns only tiles of the requested zoom, each at most once', () => {
    const tiles = visibleTiles(grid, 4, latLonToVector3(40, 100, 1.5))
    expect(tiles.every((t) => t.z === 4)).toBe(true)
    expect(new Set(tiles.map((t) => `${t.x}/${t.y}`)).size).toBe(tiles.length)
  })

  it('shows more tiles from higher up', () => {
    const near = visibleTiles(grid, 4, latLonToVector3(0, 0, 1.2)).length
    const far = visibleTiles(grid, 4, latLonToVector3(0, 0, 4)).length
    expect(far).toBeGreaterThan(near)
  })
})

describe('uvFromLatLon', () => {
  it('maps the corners of the globe to the corners of the texture', () => {
    expect(uvFromLatLon(-90, -180)).toEqual({ u: 0, v: 0 })
    expect(uvFromLatLon(90, 180)).toEqual({ u: 1, v: 1 })
    expect(uvFromLatLon(0, 0)).toEqual({ u: 0.5, v: 0.5 })
  })

  it("agrees with three's SphereGeometry, so a map texture is neither rotated nor mirrored", () => {
    const sphere = new SphereGeometry(1, 360, 180)
    const uv = sphere.getAttribute('uv')
    const pos = sphere.getAttribute('position')
    const cases: [number, number][] = [[0, 0], [45, 90], [-30, -120], [18, -134], [-5, 138], [18, 77], [60, 180], [-60, -180]]
    for (const [lat, lon] of cases) {
      const { u, v } = uvFromLatLon(lat, lon)
      let found = -1
      for (let i = 0; i < uv.count; i++) {
        if (Math.abs(uv.getX(i) - u) < 1e-6 && Math.abs(uv.getY(i) - v) < 1e-6) {
          found = i
          break
        }
      }
      expect(found, `no sphere vertex at uv for ${lat}, ${lon}`).toBeGreaterThanOrEqual(0)
      const vertex = new Vector3().fromBufferAttribute(pos, found)
      expect(vertex.distanceTo(latLonToVector3(lat, lon, 1))).toBeLessThan(1e-3)
    }
  })
})
