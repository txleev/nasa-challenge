import { useEffect, useRef } from 'react'
import type { Location } from '../data/locations'
import { STRINGS } from '../data/strings'
import { formatCoords } from '../lib/geo'

interface PlaceListProps {
  locations: readonly Location[]
  activeId: string | null
  hoveredId: string | null
  onSelect(id: string): void
  onHover(id: string | null): void
  /** Moves keyboard focus to this place's button whenever the value changes to an id. */
  focusId?: string | null
}

export function PlaceList({ locations, activeId, hoveredId, onSelect, onHover, focusId }: PlaceListProps) {
  const navRef = useRef<HTMLElement>(null)

  useEffect(() => {
    if (!focusId) return
    navRef.current?.querySelector<HTMLButtonElement>(`button[data-id="${focusId}"]`)?.focus()
  }, [focusId])

  return (
    <nav ref={navRef} className="place-list" aria-label={STRINGS.listLabel}>
      <ul>
        {locations.map((loc) => (
          <li key={loc.id}>
            <button
              type="button"
              data-id={loc.id}
              aria-current={loc.id === activeId ? 'true' : undefined}
              data-hovered={loc.id === hoveredId ? 'true' : undefined}
              onClick={() => onSelect(loc.id)}
              onMouseEnter={() => onHover(loc.id)}
              onMouseLeave={() => onHover(null)}
              onFocus={() => onHover(loc.id)}
              onBlur={() => onHover(null)}
            >
              <span className="place-name">{loc.name}</span>
              <span className="place-meta">{formatCoords(loc.lat, loc.lon)}</span>
            </button>
          </li>
        ))}
      </ul>
    </nav>
  )
}
