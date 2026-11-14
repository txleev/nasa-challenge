import '@testing-library/jest-dom/vitest'
import type { Vector3 } from 'three'
import { expect } from 'vitest'

declare module 'vitest' {
  interface Matchers<R extends void | Promise<void> = void | Promise<void>, T = unknown> {
    /** Compares x, y, z to `precision` decimal places (default 4). */
    toBeCloseToVec(expected: Vector3, precision?: number): R
  }
}

expect.extend({
  toBeCloseToVec(received: Vector3, expected: Vector3, precision = 4) {
    const tolerance = 10 ** -precision / 2
    const diff = Math.max(
      Math.abs(received.x - expected.x),
      Math.abs(received.y - expected.y),
      Math.abs(received.z - expected.z),
    )
    const fmt = (v: Vector3) => `(${v.x}, ${v.y}, ${v.z})`
    return {
      pass: diff < tolerance,
      message: () => `expected ${fmt(received)} ${diff < tolerance ? 'not ' : ''}to be close to ${fmt(expected)}`,
    }
  },
})
