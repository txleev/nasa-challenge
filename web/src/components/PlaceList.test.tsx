import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { LOCATIONS } from '../data/locations'
import { PlaceList } from './PlaceList'

it('renders six buttons, keyboard-activatable, with the active one marked', async () => {
  const onSelect = vi.fn()
  render(<PlaceList locations={LOCATIONS} activeId="gale" hoveredId={null} onSelect={onSelect} onHover={() => {}} />)
  expect(screen.getByRole('navigation', { name: 'Places on Mars' })).toBeInTheDocument()
  expect(screen.getAllByRole('button')).toHaveLength(6)
  expect(screen.getByRole('button', { name: /gale crater/i })).toHaveAttribute('aria-current', 'true')
  expect(screen.getByRole('button', { name: /jezero crater/i })).not.toHaveAttribute('aria-current')
  await userEvent.tab()
  await userEvent.keyboard('{Enter}')
  expect(onSelect).toHaveBeenCalledWith('olympus-mons')
})

it('reports hover and focus so the matching pin can light up', async () => {
  const onHover = vi.fn()
  render(<PlaceList locations={LOCATIONS} activeId={null} hoveredId="hellas" onSelect={() => {}} onHover={onHover} />)
  const gale = screen.getByRole('button', { name: /gale crater/i })
  await userEvent.hover(gale)
  expect(onHover).toHaveBeenLastCalledWith('gale')
  await userEvent.unhover(gale)
  expect(onHover).toHaveBeenLastCalledWith(null)
  expect(screen.getByRole('button', { name: /hellas planitia/i })).toHaveAttribute('data-hovered', 'true')
})
