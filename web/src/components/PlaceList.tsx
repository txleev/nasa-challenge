import type { Location } from '../data/locations'
import { STRINGS } from '../data/strings'

interface PlaceListProps {
  locations: readonly Location[]
  activeId: string | null
  hoveredId: string | null
  onSelect(id: string): void
  onHover(id: string | null): void
}

export function PlaceList({ locations, activeId, hoveredId, onSelect, onHover }: PlaceListProps) {
  return (
    <nav className="place-list" aria-label={STRINGS.listLabel}>
      <ul>
        {locations.map((loc) => (
          <li key={loc.id}>
            <button
              type="button"
              aria-current={loc.id === activeId ? 'true' : undefined}
              data-hovered={loc.id === hoveredId ? 'true' : undefined}
              onClick={() => onSelect(loc.id)}
              onMouseEnter={() => onHover(loc.id)}
              onMouseLeave={() => onHover(null)}
              onFocus={() => onHover(loc.id)}
              onBlur={() => onHover(null)}
            >
              {loc.name}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  )
}
