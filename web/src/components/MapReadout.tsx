import { useSyncExternalStore } from 'react'
import { STRINGS } from '../data/strings'
import { formatAltitude, scaleBar } from '../engine/mapTools'
import { formatCoords } from '../lib/geo'
import { viewInfoStore } from '../lib/viewInfo'

const SCALE_MAX_PX = 120

/** Scale bar and the coordinates and real altitude under the cursor; nothing until the scene has reported. */
export function MapReadout({ orbit = false }: { orbit?: boolean }) {
  const info = useSyncExternalStore(viewInfoStore.subscribe, viewInfoStore.get)
  if (!info) return null
  const bar = scaleBar(info.metresPerPixel, SCALE_MAX_PX)
  return (
    <div className="map-readout" data-orbit={orbit}>
      {bar && (
        <figure className="scale-bar" aria-label={STRINGS.scaleLabel}>
          <span className="scale-bar-line" style={{ width: `${bar.px}px` }} />
          <figcaption>{bar.label}</figcaption>
        </figure>
      )}
      {/* Touch screens have no hover, so nothing shows until a pointer is over the ground. */}
      {info.cursor && (
        <p className="cursor-readout" aria-label={STRINGS.cursorLabel} aria-live="off">
          <span>{formatCoords(info.cursor.lat, info.cursor.lon)}</span>
          <span>{formatAltitude(info.cursor.metres)}</span>
        </p>
      )}
    </div>
  )
}
