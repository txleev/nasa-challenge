import { Vector3 } from 'three'
import { getLocation, LOCATIONS } from '../data/locations'
import { latLonToVector3 } from '../lib/geo'
import { MARS_RADIUS } from './constants'
import { heightField, ProceduralTerrainProvider } from './terrain'

const KINDS = ['volcano', 'crater'] as const
const JEZERO = getLocation('jezero')!

it.each(KINDS)('%s height is zero on the border, finite inside, and deterministic', (kind) => {
  const h = heightField(kind)
  for (let i = 0; i <= 20; i++) {
    const t = -1 + i / 10
    for (const [x, y] of [[t, 1], [t, -1], [1, t], [-1, t]]) expect(h(x, y)).toBeCloseTo(0, 6)
    expect(Number.isFinite(h(t, t / 2))).toBe(true)
    expect(Math.abs(h(t, t / 2))).toBeLessThan(1.5)
  }
  expect(h(0.31, -0.2)).toBe(h(0.31, -0.2))
  expect(heightField(kind)(0.31, -0.2)).toBe(h(0.31, -0.2))
})

it('has the shape of each feature', () => {
  expect(heightField('volcano')(0.15, 0)).toBeGreaterThan(0.5)
  expect(heightField('volcano')(0, 0)).toBeGreaterThan(0)
  expect(heightField('crater')(0, 0)).toBeLessThan(-0.3)
  expect(heightField('crater')(0.5, 0)).toBeGreaterThan(0)
})

it('builds a curvature-correct patch that meets the globe seamlessly', async () => {
  const segments = 8
  const { geometry, centerHeight } = await new ProceduralTerrainProvider({ segments }).getPatch(JEZERO)
  const pos = geometry.getAttribute('position')
  const n = segments + 1
  expect(pos.count).toBe(n * n)
  expect(geometry.getAttribute('normal').count).toBe(n * n)
  expect(geometry.getAttribute('uv').count).toBe(n * n)
  expect(geometry.getAttribute('aHeight').count).toBe(n * n)
  expect(geometry.index!.count).toBe(segments * segments * 6)

  const vertex = (i: number, j: number) => new Vector3().fromBufferAttribute(pos, j * n + i)
  for (let k = 0; k <= segments; k++) {
    for (const [i, j] of [[k, 0], [k, segments], [0, k], [segments, k]]) {
      expect(vertex(i, j).length()).toBeCloseTo(MARS_RADIUS, 5)
    }
  }
  const centre = vertex(segments / 2, segments / 2)
  expect(centre.length()).toBeCloseTo(MARS_RADIUS + centerHeight, 5)
  expect(centre.clone().normalize()).toBeCloseToVec(latLonToVector3(JEZERO.lat, JEZERO.lon, 1), 5)
  expect(centerHeight).toBeLessThan(0) // Jezero is a crater

  const normal = new Vector3().fromBufferAttribute(geometry.getAttribute('normal'), (segments / 2) * n + segments / 2)
  expect(normal.dot(centre.clone().normalize())).toBeGreaterThan(0.9) // faces outward
})

it('rounds an odd segment count up so a centre vertex exists', async () => {
  const { geometry } = await new ProceduralTerrainProvider({ segments: 7 }).getPatch(JEZERO)
  expect(geometry.getAttribute('position').count).toBe(81)
})

it('resolves a patch for every location', async () => {
  const provider = new ProceduralTerrainProvider({ segments: 8 })
  for (const l of LOCATIONS) await expect(provider.getPatch(l)).resolves.toBeDefined()
})

it('the procedural patch reports its height field, no imagery size and a 22% edge fade', async () => {
  const patch = await new ProceduralTerrainProvider({ segments: 8 }).getPatch(JEZERO)
  expect(patch.metersPerPixel).toBeNull()
  expect(patch.edgeFade).toBe(0.22)
  expect(patch.textures).toBeUndefined()
  expect(patch.heightAt(JEZERO.lat, JEZERO.lon)).toBeCloseTo(patch.centerHeight, 12)
  expect(patch.heightAt(JEZERO.lat + JEZERO.spanDeg, JEZERO.lon)).toBeNull()
})
