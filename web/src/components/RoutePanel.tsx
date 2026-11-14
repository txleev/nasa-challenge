import { STRINGS } from '../data/strings'
import { formatAltitude, formatDistance } from '../engine/mapTools'

export interface RouteStats {
  metres: number
  ascent: number
  descent: number
}

interface RoutePanelProps {
  adding: boolean
  count: number
  stats: RouteStats | null
  onToggle(): void
  onUndo(): void
  onClear(): void
}

/** Waypoint controls and the route's length along the ground, climb and descent. */
export function RoutePanel({ adding, count, stats, onToggle, onUndo, onClear }: RoutePanelProps) {
  return (
    <section className="route-panel" aria-label={STRINGS.routeLabel}>
      <div className="route-actions">
        <button type="button" className="route-toggle" aria-pressed={adding} onClick={onToggle}>
          {STRINGS.addWaypoints}
        </button>
        <button type="button" onClick={onUndo} disabled={count === 0}>
          {STRINGS.undo}
        </button>
        <button type="button" onClick={onClear} disabled={count === 0}>
          {STRINGS.clear}
        </button>
      </div>
      {adding && count === 0 && <p className="route-hint">{STRINGS.routeHint}</p>}
      {count > 0 && (
        <p className="route-summary">
          <span>{count === 1 ? '1 waypoint' : `${count} waypoints`}</span>
          {stats && count > 1 && (
            <>
              <span>{formatDistance(stats.metres)}</span>
              <span>↑ {formatAltitude(stats.ascent)}</span>
              <span>↓ {formatAltitude(stats.descent)}</span>
            </>
          )}
        </p>
      )}
    </section>
  )
}
