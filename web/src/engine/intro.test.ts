import { introReady, introSunDirection, revealAmount, REVEAL_SECONDS } from './intro'

describe('opening reveal', () => {
  it('stays dark until the map is ready, then lights up over a few seconds', () => {
    expect(revealAmount(null, 5000, false)).toBe(0)
    expect(revealAmount(1000, 1000, false)).toBe(0)
    const mid = revealAmount(1000, 1000 + (REVEAL_SECONDS * 1000) / 2, false)
    expect(mid).toBeGreaterThan(0.3)
    expect(mid).toBeLessThan(0.7)
    expect(revealAmount(1000, 1000 + REVEAL_SECONDS * 1000, false)).toBe(1)
    expect(revealAmount(1000, 1e9, false)).toBe(1)
  })

  it('appears at once with reduced motion, but still only once the map is ready', () => {
    expect(revealAmount(null, 5000, true)).toBe(0)
    expect(revealAmount(1000, 1000, true)).toBe(1)
  })

  it('is ready when the map loaded or failed, or after a wait, so the planet never stays dark', () => {
    expect(introReady({ loaded: 0, failed: 0 }, 1000)).toBe(false)
    expect(introReady({ loaded: 1, failed: 0 }, 100)).toBe(true)
    expect(introReady({ loaded: 0, failed: 1 }, 100)).toBe(true)
    expect(introReady({ loaded: 0, failed: 0 }, 9000)).toBe(true)
    expect(introReady(null, 0)).toBe(true)
  })

  it('moves the light from behind the planet to its usual place', () => {
    const dark = introSunDirection(0)
    const lit = introSunDirection(1)
    expect(dark.z).toBeLessThan(0) // behind, as seen from the camera
    expect(lit.toArray().map((v) => +v.toFixed(6))).toEqual([-0.6, 0.4, 0.7].map((v) => +(v / Math.hypot(0.6, 0.4, 0.7)).toFixed(6)))
    expect(introSunDirection(0.5).length()).toBeCloseTo(1, 9)
  })
})
