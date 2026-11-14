import { render, screen } from '@testing-library/react'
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
  }) => (
    <>
      <output aria-label="scene layer">{props.layer}</output>
      <output aria-label="scene waypoints">{`${props.waypointMode ? 'adding' : 'idle'} ${props.waypoints.length}`}</output>
      <button onClick={() => props.onViewInfo({ metresPerPixel: 10, cursor: { lat: 18.47, lon: 77.43, metres: -2604.4 } })}>report view</button>
      <button onClick={() => props.onGroundClick({ lat: 18.4, lon: 77.4, metres: -2500 })}>ground click</button>
      <button onClick={() => props.onRouteStats({ metres: 12_345, ascent: 300, descent: 200 })}>route stats</button>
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

it('adds waypoints by clicking the ground, shows the route, and undoes or clears it', async () => {
  render(<App />)
  await userEvent.click(screen.getByRole('button', { name: /jezero crater/i }))
  await userEvent.click(screen.getByRole('button', { name: 'finish flight' }))
  const scene = () => screen.getByLabelText('scene waypoints')
  const add = screen.getByRole('button', { name: 'Add waypoints' })
  expect(add).toHaveAttribute('aria-pressed', 'false')
  await userEvent.click(add)
  expect(add).toHaveAttribute('aria-pressed', 'true')
  expect(scene()).toHaveTextContent('adding 0')
  await userEvent.click(screen.getByRole('button', { name: 'ground click' }))
  await userEvent.click(screen.getByRole('button', { name: 'ground click' }))
  expect(scene()).toHaveTextContent('adding 2')
  await userEvent.click(screen.getByRole('button', { name: 'route stats' }))
  const route = screen.getByRole('region', { name: 'Route' })
  expect(route).toHaveTextContent('2 waypoints')
  expect(route).toHaveTextContent('12.3 km')
  expect(route).toHaveTextContent('↑ 300 m')
  expect(route).toHaveTextContent('↓ 200 m')
  await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
  expect(scene()).toHaveTextContent('adding 1')
  await userEvent.click(screen.getByRole('button', { name: 'Clear' }))
  expect(scene()).toHaveTextContent('adding 0')
  await userEvent.click(screen.getByRole('button', { name: 'ground click' }))
  await userEvent.click(back()!)
  expect(scene()).toHaveTextContent('idle 0')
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
