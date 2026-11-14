import { describe, expect, it } from 'vitest'
import { LOCATIONS } from '../data/locations'
import { MARS_RADIUS } from './constants'
import { createPins } from './pins'

describe('pins', () => {
  it('sit on the raised ground once heights are known', () => {
    const pins = createPins(LOCATIONS)
    const id = LOCATIONS[0].id
    const before = pins.positionOf(id)!.length()
    pins.setGround(() => 0.03)
    const after = pins.positionOf(id)!.length()
    expect(after - before).toBeCloseTo(0.03, 6)
    expect(after).toBeGreaterThan(MARS_RADIUS + 0.03)
  })
})
