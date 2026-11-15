import { Vector3 } from 'three'

/**
 * The opening: Mars waits in shadow until its real map has loaded, then the Sun comes round from behind it and lights
 * it up. Pure timing and direction maths; the scene applies them.
 */

export const REVEAL_SECONDS = 3.2
/** Give up waiting for the map after this long and light whatever is there. */
const MAX_WAIT_MS = 8000

/** The usual light, from the camera's upper left (camera space). */
const LIT = new Vector3(-0.6, 0.4, 0.7).normalize()
/** Behind the planet and a little to the right, so only a thin rim catches light. */
const DARK = new Vector3(0.45, 0.2, -1).normalize()

/** 0 (dark) to 1 (fully lit). `readyAt` is when the map became ready (ms), or null while waiting. Eased. */
export function revealAmount(readyAt: number | null, now: number, reducedMotion: boolean): number {
  if (readyAt === null) return 0
  if (reducedMotion) return 1
  const t = Math.min(1, Math.max(0, (now - readyAt) / (REVEAL_SECONDS * 1000)))
  return t * t * (3 - 2 * t)
}

/** Ready once the globe map has loaded or failed (then the drawn planet is shown), or after `MAX_WAIT_MS`. */
export function introReady(stats: { loaded: number; failed: number } | null, elapsedMs: number): boolean {
  if (!stats) return true
  return stats.loaded > 0 || stats.failed > 0 || elapsedMs >= MAX_WAIT_MS
}

/** Light direction in camera space for a reveal amount: an even turn from behind the planet to the usual light. */
export function introSunDirection(reveal: number): Vector3 {
  const angle = DARK.angleTo(LIT)
  if (reveal >= 1) return LIT.clone()
  const axis = new Vector3().crossVectors(DARK, LIT).normalize()
  return DARK.clone().applyAxisAngle(axis, angle * Math.max(0, reveal))
}
