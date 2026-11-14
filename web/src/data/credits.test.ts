import { CREDITS } from './credits'
import { LOCATIONS } from './locations'

it('has a globe credit', () => {
  expect(CREDITS.globe.trim()).not.toBe('')
})

it.each(LOCATIONS.map((l) => l.id))('has a credit for %s that names its sources', (id) => {
  const line = CREDITS.sites[id]
  expect(line?.trim()).toBeTruthy()
  expect(line).toMatch(/Viking/)
})

it('has no credit for a place that does not exist', () => {
  expect(Object.keys(CREDITS.sites).sort()).toEqual(LOCATIONS.map((l) => l.id).sort())
})
