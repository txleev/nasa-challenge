import { Vector3 } from 'three'

it('runs', () => expect(1 + 1).toBe(2))

it('toBeCloseToVec accepts near vectors and rejects far ones', () => {
  expect(new Vector3(1, 2, 3)).toBeCloseToVec(new Vector3(1, 2, 3.0000001))
  expect(new Vector3(1, 2, 3)).not.toBeCloseToVec(new Vector3(1, 2, 3.5))
})
