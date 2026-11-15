import { STRINGS } from '../data/strings'
import { formatAltitude, formatDistance } from '../engine/mapTools'
import { formatDuration, TRAVEL_MODES, type RoutePlan, type TravelMode } from '../engine/routing'

interface RoutePlannerProps {
  adding: boolean
  count: number
  plan: RoutePlan | null
  mode: TravelMode
  onMode(mode: TravelMode): void
  onToggleAdding(): void
  onUndo(): void
  onClear(): void
  onClose(): void
}

const MODES = Object.entries(TRAVEL_MODES) as [TravelMode, (typeof TRAVEL_MODES)[TravelMode]][]

/** The side panel for building a route: travel mode, waypoint controls, totals with an ETA, and each leg. */
export function RoutePlanner({ adding, count, plan, mode, onMode, onToggleAdding, onUndo, onClear, onClose }: RoutePlannerProps) {
  const spec = TRAVEL_MODES[mode]
  const shown = plan && plan.legs.length > 0 ? plan : null
  return (
    <aside className="dossier route-planner" aria-label={STRINGS.plannerTitle}>
      <header className="planner-header">
        <h3>{STRINGS.plannerTitle}</h3>
        <button type="button" className="planner-close" aria-label={STRINGS.closePlanner} onClick={onClose}>
          {STRINGS.close}
        </button>
      </header>

      <div className="travel-modes" role="radiogroup" aria-label={STRINGS.travelModeLabel}>
        {MODES.map(([value, m]) => (
          <button key={value} type="button" role="radio" aria-checked={mode === value} onClick={() => onMode(value)}>
            {m.label}
          </button>
        ))}
      </div>

      <div className="route-actions">
        <button type="button" aria-pressed={adding} onClick={onToggleAdding}>
          {STRINGS.addWaypoints}
        </button>
        <button type="button" onClick={onUndo} disabled={count === 0}>
          {STRINGS.undo}
        </button>
        <button type="button" onClick={onClear} disabled={count === 0}>
          {STRINGS.clear}
        </button>
      </div>

      {count < 2 && <p className="route-hint">{STRINGS.plannerHint}</p>}

      {shown && (
        <>
          <dl className="route-totals">
            <div className="route-total-main">
              <dt>Distance</dt>
              <dd>{formatDistance(shown.metres)}</dd>
            </div>
            <div className="route-total-main">
              <dt>Time on the move</dt>
              <dd>{formatDuration(shown.seconds, spec.hoursPerSol)}</dd>
            </div>
            <div>
              <dt>Climb</dt>
              <dd>↑ {formatAltitude(shown.ascent)}</dd>
            </div>
            <div>
              <dt>Descent</dt>
              <dd>↓ {formatAltitude(shown.descent)}</dd>
            </div>
            <div>
              <dt>Steepest</dt>
              <dd>{Math.round(shown.maxSlopeDeg)}°</dd>
            </div>
          </dl>
          {shown.blocked && (
            <p className="route-warning" role="status">
              {STRINGS.blockedRoute}
            </p>
          )}
          <ol className="route-legs" aria-label={STRINGS.legsLabel}>
            {shown.legs.map((leg, i) => (
              <li key={i} data-blocked={leg.blocked}>
                <span className="leg-name">
                  {i + 1} to {i + 2}
                </span>
                <span>{formatDistance(leg.metres)}</span>
                <span>{formatDuration(leg.seconds, spec.hoursPerSol)}</span>
              </li>
            ))}
          </ol>
        </>
      )}

      <p className="route-assumption">{spec.assumption}</p>
    </aside>
  )
}
