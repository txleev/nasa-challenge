import { useEffect, useRef, useState, type ReactNode } from 'react'
import './LayersMenu.css'

export type LayerKey = 'names' | 'route' | 'walk' | 'radiation' | 'sun'

export interface LayerDef {
  key: LayerKey
  label: string
  question: string
  color: string
  details: ReactNode
}

interface Props {
  layers: LayerDef[]
  active: Record<LayerKey, boolean>
  onToggle: (key: LayerKey) => void
}

/** One "Layers" button; options open in a popover. */
export default function LayersMenu({ layers, active, onToggle }: Props) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const count = layers.filter((l) => active[l.key]).length

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div className="layers" ref={ref}>
      <button type="button" className="map-panel layers__button" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(!open)}>
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d="m10 3 7 4-7 4-7-4 7-4Z" />
          <path d="m3 10.5 7 4 7-4M3 14l7 4 7-4" />
        </svg>
        Layers
        {count > 0 && <span className="layers__count">{count}</span>}
      </button>

      {open && (
        <div className="layers__popover" role="dialog" aria-label="Map layers">
          <div className="layers__head">
            <b>Map layers</b>
            <button type="button" className="layers__close" aria-label="Close" onClick={() => setOpen(false)}>
              ×
            </button>
          </div>
          <ul className="layers__list">
            {layers.map((l) => (
              <li key={l.key} className={active[l.key] ? 'is-on' : ''}>
                <label className="layers__row">
                  <span className="dot" style={{ background: l.color }} />
                  <span className="layers__text">
                    <b>{l.label}</b>
                    <small>{l.question}</small>
                  </span>
                  <input type="checkbox" role="switch" className="switch" checked={active[l.key]} onChange={() => onToggle(l.key)} />
                </label>
                {active[l.key] && <div className="layers__details">{l.details}</div>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
