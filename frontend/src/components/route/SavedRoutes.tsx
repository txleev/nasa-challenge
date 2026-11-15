import { useEffect, useRef, useState } from 'react'
import type { SavedRoute } from '@/lib/savedRoutes'

interface Props {
  routes: SavedRoute[]
  onOpen: (r: SavedRoute) => void
  onDelete: (id: string) => void
}

/** "Saved (n)" button with a list of the user's saved routes. */
export default function SavedRoutes({ routes, onOpen, onDelete }: Props) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false)
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  if (!routes.length) return null
  return (
    <div className="saved-routes" ref={ref}>
      <button type="button" className="map-panel route-button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6 3h8v14l-4-3-4 3Z" /></svg>
        Saved ({routes.length})
      </button>
      {open && (
        <div className="saved-routes__pop" role="dialog" aria-label="Saved routes">
          <b>Saved routes</b>
          {routes.map((r) => (
            <div key={r.id} className="saved-routes__item">
              <button
                type="button"
                className="saved-routes__open"
                onClick={() => {
                  onOpen(r)
                  setOpen(false)
                }}
              >
                <b>{r.name || 'Walking route'}</b>
                <small>
                  {r.distanceKm != null && `${r.distanceKm.toFixed(2)} km · `}
                  {r.roundTripHours != null && `${r.roundTripHours.toFixed(1)} h round trip · `}
                  {new Date(r.savedAt).toLocaleDateString()}
                </small>
                {r.notes && <p>{r.notes}</p>}
              </button>
              <button type="button" className="saved-routes__del" aria-label={`Delete ${r.name || 'route'}`} title="Delete" onClick={() => onDelete(r.id)}>
                ×
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
