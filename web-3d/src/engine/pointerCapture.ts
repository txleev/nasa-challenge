/** The subset of Element we need, so tests and old browsers can pass something smaller. */
export interface CaptureTarget {
  setPointerCapture?: (pointerId: number) => void
  releasePointerCapture?: (pointerId: number) => void
}

/** Browsers throw NotFoundError when the pointer is no longer active; that must not abort a drag or pinch. */
function ignoreNotFound(action: () => void): void {
  try {
    action()
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error
  }
}

export function capturePointer(target: CaptureTarget, pointerId: number): void {
  ignoreNotFound(() => target.setPointerCapture?.(pointerId))
}

export function releasePointer(target: CaptureTarget, pointerId: number): void {
  ignoreNotFound(() => target.releasePointerCapture?.(pointerId))
}
