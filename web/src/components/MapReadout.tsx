import { STRINGS } from '../data/strings'
import { formatAltitude, scaleBar, type GroundPoint } from '../engine/mapTools'
import { formatCoords } from '../lib/geo'

export interface ViewInfo {
  /** Ground metres covered by one screen pixel at the centre of the view. */
  metresPerPixel: number
  /** The ground under the pointer, or null when it is over the sky or off the map. */
  cursor: GroundPoint | null
}

const SCALE_MAX_PX = 120

/** Scale bar and the coordinates and real altitude under the cursor. */
export function MapReadout({ info }: { info: ViewInfo }) {
  const bar = scaleBar(info.metresPerPixel, SCALE_MAX_PX)
  return (
    <div className="map-readout">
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
