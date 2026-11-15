import type { Location } from '../data/locations'
import { formatCoords } from '../lib/geo'

/** Remounts per place (key on the parent) so the title tightens in each time. */
export function TitleCard({ location }: { location: Location }) {
  return (
    <div className="title-card">
      <h2>{location.name}</h2>
      <p>{formatCoords(location.lat, location.lon)}</p>
    </div>
  )
}
