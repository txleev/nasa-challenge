import { capturePointer, releasePointer } from './pointerCapture'

const notFound = () => {
  throw new DOMException('No active pointer with the given id is found.', 'NotFoundError')
}

it('captures and releases through the element when the browser allows it', () => {
  const calls: string[] = []
  const element = {
    setPointerCapture: (id: number) => calls.push(`set ${id}`),
    releasePointerCapture: (id: number) => calls.push(`release ${id}`),
  }
  capturePointer(element, 4)
  releasePointer(element, 4)
  expect(calls).toEqual(['set 4', 'release 4'])
})

it('carries on when the pointer is already gone, so a drag or pinch is not aborted', () => {
  const element = { setPointerCapture: notFound, releasePointerCapture: notFound }
  expect(() => capturePointer(element, 9)).not.toThrow()
  expect(() => releasePointer(element, 9)).not.toThrow()
})

it('carries on when the element has no capture support', () => {
  expect(() => capturePointer({}, 1)).not.toThrow()
  expect(() => releasePointer({}, 1)).not.toThrow()
})

it('does not hide other errors', () => {
  const element = {
    setPointerCapture: () => {
      throw new TypeError('boom')
    },
  }
  expect(() => capturePointer(element, 1)).toThrow('boom')
})
