/** What the scene shows while flying: how visible the terrain patch is, and how far the camera has rolled to the surface's up. */
export interface Blend {
  opacity: number
  up: number
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v))
const smoothstep = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a))
  return t * t * (3 - 2 * t)
}

/**
 * Blend values at progress `t` (0 to 1) of a flight that began from `start`.
 * Interpolating from `start`, not from a fixed 0 or 1, is what keeps a reversal mid-flight free of jumps.
 *
 * A descent fades the patch in over its last 40%; an ascent fades it out over its first 40%.
 * The camera roll follows the whole flight.
 */
export function flightBlend(kind: 'descend' | 'ascend', t: number, start: Blend): Blend {
  const eased = smoothstep(0, 1, t)
  if (kind === 'descend') {
    return {
      opacity: start.opacity + (1 - start.opacity) * smoothstep(0.6, 1, t),
      up: start.up + (1 - start.up) * eased,
    }
  }
  return {
    opacity: start.opacity * (1 - smoothstep(0, 0.4, t)),
    up: start.up * (1 - eased),
  }
}
