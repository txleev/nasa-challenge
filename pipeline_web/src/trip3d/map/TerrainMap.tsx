import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { SiteImages, SiteTextures, SiteData } from '../lib/sitepack'
import { MapScene, type MapMarker, type MapOverlays, type Point, type SunAngles } from './MapScene'
import './TerrainMap.css'

interface Props {
  data: SiteData
  images: SiteImages
  start: Point
  overlays: MapOverlays
  sun: SunAngles
  path: Point[] | null
  /** Planned walking route. */
  route: Point[] | null
  markers: MapMarker[]
  /** Changes to this request a recentre on the point. */
  focus: { point: Point; nonce: number } | null
  /** Changes to this animate the camera to frame the points. */
  fit: { points: Point[]; nonce: number } | null
  /** When set, the map is waiting for a click and shows this prompt. */
  picking?: string | null
  onProbe: (p: Point | null) => void
  onTap?: (p: Point) => void
  onMarker?: (id: string) => void
  /** Coloured stretches over the route. */
  highlights?: { points: Point[]; color: number }[]
  /** Extra controls rendered at the top of the right-hand column (e.g. the Layers button). */
  controls?: ReactNode
  legend?: ReactNode
  /** Name of the place, for the screen-reader label. */
  placeName?: string
}

function niceScale(pxPerKm: number) {
  const km = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 20, 50].find((k) => k * pxPerKm >= 60) ?? 50
  return { km, px: Math.round(km * pxPerKm) }
}

/** Full-bleed terrain map with its own view controls and scale. */
export default function TerrainMap({ data, images, start, overlays, sun, path, route, markers, focus, fit, picking, onProbe, onTap, onMarker, highlights, controls, legend, placeName = 'the trip area' }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const labelsRef = useRef<HTMLDivElement>(null)
  const sceneRef = useRef<MapScene | null>(null)
  const probeRef = useRef(onProbe)
  const tapRef = useRef(onTap)
  const markerRef = useRef(onMarker)
  const startRef = useRef(start)
  const [is3d, setIs3d] = useState(false)
  const [exaggeration, setExaggeration] = useState(2)
  const [scale, setScale] = useState({ pxPerKm: 30, tilted: false })
  const [showHint, setShowHint] = useState(true)

  useEffect(() => {
    probeRef.current = onProbe
    tapRef.current = onTap
    markerRef.current = onMarker
  }, [onProbe, onTap, onMarker])

  useEffect(() => {
    const scene = new MapScene(wrapRef.current!, labelsRef.current!, data.site, data.textures, images, startRef.current, {
      onModeChange: setIs3d,
      onScale: (pxPerKm, tilted) => setScale({ pxPerKm, tilted }),
      onInteract: () => setShowHint(false),
      onProbe: (p) => probeRef.current(p),
      onTap: (p) => tapRef.current?.(p),
      onMarker: (id) => markerRef.current?.(id),
    })
    sceneRef.current = scene
    return () => {
      scene.dispose()
      sceneRef.current = null
    }
  }, [data, images])

  useEffect(() => sceneRef.current?.setOverlays(overlays), [overlays, data, images])
  useEffect(() => sceneRef.current?.setSun(sun), [sun, data, images])
  useEffect(() => sceneRef.current?.setPath(path), [path, data, images])
  useEffect(() => sceneRef.current?.setRoute(route), [route, data, images])
  useEffect(() => sceneRef.current?.setMarkers(markers), [markers, data, images])
  useEffect(() => sceneRef.current?.setHighlights(highlights ?? []), [highlights, data, images])
  useEffect(() => sceneRef.current?.setExaggeration(exaggeration), [exaggeration, data, images])
  useEffect(() => {
    if (focus) sceneRef.current?.flyTo(focus.point)
  }, [focus])
  useEffect(() => {
    if (fit) sceneRef.current?.fitBounds(fit.points)
  }, [fit])

  const act = (fn: (s: MapScene) => void) => () => {
    if (sceneRef.current) fn(sceneRef.current)
    setShowHint(false)
  }
  const bar = niceScale(scale.pxPerKm)

  return (
    <div
      ref={wrapRef}
      className={`terrain-map ${picking ? 'is-picking' : ''}`}
      role="application"
      tabIndex={0}
      aria-label={`3D terrain of ${placeName}. Two-finger scroll or pinch to zoom, swipe sideways to rotate, shift and scroll to tilt, drag to move. Keyboard: arrows move, plus and minus zoom, Q and E rotate, Page Up and Page Down tilt, N faces north.`}
    >
      <div ref={labelsRef} className="terrain-map__labels" aria-hidden="true" />

      <div className="map-controls" data-map-ui>
        {controls}
        <div className="map-panel map-modes" role="group" aria-label="View mode">
          <button type="button" className={!is3d ? 'is-on' : ''} aria-pressed={!is3d} onClick={act((s) => s.setMode(false))}>
            2D map
          </button>
          <button type="button" className={is3d ? 'is-on' : ''} aria-pressed={is3d} onClick={act((s) => s.setMode(true))}>
            3D relief
          </button>
        </div>

        <div className="map-panel map-stack" role="group" aria-label="Rotate">
          <button type="button" aria-label="Rotate left" title="Rotate left (Q)" onClick={act((s) => s.rotateBy(-45))}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 8a6 6 0 1 1 0 5M5 3v5h5" /></svg>
          </button>
          <button type="button" className="map-compass" aria-label="Face north" title="Face north (N)" onClick={act((s) => s.resetNorth())}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 3 15 12H9Z" fill="var(--c-danger)" stroke="none" />
              <path d="M12 21 9 12h6Z" fill="var(--c-muted)" stroke="none" />
            </svg>
            <span>N</span>
          </button>
          <button type="button" aria-label="Rotate right" title="Rotate right (E)" onClick={act((s) => s.rotateBy(45))}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M15 8a6 6 0 1 0 0 5M15 3v5h-5" /></svg>
          </button>
        </div>

        <div className="map-panel map-stack" role="group" aria-label="Zoom">
          <button type="button" aria-label="Zoom in" title="Zoom in (+)" onClick={act((s) => s.zoomBy(1.4))}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4v12M4 10h12" /></svg>
          </button>
          <button type="button" aria-label="Zoom out" title="Zoom out (−)" onClick={act((s) => s.zoomBy(1 / 1.4))}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10h12" /></svg>
          </button>
        </div>

        <label className="map-panel map-relief" title="Vertical exaggeration of the real elevation">
          <span>Relief ×{exaggeration}</span>
          <input type="range" min={1} max={5} step={0.5} value={exaggeration} onChange={(e) => setExaggeration(+e.target.value)} aria-label="Relief exaggeration" />
        </label>
      </div>

      {picking ? (
        <div className="terrain-map__hint terrain-map__hint--pick">{picking}</div>
      ) : (
        <div className={`terrain-map__hint ${showHint ? '' : 'is-hidden'}`}>Scroll or pinch to zoom · swipe ↔ to rotate · shift + scroll to tilt · drag to move</div>
      )}

      <div className="terrain-map__bottom-right" data-map-ui>
        {legend}
        <div className="map-panel terrain-map__scale">
          {bar.km < 1 ? `${bar.km * 1000} m` : `${bar.km} km`}
          {scale.tilted && ' (at centre)'}
          <div className="terrain-map__scale-bar" style={{ width: bar.px }} />
        </div>
      </div>
    </div>
  )
}
