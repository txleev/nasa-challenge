import { useEffect, useReducer, useRef, useState } from 'react'
import { Credits } from './components/Credits'
import { Dossier } from './components/Dossier'
import { Fallback } from './components/Fallback'
import { LayerSwitch } from './components/LayerSwitch'
import { Letterbox } from './components/Letterbox'
import { MapReadout, type ViewInfo } from './components/MapReadout'
import { RoutePanel, type RouteStats } from './components/RoutePanel'
import { MarsCanvas } from './components/MarsCanvas'
import { PlaceList } from './components/PlaceList'
import { TitleCard } from './components/TitleCard'
import { Wordmark } from './components/Wordmark'
import { CREDITS } from './data/credits'
import { getLocation, LOCATIONS } from './data/locations'
import { STRINGS } from './data/strings'
import { useReducedMotion } from './hooks/useReducedMotion'
import type { GroundPoint } from './engine/mapTools'
import type { TerrainLayerName } from './engine/terrainMaterial'
import { hasWebGL } from './lib/webgl'
import { INITIAL_VIEW, viewReducer } from './lib/viewMachine'

export default function App() {
  const [view, dispatch] = useReducer(viewReducer, INITIAL_VIEW)
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [webgl, setWebgl] = useState(hasWebGL)
  const [layer, setLayer] = useState<TerrainLayerName>('photo')
  const [viewInfo, setViewInfo] = useState<ViewInfo | null>(null)
  const [waypointMode, setWaypointMode] = useState(false)
  const [waypoints, setWaypoints] = useState<GroundPoint[]>([])
  const [routeStats, setRouteStats] = useState<RouteStats | null>(null)
  const reducedMotion = useReducedMotion()
  const backRef = useRef<HTMLButtonElement>(null)

  /** Waypoints, the cursor readout and the scale belong to one visit to one place. */
  const resetSurfaceTools = () => {
    setWaypointMode(false)
    setWaypoints([])
    setRouteStats(null)
    setViewInfo(null)
  }

  const select = (id: string) => {
    if (!getLocation(id)) return
    resetSurfaceTools()
    dispatch({ type: 'select', id })
  }

  const back = () => {
    resetSurfaceTools()
    dispatch({ type: 'back' })
  }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        resetSurfaceTools()
        dispatch({ type: 'back' })
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  // Without a 3D scene nothing animates, so every flight is over as soon as it starts.
  useEffect(() => {
    if (!webgl && (view.phase === 'descending' || view.phase === 'ascending')) dispatch({ type: 'flightDone' })
  }, [webgl, view])

  // The list unmounts on descent, so hand keyboard focus to the Back button.
  useEffect(() => {
    if (view.phase === 'descending') backRef.current?.focus()
  }, [view])

  const location = view.phase === 'orbit' ? undefined : getLocation(view.id)
  const showList = view.phase === 'orbit' || view.phase === 'ascending'
  const creditLine = view.phase === 'orbit' || view.phase === 'ascending' ? CREDITS.globe : location && CREDITS.sites[location.id]
  const showBack = view.phase === 'descending' || view.phase === 'surface'

  return (
    <main className="stage">
      {webgl ? (
        <MarsCanvas
          view={view}
          hoveredId={hoveredId}
          reducedMotion={reducedMotion}
          layer={layer}
          waypointMode={waypointMode && view.phase === 'surface'}
          waypoints={waypoints}
          onViewInfo={setViewInfo}
          onGroundClick={(point) => setWaypoints((list) => [...list, point])}
          onRouteStats={setRouteStats}
          onPick={select}
          onHover={setHoveredId}
          onFlightEnd={() => dispatch({ type: 'flightDone' })}
          onUnavailable={() => setWebgl(false)}
        />
      ) : (
        // On phones the notice and the title card stack in one flowing container so they cannot overlap.
        <div className="fallback-stack">
          <Fallback />
          {location && <TitleCard key={location.id} location={location} />}
        </div>
      )}
      <Letterbox closed={view.phase !== 'orbit'} />
      <header className="hero" data-mode={showList ? 'orbit' : 'surface'}>
        <Wordmark />
        {view.phase === 'orbit' && <p className="tagline">{STRINGS.tagline}</p>}
        {showList && (
          <PlaceList
            locations={LOCATIONS}
            activeId={view.phase === 'orbit' ? null : view.id}
            hoveredId={hoveredId}
            onSelect={select}
            onHover={setHoveredId}
            focusId={view.phase === 'ascending' ? view.id : null}
          />
        )}
      </header>
      {webgl && view.phase === 'orbit' && <p className="hint">{STRINGS.hint}</p>}
      {webgl && view.phase === 'surface' && <p className="surface-hint">{STRINGS.surfaceHint}</p>}
      {webgl && location && <TitleCard key={location.id} location={location} />}
      {location && view.phase === 'surface' && (
        <Dossier location={location}>
          {webgl && (
            <>
              <LayerSwitch value={layer} onChange={setLayer} />
              <RoutePanel
                adding={waypointMode}
                count={waypoints.length}
                stats={routeStats}
                onToggle={() => setWaypointMode((on) => !on)}
                onUndo={() => setWaypoints((list) => list.slice(0, -1))}
                onClear={() => setWaypoints([])}
              />
            </>
          )}
        </Dossier>
      )}
      {webgl && creditLine && <Credits lines={[creditLine]} surface={view.phase === 'surface'} />}
      {webgl && view.phase === 'surface' && viewInfo && <MapReadout info={viewInfo} />}
      {showBack && (
        <button ref={backRef} type="button" className="back" onClick={back}>
          {STRINGS.back}
        </button>
      )}
    </main>
  )
}
