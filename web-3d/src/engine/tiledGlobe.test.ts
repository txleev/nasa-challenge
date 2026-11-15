import { Texture, Vector3 } from 'three'
import { latLonToVector3 } from '../lib/geo'
import { WmtsImageryProvider } from './imagery'
import type { SunUniform } from './planet'
import { tileBounds, visibleTiles, zoomForDistance, type TileGrid } from './tiles'
import { TiledGlobe, tileGeometry, type TileTextureLoader } from './tiledGlobe'

const provider = new WmtsImageryProvider({
  template: 'https://tiles.example/{z}/{y}/{x}.jpg',
  maxZoom: 6,
  tileSize: 256,
  z0Columns: 2,
  z0Rows: 1,
  attribution: 'Test imagery',
})
const sun = (): SunUniform => ({ value: new Vector3(0, 0, 1) })
const flush = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve()
}

/** A loader whose requests stay open until the test settles them. */
function controlledLoader() {
  const calls: { url: string; texture: Texture; resolve(): void; reject(error: Error): void; signal: AbortSignal }[] = []
  const load: TileTextureLoader = (url, signal) =>
    new Promise<Texture>((resolve, reject) => {
      const texture = new Texture()
      calls.push({ url, texture, signal, resolve: () => resolve(texture), reject })
    })
  return { calls, load }
}

const urlOf = (id: { z: number; x: number; y: number }) => provider.tileUrl(id.z, id.x, id.y)
const tileUnder = (grid: TileGrid, z: number, lat: number, lon: number) => ({
  z,
  x: Math.min(grid.columns(z) - 1, Math.floor(((lon + 180) / 360) * grid.columns(z))),
  y: Math.min(grid.rows(z) - 1, Math.floor(((90 - lat) / 180) * grid.rows(z))),
})

describe('TiledGlobe requests', () => {
  it('asks for the zoom 0 backdrop and the visible tiles at the zoom for the camera distance, and nothing on the far side', () => {
    const { calls, load } = controlledLoader()
    const globe = new TiledGlobe(provider, sun(), load, { maxConcurrent: 10_000, maxTiles: 10_000 })
    const camera = latLonToVector3(0, 0, 1.3)
    globe.update(camera)

    const z = zoomForDistance(provider, 1.3)
    expect(z).toBeGreaterThan(0)
    const expected = new Set([...visibleTiles(provider, 0, camera), ...visibleTiles(provider, z, camera)].map(urlOf))
    expect(new Set(calls.map((c) => c.url))).toEqual(expected)
    const requested = new Set(calls.map((c) => c.url))
    expect(requested.has(urlOf(tileUnder(provider, z, 0, 0)))).toBe(true)
    expect(requested.has(urlOf(tileUnder(provider, z, 0, 180)))).toBe(false)
    expect(requested.has(urlOf(tileUnder(provider, 0, 0, 0)))).toBe(true)
    globe.dispose()
  })

  it('never has more loads in flight than maxConcurrent, and starts the next one as each finishes', async () => {
    const { calls, load } = controlledLoader()
    const globe = new TiledGlobe(provider, sun(), load, { maxConcurrent: 2 })
    globe.update(latLonToVector3(10, 20, 1.2))
    expect(calls).toHaveLength(2)
    expect(globe.stats.pending).toBe(2)
    calls[0].resolve()
    await flush()
    expect(calls).toHaveLength(3)
    expect(globe.stats.pending).toBe(2)
    expect(globe.stats.loaded).toBe(1)
    globe.dispose()
  })

  it('asks for the tiles nearest the camera first when more are visible than it will keep', () => {
    const { calls, load } = controlledLoader()
    const globe = new TiledGlobe(provider, sun(), load, { maxConcurrent: 10_000, maxTiles: 6 })
    globe.update(latLonToVector3(0, 0, 1.15))
    expect(calls.length).toBeLessThanOrEqual(6)
    const z = zoomForDistance(provider, 1.15)
    expect(calls.map((c) => c.url)).toContain(urlOf(tileUnder(provider, z, 0, 0)))
    globe.dispose()
  })

  it('counts a failed tile once, does not throw, and never asks for that tile again', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const loader = vi.fn<TileTextureLoader>(() => Promise.reject(new Error('404')))
    const globe = new TiledGlobe(provider, sun(), loader, { maxConcurrent: 10_000 })
    const camera = latLonToVector3(0, 0, 3.2)
    globe.update(camera)
    await flush()
    const first = loader.mock.calls.length
    expect(first).toBeGreaterThan(0)
    expect(globe.stats.failed).toBe(first)
    expect(globe.stats.pending).toBe(0)
    globe.update(camera)
    globe.update(latLonToVector3(0, 1, 3.2))
    await flush()
    expect(loader.mock.calls.length).toBe(first)
    expect(warn).toHaveBeenCalledTimes(first) // one warning per failed tile, no more
    warn.mockRestore()
    globe.dispose()
  })
})

describe('TiledGlobe lifetime', () => {
  it('ignores a load that finishes after dispose, and disposes its texture', async () => {
    const { calls, load } = controlledLoader()
    const globe = new TiledGlobe(provider, sun(), load, { maxConcurrent: 1 })
    globe.update(latLonToVector3(0, 0, 3.2))
    const late = calls[0]
    const spy = vi.spyOn(late.texture, 'dispose')
    globe.dispose()
    expect(late.signal.aborted).toBe(true)
    late.resolve()
    await flush()
    expect(spy).toHaveBeenCalledTimes(1)
    expect(globe.group.children).toHaveLength(0)
    expect(globe.stats.loaded).toBe(0)
    expect(calls).toHaveLength(1) // nothing new was started
  })

  it('keeps at most maxTiles loaded and disposes the textures it lets go of', async () => {
    const textures: Texture[] = []
    const load: TileTextureLoader = async () => {
      const t = new Texture()
      vi.spyOn(t, 'dispose')
      textures.push(t)
      return t
    }
    const disposedCount = () => textures.filter((t) => vi.mocked(t.dispose).mock.calls.length > 0).length
    const globe = new TiledGlobe(provider, sun(), load, { maxConcurrent: 100, maxTiles: 4 })
    for (const lon of [-150, -60, 30, 120, -150, 60]) {
      globe.update(latLonToVector3(0, lon, 1.15))
      await flush()
      expect(globe.stats.loaded).toBeLessThanOrEqual(4)
    }
    expect(textures.length).toBeGreaterThan(4)
    expect(disposedCount()).toBe(textures.length - globe.stats.loaded)
    globe.dispose()
    expect(disposedCount()).toBe(textures.length)
    expect(globe.group.children).toHaveLength(0)
  })

  it('shows only the tiles that are currently visible', async () => {
    const { calls, load } = controlledLoader()
    const globe = new TiledGlobe(provider, sun(), load, { maxConcurrent: 10_000 })
    globe.update(latLonToVector3(0, 0, 1.3))
    calls.forEach((c) => c.resolve())
    await flush()
    const shown = () => globe.group.children.filter((m) => m.visible).length
    const atFront = shown()
    expect(atFront).toBeGreaterThan(1)
    globe.update(latLonToVector3(0, 180, 1.3)) // now the first tiles face away
    expect(shown()).toBeLessThan(globe.group.children.length)
    globe.dispose()
  })
})

describe('tileGeometry', () => {
  const grid = provider
  const vertex = (g: ReturnType<typeof tileGeometry>, i: number, j: number, segments: number) =>
    new Vector3().fromBufferAttribute(g.getAttribute('position'), j * (segments + 1) + i)

  it('puts the corner vertices on the unit sphere at the tile bounds', () => {
    const id = { z: 3, x: 5, y: 2 }
    const b = tileBounds(grid, id)
    const segments = 8
    const g = tileGeometry(grid, id, segments)
    expect(g.getAttribute('position').count).toBe((segments + 1) ** 2)
    const corners: [number, number, number, number][] = [
      [0, 0, b.latMax, b.lonMin],
      [segments, 0, b.latMax, b.lonMax],
      [0, segments, b.latMin, b.lonMin],
      [segments, segments, b.latMin, b.lonMax],
    ]
    for (const [i, j, lat, lon] of corners) {
      const v = vertex(g, i, j, segments)
      expect(v.length()).toBeCloseTo(1, 6)
      expect(v.distanceTo(latLonToVector3(lat, lon, 1))).toBeLessThan(1e-6)
    }
  })

  it('gives neighbouring tiles identical edge vertices, so there is no seam', () => {
    const segments = 6
    const west = tileGeometry(grid, { z: 4, x: 7, y: 3 }, segments)
    const east = tileGeometry(grid, { z: 4, x: 8, y: 3 }, segments)
    const north = tileGeometry(grid, { z: 4, x: 7, y: 2 }, segments)
    for (let k = 0; k <= segments; k++) {
      expect(vertex(west, segments, k, segments).toArray()).toEqual(vertex(east, 0, k, segments).toArray())
      expect(vertex(west, k, 0, segments).toArray()).toEqual(vertex(north, k, segments, segments).toArray())
    }
  })

  it('maps the tile to the full texture, north at the top, and faces outward', () => {
    const segments = 4
    const g = tileGeometry(grid, { z: 2, x: 3, y: 1 }, segments)
    const uv = g.getAttribute('uv')
    expect([uv.getX(0), uv.getY(0)]).toEqual([0, 1]) // north-west corner
    expect([uv.getX(segments), uv.getY(segments)]).toEqual([1, 1]) // north-east
    expect([uv.getX((segments + 1) * segments), uv.getY((segments + 1) * segments)]).toEqual([0, 0]) // south-west

    const index = g.getIndex()!
    const pos = g.getAttribute('position')
    for (let f = 0; f < index.count; f += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => new Vector3().fromBufferAttribute(pos, index.getX(f + k)))
      const normal = b.clone().sub(a).cross(c.clone().sub(a))
      expect(normal.dot(a.clone().add(b).add(c))).toBeGreaterThan(0)
    }
  })

  it('covers the whole globe with one tile when the grid is a single tile', () => {
    const whole: TileGrid = { maxZoom: 0, tileSize: 8192, columns: () => 1, rows: () => 1 }
    const b = tileBounds(whole, { z: 0, x: 0, y: 0 })
    expect(b).toEqual({ latMin: -90, latMax: 90, lonMin: -180, lonMax: 180 })
    expect(tileGeometry(whole, { z: 0, x: 0, y: 0 }, 4).getAttribute('position').count).toBe(25)
  })
})
