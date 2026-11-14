import { flightBlend, type Blend } from './blend'

const KINDS = ['descend', 'ascend'] as const

it.each(KINDS)('%s starts exactly where the previous blend left off', (kind) => {
  // Reversing at 30% of a descent: the patch is still invisible and the camera roll is only part way.
  const start: Blend = { opacity: 0, up: 0.2 }
  expect(flightBlend(kind, 0, start)).toEqual(start)
  const midAscent: Blend = { opacity: 0.6, up: 0.7 }
  expect(flightBlend(kind, 0, midAscent)).toEqual(midAscent)
})

it('a descent ends fully faded in and rolled to the surface; an ascent ends faded out and rolled to orbit', () => {
  const start: Blend = { opacity: 0.3, up: 0.4 }
  expect(flightBlend('descend', 1, start)).toEqual({ opacity: 1, up: 1 })
  expect(flightBlend('ascend', 1, start)).toEqual({ opacity: 0, up: 0 })
})

it.each(KINDS)('%s moves monotonically from start to its end', (kind) => {
  const start: Blend = { opacity: 0.3, up: 0.4 }
  const sign = kind === 'descend' ? 1 : -1
  let previous = flightBlend(kind, 0, start)
  for (let i = 1; i <= 20; i++) {
    const next = flightBlend(kind, i / 20, start)
    expect(sign * (next.opacity - previous.opacity)).toBeGreaterThanOrEqual(-1e-9)
    expect(sign * (next.up - previous.up)).toBeGreaterThanOrEqual(-1e-9)
    previous = next
  }
})

it('a descent that begins with the patch already fully visible keeps it visible', () => {
  for (let i = 0; i <= 10; i++) expect(flightBlend('descend', i / 10, { opacity: 1, up: 1 }).opacity).toBe(1)
})
