import type { Point } from '@/components/map/MapScene'
import { doseRateUsvPerHour } from '@/lib/radiation'
import { makeProjection } from '@/lib/sitepack'
import { gridAt, siteElevation, siteSkyView, siteSlope, type Site } from '@/lib/terrain'
import { classify, slopeClasses } from '@/lib/textures'

/** What's under the cursor (or the last tap). */
export default function ProbeCard({ site, point }: { site: Site; point: Point | null }) {
  if (!point) return <div className="probe probe--empty">Hover or tap the map to inspect a spot</div>
  const { lon, lat } = makeProjection(site.meta).toLonLat(point.x, point.y)
  const slope = siteSlope(site, point.x, point.y)
  const cls = classify(slopeClasses(site.meta.suit.maxWalkSlopeDeg, site.meta.suit.noGoSlopeDeg), slope)
  const sv = siteSkyView(site, point.x, point.y)
  const g = gridAt(site, point.x, point.y)
  return (
    <div className="probe">
      <div className="probe__coords">
        {lat.toFixed(4)}° N · {lon.toFixed(4)}° E
      </div>
      <dl>
        <div><dt>Elevation</dt><dd>{Math.round(siteElevation(site, point.x, point.y)).toLocaleString()} m</dd></div>
        <div><dt>Slope</dt><dd>{slope.toFixed(0)}° <span className={`tag tag--${cls.key}`}>{cls.label}</span></dd></div>
        <div><dt>Sky hidden</dt><dd>{((1 - sv) * 100).toFixed(0)}%</dd></div>
        <div><dt>GCR dose</dt><dd>{doseRateUsvPerHour(sv).toFixed(1)} µSv/h</dd></div>
      </dl>
      <div className="probe__src">{g.source} (sampled {Math.round(g.cell * 1000)} m)</div>
    </div>
  )
}
