import { useEffect, useState } from 'react';
import type { Map as MLMap } from 'maplibre-gl';
import { PITCH_3D } from '../config';
import { worldFitZoom } from '../mars';

interface Props {
  getMap: () => MLMap | undefined;
  mobile: boolean;
  reducedMotion: () => boolean;
}

const btn =
  'flex h-10 w-10 items-center justify-center bg-stone-900/85 text-stone-100 backdrop-blur hover:bg-stone-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-dust';

/** Google-Maps-style cluster, bottom-right: zoom, compass, 2D/3D, whole planet. */
export function MapControls({ getMap, mobile, reducedMotion }: Props) {
  const [bearing, setBearing] = useState(0);
  const [pitch, setPitch] = useState(0);

  useEffect(() => {
    const map = getMap();
    if (!map) return;
    const sync = () => {
      setBearing(map.getBearing());
      setPitch(map.getPitch());
    };
    sync();
    map.on('rotate', sync);
    map.on('pitch', sync);
    return () => {
      map.off('rotate', sync);
      map.off('pitch', sync);
    };
  }, [getMap]);

  const dur = () => (reducedMotion() ? 0 : 800);
  const is3D = pitch > 10;

  return (
    <div className="absolute bottom-12 right-3 z-10 flex flex-col items-end gap-2">
      <button
        className={`${btn} rounded-full shadow-lg`}
        title="Reset north and tilt"
        aria-label={`Compass, bearing ${Math.round(bearing)} degrees. Reset north`}
        onClick={() => getMap()?.resetNorthPitch({ duration: dur() })}
      >
        <svg viewBox="0 0 24 24" className="h-6 w-6" style={{ transform: `rotateX(${pitch}deg) rotate(${-bearing}deg)` }}>
          <path d="M12 2 L16 12 L12 10.5 L8 12 Z" fill="#c1440e" />
          <path d="M12 22 L8 12 L12 13.5 L16 12 Z" fill="#d6d3d1" />
        </svg>
      </button>
      <button
        className={`${btn} rounded-md text-xs font-semibold shadow-lg`}
        title="Toggle 2D / 3D"
        aria-pressed={is3D}
        onClick={() => getMap()?.easeTo({ pitch: is3D ? 0 : PITCH_3D, duration: dur() })}
      >
        {is3D ? '2D' : '3D'}
      </button>
      <button
        className={`${btn} rounded-md shadow-lg`}
        title="Show whole planet"
        aria-label="Show whole planet"
        onClick={() => {
          const map = getMap();
          if (!map) return;
          const opts = { center: [0, 0] as [number, number], zoom: worldFitZoom(map.getContainer().clientWidth), pitch: 0, bearing: 0 };
          if (reducedMotion()) map.jumpTo(opts);
          else map.flyTo({ ...opts, essential: true });
        }}
      >
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6">
          <circle cx="12" cy="12" r="9" />
          <ellipse cx="12" cy="12" rx="4" ry="9" />
          <path d="M3 12h18" />
        </svg>
      </button>
      {!mobile && (
        <div className="flex flex-col overflow-hidden rounded-md shadow-lg">
          <button className={btn} aria-label="Zoom in" onClick={() => getMap()?.zoomIn({ duration: dur() / 2 })}>
            +
          </button>
          <div className="h-px bg-stone-700" />
          <button className={btn} aria-label="Zoom out" onClick={() => getMap()?.zoomOut({ duration: dur() / 2 })}>
            −
          </button>
        </div>
      )}
    </div>
  );
}
