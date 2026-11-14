import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import type { MarsMapApi } from '../map/MarsMap';

// The map bundle (MapLibre, PMTiles, turf, fuse) loads only after the page has painted.
const MarsMap = lazy(() => import('../map/MarsMap'));

function whenIdle(cb: () => void) {
  const run = () => ('requestIdleCallback' in window ? requestIdleCallback(cb, { timeout: 1500 }) : setTimeout(cb, 200));
  if (document.readyState === 'complete') run();
  else window.addEventListener('load', run, { once: true });
}

export function Hero() {
  const [loadMap, setLoadMap] = useState(false);
  const [mapVisible, setMapVisible] = useState(false);
  const [overlayHidden, setOverlayHidden] = useState(false);
  const apiRef = useRef<MarsMapApi | null>(null);
  const pendingFly = useRef(false);

  useEffect(() => whenIdle(() => setLoadMap(true)), []);

  const onFirstRender = useCallback(() => {
    setMapVisible(true);
    if (pendingFly.current) {
      pendingFly.current = false;
      apiRef.current?.flyToRegion();
    }
  }, []);

  const explore = () => {
    setOverlayHidden(true);
    if (apiRef.current && mapVisible) apiRef.current.flyToRegion();
    else {
      pendingFly.current = true;
      setLoadMap(true);
    }
  };

  return (
    <section className="relative h-[100svh] w-full overflow-hidden bg-space" aria-label="Interactive map of Mars">
      {/* Static low-res Mars until the first map render */}
      <div
        aria-hidden
        className={`pointer-events-none absolute inset-0 flex items-center justify-center transition-opacity duration-700 ${mapVisible ? 'opacity-0' : 'opacity-100'}`}
      >
        <div
          className="aspect-square w-[80vmin] rounded-full bg-[#9c5a3c] shadow-[inset_-40px_-30px_80px_rgba(0,0,0,0.75),0_0_60px_rgba(193,68,14,0.35)]"
          style={{ backgroundImage: 'url(/mars-placeholder.webp)', backgroundSize: '200% 100%', backgroundPosition: '30% 50%' }}
        />
      </div>

      {loadMap && (
        <Suspense fallback={null}>
          <MarsMap apiRef={apiRef} onFirstRender={onFirstRender} onUserInteract={() => setOverlayHidden(true)} />
        </Suspense>
      )}

      {/* Overlay: only its own box takes pointer events */}
      <div
        className={`pointer-events-none absolute inset-x-0 bottom-16 z-20 px-4 transition-opacity duration-500 sm:bottom-20 sm:left-8 sm:right-auto sm:px-0 ${overlayHidden ? 'opacity-0' : 'opacity-100'}`}
      >
        <div className={`max-w-md rounded-2xl bg-black/45 p-6 backdrop-blur-sm ${overlayHidden ? '' : 'pointer-events-auto'}`}>
          <p className="mb-2 text-xs font-semibold uppercase tracking-[0.25em] text-dust-light">[PRODUCT NAME]</p>
          <h1 className="text-3xl font-semibold leading-tight text-stone-50 sm:text-5xl">Lorem ipsum dolor sit Mars.</h1>
          <p className="mt-3 text-sm text-stone-300 sm:text-base">
            Consectetur adipiscing elit, sed do eiusmod tempor. Drag, zoom and tilt the real terrain of the red planet.
          </p>
          <div className="mt-5 flex items-center gap-4">
            <button
              onClick={explore}
              className="rounded-full bg-dust px-6 py-3 text-sm font-semibold text-white shadow-lg hover:bg-[#d4541c] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-dust-light"
            >
              Explore Mars
            </button>
            <a href="#features" className="text-sm text-stone-300 underline-offset-4 hover:underline">
              Learn more
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}
