import { Texture, Vector3 } from 'three'
import { createRealTerrainMaterial, setTerrainLayer } from './terrainMaterial'

const sun = { value: new Vector3(0, 1, 0) }
const textures = { image: new Texture(), tint: new Texture() }

it('starts on the photo layer with the height range it was given', () => {
  const m = createRealTerrainMaterial(sun, textures, 0.12, { min: -4500, max: 1200 })
  expect(m.uniforms.uLayer.value).toBe(0)
  expect(m.uniforms.uHeightMin.value).toBe(-4500)
  expect(m.uniforms.uHeightMax.value).toBe(1200)
})

it('switches between the photo and elevation layers', () => {
  const m = createRealTerrainMaterial(sun, textures, 0.12, { min: 0, max: 1 })
  setTerrainLayer(m, 'elevation')
  expect(m.uniforms.uLayer.value).toBe(1)
  setTerrainLayer(m, 'photo')
  expect(m.uniforms.uLayer.value).toBe(0)
})

it('ignores materials without layers (the procedural surface)', () => {
  const m = createRealTerrainMaterial(sun, textures, 0.12, { min: 0, max: 1 })
  delete (m.uniforms as Record<string, unknown>).uLayer
  expect(() => setTerrainLayer(m, 'elevation')).not.toThrow()
})

it('never divides by a zero height range', () => {
  const m = createRealTerrainMaterial(sun, textures, 0.12, { min: 5, max: 5 })
  expect(m.uniforms.uHeightMax.value).toBeGreaterThan(m.uniforms.uHeightMin.value)
})
