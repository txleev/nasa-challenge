/**
 * True when the browser can create a WebGL2 context. Never throws.
 * three.js 0.187 only requests WebGL2, so a WebGL1-only browser must take the fallback path too.
 */
export function hasWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas')
    return Boolean(canvas.getContext('webgl2'))
  } catch {
    return false
  }
}
