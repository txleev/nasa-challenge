import { meteorEnvelope, nextMeteorDelay } from './space'

describe('falling stars', () => {
  it('fade in and out over their life and are gone outside it', () => {
    expect(meteorEnvelope(-0.1)).toBe(0)
    expect(meteorEnvelope(0)).toBe(0)
    expect(meteorEnvelope(0.5)).toBeCloseTo(1, 9)
    expect(meteorEnvelope(1)).toBeCloseTo(0, 9)
    expect(meteorEnvelope(1.2)).toBe(0)
  })

  it('arrive every few seconds, not in a constant stream', () => {
    expect(nextMeteorDelay(0)).toBeCloseTo(2.5, 9)
    expect(nextMeteorDelay(1)).toBeCloseTo(9, 9)
    for (const r of [0.1, 0.4, 0.9]) {
      expect(nextMeteorDelay(r)).toBeGreaterThan(2.4)
      expect(nextMeteorDelay(r)).toBeLessThan(9.1)
    }
  })
})
