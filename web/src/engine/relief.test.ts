import { DataUtils, HalfFloatType, LinearFilter, RedFormat, RepeatWrapping, ClampToEdgeWrapping } from 'three'
import { describe, expect, it } from 'vitest'
import { MARS_RADIUS_KM } from './constants'
import { GlobalElevation } from './globalElevation'
import { createElevationTexture, createReliefUniforms, GLOBE_EXAGGERATION, reliefExaggeration, worldPerKm } from './relief'

const elevation = () =>
  // 4 x 2 grid: quantised 0 and 65535 map to -2 km and +6 km.
  new GlobalElevation({ width: 4, height: 2, heightMinM: -2000, heightMaxM: 6000 }, new Uint16Array([0, 65535, 0, 65535, 32768, 0, 0, 0]))

describe('relief', () => {
  it('turns kilometres into world units at an exaggeration', () => {
    expect(worldPerKm(1)).toBeCloseTo(1 / MARS_RADIUS_KM, 12)
    expect(worldPerKm(5)).toBeCloseTo(5 / MARS_RADIUS_KM, 12)
  })

  it('uses the globe exaggeration in orbit and the site exaggeration under a fully shown site map', () => {
    expect(reliefExaggeration(null, 0)).toBe(GLOBE_EXAGGERATION)
    expect(reliefExaggeration(4, 0)).toBe(GLOBE_EXAGGERATION)
    expect(reliefExaggeration(4, 1)).toBe(4)
    expect(reliefExaggeration(3, 0.5)).toBeCloseTo((GLOBE_EXAGGERATION + 3) / 2, 12)
  })

  it('keeps the global map in kilometres, north row first', () => {
    const km = elevation().kilometres()
    expect(km).toHaveLength(8)
    expect(km[0]).toBeCloseTo(-2, 6)
    expect(km[1]).toBeCloseTo(6, 6)
    expect(km[4]).toBeCloseTo(-2 + (8 * 32768) / 65535, 6)
  })

  it('makes a filterable half-float texture that wraps in longitude only', () => {
    const texture = createElevationTexture(elevation())
    expect(texture.image.width).toBe(4)
    expect(texture.image.height).toBe(2)
    expect(texture.format).toBe(RedFormat)
    expect(texture.type).toBe(HalfFloatType)
    expect(texture.wrapS).toBe(RepeatWrapping)
    expect(texture.wrapT).toBe(ClampToEdgeWrapping)
    expect(texture.minFilter).toBe(LinearFilter)
    expect(texture.generateMipmaps).toBe(false)
    expect(texture.flipY).toBe(false)
    expect(DataUtils.fromHalfFloat((texture.image.data as Uint16Array)[1])).toBeCloseTo(6, 2)
  })

  it('starts flat until the map arrives', () => {
    const u = createReliefUniforms()
    expect(u.uReliefOn.value).toBe(0)
    expect(u.uReliefScale.value).toBeCloseTo(worldPerKm(GLOBE_EXAGGERATION), 12)
  })
})
