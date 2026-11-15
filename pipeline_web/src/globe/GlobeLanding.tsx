// Landing screen: the 3D globe from web-3d (orbit view only). Picking a place opens the layered 2D map there.
import '@fontsource-variable/unbounded';
import '@fontsource/atkinson-hyperlegible-next/400.css';
import '@fontsource/atkinson-hyperlegible-next/700.css';
import './styles/tokens.css';
import './styles/app.css';
import { useMemo, useState } from 'react';
import { Credits } from './components/Credits';
import { Fallback } from './components/Fallback';
import { MapReadout } from './components/MapReadout';
import { MarsCanvas } from './components/MarsCanvas';
import { PlaceList } from './components/PlaceList';
import { Wordmark } from './components/Wordmark';
import { CREDITS } from './data/credits';
import { getLocation, LOCATIONS, type Location } from './data/locations';
import { STRINGS } from './data/strings';
import { useReducedMotion } from './hooks/useReducedMotion';
import { viewInfoStore } from './lib/viewInfo';
import { hasWebGL } from './lib/webgl';
import type { ViewState } from './lib/viewMachine';

interface Props {
  onOpenPlace: (loc: Location) => void;
  onOpenMap: () => void;
  onPlanTrip: () => void;
  onPastMissions: () => void;
}

const cta = 'rounded-full px-5 py-2.5 text-sm font-semibold shadow-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2';

export default function GlobeLanding({ onOpenPlace, onOpenMap, onPlanTrip, onPastMissions }: Props) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [webgl, setWebgl] = useState(hasWebGL);
  const reducedMotion = useReducedMotion();
  const view = useMemo<ViewState>(() => ({ phase: 'orbit' }), []);
  const select = (id: string) => {
    const loc = getLocation(id);
    if (loc) onOpenPlace(loc);
  };

  return (
    <main className="stage">
      {webgl ? (
        <MarsCanvas
          view={view} hoveredId={hoveredId} reducedMotion={reducedMotion} layer="photo"
          waypointMode={false} waypoints={[]} travelMode="foot"
          onViewInfo={viewInfoStore.set} onGroundClick={() => {}} onRouteStats={() => {}}
          onPick={select} onHover={setHoveredId} onFlightEnd={() => {}} onUnavailable={() => setWebgl(false)}
        />
      ) : (
        <div className="fallback-stack"><Fallback /></div>
      )}
      <header className="hero" data-mode="orbit">
        <Wordmark />
        <p className="tagline">{STRINGS.tagline}</p>
        <div className="mt-5 flex flex-wrap gap-3">
          <button className={`${cta} bg-dust text-white hover:bg-[#d4541c]`} onClick={onOpenMap}>Open the map</button>
          <button className={`${cta} bg-white/10 text-white backdrop-blur hover:bg-white/20`} onClick={onPlanTrip}>Plan a trip</button>
          <button className={`${cta} bg-white/10 text-white backdrop-blur hover:bg-white/20`} onClick={onPastMissions}>Past missions</button>
        </div>
        <PlaceList locations={LOCATIONS} activeId={null} hoveredId={hoveredId} onSelect={select} onHover={setHoveredId} />
      </header>
      {webgl && <p className="hint">{STRINGS.hint}</p>}
      {webgl && <Credits lines={[CREDITS.globe]} surface={false} />}
      {webgl && <MapReadout orbit />}
    </main>
  );
}
