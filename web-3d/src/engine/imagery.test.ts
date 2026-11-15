import { StaticImageryProvider, WmtsImageryProvider } from './imagery'

describe('WmtsImageryProvider', () => {
  const trek = new WmtsImageryProvider({
    template: 'https://tiles.example/{z}/{y}/{x}.jpg',
    maxZoom: 7,
    tileSize: 256,
    z0Columns: 2,
    z0Rows: 1,
    attribution: 'Test imagery',
  })

  it('fills the template placeholders', () => {
    expect(trek.tileUrl(2, 3, 1)).toBe('https://tiles.example/2/1/3.jpg')
  })

  it('doubles the grid with every zoom, starting from the zoom 0 layout', () => {
    expect([trek.columns(0), trek.rows(0)]).toEqual([2, 1])
    expect([trek.columns(7), trek.rows(7)]).toEqual([256, 128])
    expect(trek.maxZoom).toBe(7)
    expect(trek.tileSize).toBe(256)
  })
})

describe('StaticImageryProvider', () => {
  const provider = new StaticImageryProvider({ url: '/mars-8k.jpg', tileSize: 8192, attribution: 'Test imagery' })

  it('is one tile that covers the whole globe', () => {
    expect([provider.columns(0), provider.rows(0), provider.maxZoom]).toEqual([1, 1, 0])
  })

  it('answers every tile request with the same image', () => {
    expect(provider.tileUrl(0, 0, 0)).toBe('/mars-8k.jpg')
  })
})
