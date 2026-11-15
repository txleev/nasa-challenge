import { renderHook } from '@testing-library/react'
import { useReducedMotion } from './useReducedMotion'

afterEach(() => vi.unstubAllGlobals())

const stubMatchMedia = (matches: boolean) =>
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))

it('is false when the browser has no matchMedia', () => {
  vi.stubGlobal('matchMedia', undefined)
  expect(renderHook(() => useReducedMotion()).result.current).toBe(false)
})

it('follows prefers-reduced-motion', () => {
  stubMatchMedia(true)
  expect(renderHook(() => useReducedMotion()).result.current).toBe(true)
  stubMatchMedia(false)
  expect(renderHook(() => useReducedMotion()).result.current).toBe(false)
})
