import { Suspense, lazy, useCallback, useState } from 'react';
import { zoomForDiameter } from './map/mars';
import type { PanelTab } from './map/controls/LayerSwitcher';
import type { Trip } from './trips/types';

// Three screens, each its own bundle: the globe (three.js), the layered 2D map (MapLibre), a trip in 3D (three.js).
const GlobeLanding = lazy(() => import('./globe/GlobeLanding'));
const MarsMap = lazy(() => import('./map/MarsMap'));
const TripView = lazy(() => import('./trip3d/TripView'));

const loading = <div className="absolute inset-0 grid place-items-center bg-space text-sm text-stone-400" role="status">Loading…</div>;

export default function App() {
  const [screen, setScreen] = useState<'globe' | 'map'>('globe');
  const [mapUsed, setMapUsed] = useState(false); // the map stays mounted once opened, so its view and layers survive
  const [target, setTarget] = useState<{ lon: number; lat: number; zoom: number; nonce: number } | null>(null);
  const [tabRequest, setTabRequest] = useState<{ tab: PanelTab; sub?: 'plan' | 'past'; nonce: number } | null>(null);
  const [trip, setTrip] = useState<Trip | null>(null);

  const openMap = (tab: PanelTab = null, sub?: 'plan' | 'past') => {
    if (tab) setTabRequest({ tab, sub, nonce: Date.now() });
    setMapUsed(true);
    setScreen('map');
  };
  const closeTrip = useCallback(() => setTrip(null), []);
  const [tripUpdate, setTripUpdate] = useState<Trip | null>(null);
  const changeTrip = useCallback((t: Trip) => { setTrip(t); setTripUpdate(t); }, []);

  return (
    <div className="relative h-[100svh] w-full overflow-hidden bg-space">
      {screen === 'globe' && (
        <Suspense fallback={loading}>
          <GlobeLanding
            onOpenPlace={(loc) => {
              setTarget({ lon: loc.lon, lat: loc.lat, zoom: Math.min(zoomForDiameter(loc.regionKm, 500), 12), nonce: Date.now() });
              openMap();
            }}
            onOpenMap={() => openMap()}
            onPlanTrip={() => openMap('trips', 'plan')}
            onPastMissions={() => openMap('trips', 'past')}
          />
        </Suspense>
      )}
      {mapUsed && (
        <div className="absolute inset-0" style={{ visibility: screen === 'map' ? 'visible' : 'hidden' }} aria-hidden={screen !== 'map'}>
          <Suspense fallback={loading}>
            <MarsMap target={target} tabRequest={tabRequest} onOpenTrip={setTrip} tripUpdate={tripUpdate} onHome={() => setScreen('globe')} />
          </Suspense>
        </div>
      )}
      {trip && (
        <Suspense fallback={<div className="fixed inset-0 z-50 grid place-items-center bg-space text-sm text-stone-400" role="status">Loading the 3D view…</div>}>
          <TripView trip={trip} onClose={closeTrip} onChange={changeTrip} />
        </Suspense>
      )}
    </div>
  );
}
