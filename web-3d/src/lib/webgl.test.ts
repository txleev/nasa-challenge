import { hasWebGL } from './webgl'

afterEach(() => vi.restoreAllMocks())

it('is false when the browser cannot create a WebGL context', () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  expect(hasWebGL()).toBe(false)
})

it('is false when context creation throws', () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => {
    throw new Error('blocked')
  })
  expect(hasWebGL()).toBe(false)
})

it('probes webgl2 only, because three 0.187 cannot run on WebGL1', () => {
  const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as WebGL2RenderingContext)
  hasWebGL()
  expect(spy).toHaveBeenCalledWith('webgl2')
  expect(spy).not.toHaveBeenCalledWith('webgl')

  spy.mockImplementation(((kind: string) => (kind === 'webgl' ? {} : null)) as typeof HTMLCanvasElement.prototype.getContext)
  expect(hasWebGL()).toBe(false)
})

it('is true when a context is available', () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as WebGL2RenderingContext)
  expect(hasWebGL()).toBe(true)
})
