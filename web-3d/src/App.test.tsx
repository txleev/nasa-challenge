import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from './App'
import { getLocation } from './data/locations'
import { STRINGS } from './data/strings'
import { formatCoords } from './lib/geo'
import { hasWebGL } from './lib/webgl'

vi.mock('./components/MarsCanvas', () => ({
  MarsCanvas: (props: {
    onFlightEnd: () => void
    onUnavailable: () => void
    layer: string
    waypointMode: boolean
    waypoints: unknown[]
    onViewInfo: (info: unknown) => void
    onGroundClick: (point: unknown) => void
    onRouteStats: (stats: unknown) => void
    travelMode: string
  }) => (
    <>
      <output aria-label="scene layer">{props.layer}</output>
      <output aria-label="scene waypoints">{`${props.waypointMode ? 'adding' : 'idle'} ${props.waypoints.length}`}</output>
      <output aria-label="scene travel mode">{props.travelMode}</output>
      <button onClick={() => props.onViewInfo({ metresPerPixel: 10, cursor: { lat: 18.47, lon: 77.43, metres: -2604.4 } })}>report view</button>
      <button onClick={() => props.onGroundClick({ lat: 18.4, lon: 77.4, metres: -2500 })}>ground click</button>
      <button
        onClick={() =>
          props.onRouteStats({
            metres: 12_345,
            ascent: 300,
            descent: 200,
            seconds: 4 * 3600 + 10 * 60,
            maxSlopeDeg: 17.6,
            blocked: false,
            legs: [
              { metres: 5_000, ascent: 100, descent: 50, seconds: 3600, maxSlopeDeg: 12, blocked: false, points: [] },
              { metres: 7_345, ascent: 200, descent: 150, seconds: 3 * 3600 + 600, maxSlopeDeg: 17.6, blocked: false, points: [] },
            ],
          })
        }
      >
        route stats
      </button>
      <button
        onClick={() =>
          props.onRouteStats({
            metres: 1000, ascent: 0, descent: 0, seconds: 600, maxSlopeDeg: 40, blocked: true,
            legs: [{ metres: 1000, ascent: 0, descent: 0, seconds: 600, maxSlopeDeg: 40, blocked: true, points: [] }],
          })
        }
      >
        blocked route
      </button>
      <button onClick={props.onFlightEnd}>finish flight</button>
      <button onClick={props.onUnavailable}>scene failed</button>
    </>
  ),
}))
vi.mock('./lib/webgl', () => ({ hasWebGL: vi.fn(() => true) }))

beforeEach(() => vi.mocked(hasWebGL).mockReturnValue(true))

const list = () => screen.queryByRole('navigation', { name: 'Places on Mars' })
const back = () => screen.queryByRole('button', { name: 'Back to orbit' })
const dossier = () => screen.queryByRole('complementary')
const jezero = getLocation('jezero')!

it('descends, shows the dossier, and returns', async () => {
  render(<App />)
  expect(list()).toBeInTheDocument()
  expect(back()).not.toBeInTheDocument()

  await userEvent.click(screen.getByRole('button', { name: /jezero crater/i }))
  expect(back()).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'Jezero Crater' })).toBeInTheDocument()
  expect(list()).not.toBeInTheDocument()
  expect(dossier()).not.toBeInTheDocument()

  await userEvent.click(screen.getByRole('button', { name: 'finish flight' }))
  expect(dossier()).toHaveAccessibleName(/jezero crater/i)
  expect(screen.getByText('About 48 km')).toBeInTheDocument()
  expect(screen.getByText(formatCoords(jezero.lat, jezero.lon))).toBeInTheDocument()

  await userEvent.keyboard('{Escape}')
  expect(list()).toBeInTheDocument()
  expect(back()).not.toBeInTheDocument()

  await userEvent.click(screen.getByRole('button', { name: 'finish flight' }))
  expect(dossier()).not.toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: 'Jezero Crater' })).not.toBeInTheDocument()
})

it('Escape in orbit does nothing', async () => {
  render(<App />)
  await userEvent.keyboard('{Escape}')
  expect(list()).toBeInTheDocument()
  expect(back()).not.toBeInTheDocument()
})

it('Back to orbit button reverses a descent', async () => {
  render(<App />)
  await userEvent.click(screen.getByRole('button', { name: /gale crater/i }))
  await userEvent.click(back()!)
  expect(list()).toBeInTheDocument()
})

it('without WebGL shows the alert, and the list and dossier still work', async () => {
  vi.mocked(hasWebGL).mockReturnValue(false)
  render(<App />)
  expect(screen.getByRole('alert')).toHaveTextContent(
    '3D view unavailable. Your browser could not start WebGL, so places are shown as a list.',
  )
  expect(screen.queryByRole('button', { name: 'finish flight' })).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: /olympus mons/i }))
  expect(dossier()).toHaveAccessibleName(/olympus mons/i)
  await userEvent.click(back()!)
  expect(list()).toBeInTheDocument()
  expect(dossier()).not.toBeInTheDocument()
})

it('without WebGL the notice and the title card share one container, so they flow instead of overlapping on phones', async () => {
  vi.mocked(hasWebGL).mockReturnValue(false)
  render(<App />)
  await userEvent.click(screen.getByRole('button', { name: /jezero crater/i }))
  const stack = screen.getByRole('alert').parentElement!
  expect(stack).toHaveClass('fallback-stack')
  expect(stack).toContainElement(screen.getByRole('heading', { name: 'Jezero Crater' }))
})

it('falls back to the alert and list when the scene fails to start after the probe passed', async () => {
  render(<App />)
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'scene failed' }))
  expect(screen.getByRole('alert')).toHaveTextContent('3D view unavailable.')
  expect(screen.queryByRole('button', { name: 'finish flight' })).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: /gale crater/i }))
  expect(dossier()).toHaveAccessibleName(/gale crater/i)
})

it('moves keyboard focus to Back to orbit on descent, and to the place on return', async () => {
  render(<App />)
  await userEvent.click(screen.getByRole('button', { name: /jezero crater/i }))
  expect(back()).toHaveFocus()
  await userEvent.keyboard('{Escape}')
  expect(screen.getByRole('button', { name: /jezero crater/i })).toHaveFocus()
})

it('shows the pan and zoom hint on the surface only', async () => {
  render(<App />)
  const hint = () => screen.queryByText('Drag to move. Scroll or pinch to zoom. Right-drag or twist to turn.')
  expect(hint()).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: /gale crater/i }))
  expect(hint()).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'finish flight' }))
  expect(hint()).toBeInTheDocument()
  await userEvent.click(back()!)
  expect(hint()).not.toBeInTheDocument()
})

it('credits the globe imagery in orbit and the site data on the surface', async () => {
  render(<App />)
  expect(screen.getByText(/Viking MDIM 2\.1 colour mosaic/)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: /jezero crater/i }))
  await userEvent.click(screen.getByRole('button', { name: 'finish flight' }))
  expect(screen.getByText(/Mars 2020 terrain-relative-navigation/)).toBeInTheDocument()
  expect(screen.queryByText(/colour mosaic, NASA \/ USGS, via NASA Trek/)).not.toBeInTheDocument()
})

it('credits nothing misleading when 3D is unavailable', () => {
  vi.mocked(hasWebGL).mockReturnValue(false)
  render(<App />)
  expect(screen.queryByText(/Viking MDIM/)).not.toBeInTheDocument()
})


it('switches the surface between the photo and the elevation layer', async () => {
  render(<App />)
  const layers = () => screen.queryByRole('group', { name: 'Map layer' })
  expect(layers()).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: /gale crater/i }))
  await userEvent.click(screen.getByRole('button', { name: 'finish flight' }))
  const photo = screen.getByRole('button', { name: 'Photo' })
  const elevation = screen.getByRole('button', { name: 'Elevation' })
  expect(photo).toHaveAttribute('aria-pressed', 'true')
  expect(elevation).toHaveAttribute('aria-pressed', 'false')
  expect(screen.getByLabelText('scene layer')).toHaveTextContent('photo')
  await userEvent.click(elevation)
  expect(elevation).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByLabelText('scene layer')).toHaveTextContent('elevation')
  await userEvent.click(back()!)
  expect(layers()).not.toBeInTheDocument()
})

it('offers no layers without WebGL, since there is no map to colour', async () => {
  vi.mocked(hasWebGL).mockReturnValue(false)
  render(<App />)
  await userEvent.click(screen.getByRole('button', { name: /gale crater/i }))
  expect(screen.queryByRole('group', { name: 'Map layer' })).not.toBeInTheDocument()
})


it('shows a scale bar and the coordinates and altitude under the cursor on the surface', async () => {
  render(<App />)
  await userEvent.click(screen.getByRole('button', { name: /jezero crater/i }))
  await userEvent.click(screen.getByRole('button', { name: 'finish flight' }))
  await userEvent.click(screen.getByRole('button', { name: 'report view' }))
  expect(screen.getByText('1 km')).toBeInTheDocument()
  const cursor = screen.getByLabelText('Under the cursor')
  expect(cursor).toHaveTextContent('18.47° N, 77.43° E')
  expect(cursor).toHaveTextContent('−2,604 m')
  await userEvent.click(back()!)
  expect(screen.queryByText('1 km')).not.toBeInTheDocument()
})

it('plans a route in its own panel: waypoints, travel mode, totals, legs, then back to the facts', async () => {
  render(<App />)
  await userEvent.click(screen.getByRole('button', { name: /jezero crater/i }))
  await userEvent.click(screen.getByRole('button', { name: 'finish flight' }))
  const scene = () => screen.getByLabelText('scene waypoints')
  await userEvent.click(screen.getByRole('button', { name: 'Plan a route' }))
  const planner = screen.getByRole('complementary', { name: 'Route planner' })
  expect(screen.queryByText('Key facts')).not.toBeInTheDocument()
  // Opening the planner starts adding points straight away.
  expect(screen.getByRole('button', { name: 'Add waypoints' })).toHaveAttribute('aria-pressed', 'true')
  expect(scene()).toHaveTextContent('adding 0')
  await userEvent.click(screen.getByRole('button', { name: 'ground click' }))
  await userEvent.click(screen.getByRole('button', { name: 'ground click' }))
  await userEvent.click(screen.getByRole('button', { name: 'ground click' }))
  expect(scene()).toHaveTextContent('adding 3')

  expect(screen.getByLabelText('scene travel mode')).toHaveTextContent('foot')
  await userEvent.click(screen.getByRole('radio', { name: 'Crewed rover' }))
  expect(screen.getByLabelText('scene travel mode')).toHaveTextContent('rover')

  await userEvent.click(screen.getByRole('button', { name: 'route stats' }))
  expect(planner).toHaveTextContent('12.3 km')
  expect(planner).toHaveTextContent('4 h 10 min')
  expect(planner).toHaveTextContent('↑ 300 m')
  expect(planner).toHaveTextContent('18°')
  const legs = screen.getByRole('list', { name: 'Legs' })
  expect(legs.querySelectorAll('li')).toHaveLength(2)
  expect(legs).toHaveTextContent('5.0 km')

  await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
  expect(scene()).toHaveTextContent('adding 2')
  await userEvent.click(screen.getByRole('button', { name: 'Clear' }))
  expect(scene()).toHaveTextContent('adding 0')

  await userEvent.click(screen.getByRole('button', { name: 'Close route planner' }))
  expect(screen.getByText('Key facts')).toBeInTheDocument()
  expect(scene()).toHaveTextContent('idle 0')
})

it('warns when a leg has no route within the slope limit', async () => {
  render(<App />)
  await userEvent.click(screen.getByRole('button', { name: /gale crater/i }))
  await userEvent.click(screen.getByRole('button', { name: 'finish flight' }))
  await userEvent.click(screen.getByRole('button', { name: 'Plan a route' }))
  await userEvent.click(screen.getByRole('button', { name: 'blocked route' }))
  const planner = screen.getByRole('complementary', { name: 'Route planner' })
  expect(within(planner).getByRole('status')).toHaveTextContent(/too steep/i)
})

it('leaving the place drops the route', async () => {
  render(<App />)
  await userEvent.click(screen.getByRole('button', { name: /jezero crater/i }))
  await userEvent.click(screen.getByRole('button', { name: 'finish flight' }))
  await userEvent.click(screen.getByRole('button', { name: 'Plan a route' }))
  await userEvent.click(screen.getByRole('button', { name: 'ground click' }))
  await userEvent.click(back()!)
  expect(screen.getByLabelText('scene waypoints')).toHaveTextContent('idle 0')
})

it('names the app Submarsive with "mars" picked out', () => {
  render(<App />)
  const name = screen.getByRole('heading', { level: 1, name: 'Submarsive' })
  expect(name.querySelector('.wordmark-mars')).toHaveTextContent(/^mars$/)
})

it('does not tell people to drag the planet when there is no 3D planet', () => {
  vi.mocked(hasWebGL).mockReturnValue(false)
  render(<App />)
  expect(screen.queryByText(STRINGS.hint)).not.toBeInTheDocument()
})

it('shows the scale, coordinates and elevation in orbit too', async () => {
  render(<App />)
  await userEvent.click(screen.getByRole('button', { name: 'report view' }))
  expect(screen.getByText('1 km')).toBeInTheDocument()
  expect(screen.getByLabelText('Under the cursor')).toHaveTextContent('−2,604 m')
})
