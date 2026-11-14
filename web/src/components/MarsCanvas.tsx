import { useEffect, useRef } from 'react'
import { getLocation } from '../data/locations'
import { MarsScene } from '../engine/MarsScene'
import type { GroundPoint } from '../engine/mapTools'
import type { TerrainLayerName } from '../engine/terrainMaterial'
import type { RoutePlan, TravelMode } from '../engine/routing'
import type { ViewInfo } from '../lib/viewInfo'
import type { ViewState } from '../lib/viewMachine'

export interface MarsCanvasProps {
  view: ViewState
  hoveredId: string | null
  reducedMotion: boolean
  /** What the surface shows: the photo or the elevation colours. */
  layer: TerrainLayerName
  /** Clicks on the ground add waypoints instead of doing nothing. */
  waypointMode: boolean
  waypoints: GroundPoint[]
  onViewInfo(info: ViewInfo): void
  onGroundClick(point: GroundPoint): void
  onRouteStats(plan: RoutePlan | null): void
  /** How the route is travelled: sets slope limits and speeds for routing and the ETA. */
  travelMode: TravelMode
  onPick(id: string): void
  onHover(id: string | null): void
  onFlightEnd(): void
  /** The probe passed but the scene could not start (for example context creation failed on the real canvas). */
  onUnavailable(): void
}

type DevWindow = Window & { __mars?: MarsScene }

export function MarsCanvas(props: MarsCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const sceneRef = useRef<MarsScene | null>(null)
  // The scene outlives renders, so it calls through a ref to always reach the latest callbacks.
  const latest = useRef(props)
  useEffect(() => {
    latest.current = props
  })

  const { view, hoveredId, reducedMotion, layer, waypointMode, waypoints, travelMode } = props

  useEffect(() => {
    let scene: MarsScene
    try {
      scene = new MarsScene(
        canvasRef.current!,
        {
          onPick: (id) => latest.current.onPick(id),
          onHover: (id) => latest.current.onHover(id),
          onFlightEnd: () => latest.current.onFlightEnd(),
          onViewInfo: (info) => latest.current.onViewInfo(info),
          onGroundClick: (point) => latest.current.onGroundClick(point),
          onRouteStats: (stats) => latest.current.onRouteStats(stats),
        },
        { reducedMotion: latest.current.reducedMotion },
      )
    } catch (error) {
      console.error('The 3D scene could not start; showing the list instead.', error)
      latest.current.onUnavailable()
      return
    }
    sceneRef.current = scene
    if (import.meta.env.DEV) (window as DevWindow).__mars = scene
    return () => {
      scene.dispose()
      sceneRef.current = null
      if (import.meta.env.DEV) delete (window as DevWindow).__mars
    }
  }, [])

  useEffect(() => sceneRef.current?.setHovered(hoveredId), [hoveredId])
  useEffect(() => sceneRef.current?.setReducedMotion(reducedMotion), [reducedMotion])
  useEffect(() => sceneRef.current?.setLayer(layer), [layer])
  useEffect(() => sceneRef.current?.setWaypointMode(waypointMode), [waypointMode])
  useEffect(() => sceneRef.current?.setWaypoints(waypoints), [waypoints])
  useEffect(() => sceneRef.current?.setTravelMode(travelMode), [travelMode])

  useEffect(() => {
    const scene = sceneRef.current
    if (!scene) return
    if (view.phase === 'descending') {
      const loc = getLocation(view.id)
      if (loc) scene.descendTo(loc)
    } else if (view.phase === 'ascending') {
      scene.ascend()
    }
  }, [view])

  return <canvas ref={canvasRef} className="mars-canvas" role="img" aria-label="Interactive 3D globe of Mars" />
}
