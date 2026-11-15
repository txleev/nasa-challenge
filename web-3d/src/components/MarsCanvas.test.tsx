import { render } from '@testing-library/react'
import { MarsCanvas } from './MarsCanvas'

vi.mock('../engine/MarsScene', () => ({
  MarsScene: class {
    constructor() {
      throw new Error('Error creating WebGL context.')
    }
  },
}))

it('reports the 3D view as unavailable when the scene cannot be created, instead of crashing', () => {
  const onUnavailable = vi.fn()
  expect(() =>
    render(
      <MarsCanvas
        view={{ phase: 'orbit' }}
        hoveredId={null}
        reducedMotion={false}
        layer="photo"
        waypointMode={false}
        waypoints={[]}
        onViewInfo={() => {}}
        onGroundClick={() => {}}
        onRouteStats={() => {}}
        travelMode="foot"
        onPick={() => {}}
        onHover={() => {}}
        onFlightEnd={() => {}}
        onUnavailable={onUnavailable}
      />,
    ),
  ).not.toThrow()
  expect(onUnavailable).toHaveBeenCalledTimes(1)
})
