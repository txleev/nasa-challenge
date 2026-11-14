import { ringDrawCount, viewCovered } from './renderBudget'

describe('viewCovered', () => {
  const region = { lat0: 18, lon0: 77, latSpanDeg: 10, lonSpanDeg: 10.5 }
  const at = (lat: number, lon: number) => ({ lat, lon })

  it('is true when every corner of the view lands well inside the opaque part of the layer', () => {
    expect(viewCovered([at(18, 77), at(19, 78), at(17, 76), at(18.5, 76.5)], region, 0.2)).toBe(true)
  })

  it('is false when a corner sees sky', () => {
    expect(viewCovered([at(18, 77), null, at(17, 76), at(18, 77)], region, 0.2)).toBe(false)
  })

  it('is false when a corner lands in the fade band at the edge, where the globe shows through', () => {
    // 0.15 of the width from the north edge: inside the map but inside its 0.2 fade band
    expect(viewCovered([at(18, 77), at(23 - 1.5, 77), at(17, 76), at(18, 77)], region, 0.2)).toBe(false)
  })
})

describe('ringDrawCount', () => {
  it('draws only the open triangles while the layer inside is fully opaque', () => {
    expect(ringDrawCount(600, 1)).toBe(600)
  })

  it('draws everything while the layers are fading, or when the ring has no hidden part', () => {
    expect(ringDrawCount(600, 0.9)).toBe(Infinity)
    expect(ringDrawCount(undefined, 1)).toBe(Infinity)
  })
})
