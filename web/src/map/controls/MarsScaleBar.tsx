import { useEffect, useState } from 'react';
import type { Map as MLMap } from 'maplibre-gl';
import { marsDistanceKm, marsMetersPerPixel, niceScale } from '../mars';

const MAX_PX = 110;

/**
 * Replaces MapLibre's ScaleControl (which measures in Earth metres). Measures a horizontal
 * segment across the map centre on the Mars sphere, so it is right at any latitude in Mercator and when tilted.
 */
export function MarsScaleBar({ getMap }: { getMap: () => MLMap | undefined }) {
  const [state, setState] = useState({ width: 0, label: '' });

  useEffect(() => {
    const map = getMap();
    if (!map) return;
    const update = () => {
      const c = map.getCanvas();
      const w = c.clientWidth;
      const h = c.clientHeight;
      let metersPerPx: number;
      try {
        const a = map.unproject([w / 2 - MAX_PX / 2, h / 2]);
        const b = map.unproject([w / 2 + MAX_PX / 2, h / 2]);
        metersPerPx = (marsDistanceKm([a.lng, a.lat], [b.lng, b.lat]) * 1000) / MAX_PX;
      } catch {
        metersPerPx = NaN;
      }
      if (!Number.isFinite(metersPerPx) || metersPerPx <= 0) {
        metersPerPx = marsMetersPerPixel(map.getCenter().lat, map.getZoom());
      }
      const nice = niceScale(metersPerPx * MAX_PX);
      setState({ width: nice.meters / metersPerPx, label: nice.label });
    };
    update();
    map.on('move', update);
    return () => void map.off('move', update);
  }, [getMap]);

  if (!state.label) return null;
  return (
    <div className="flex flex-col items-end" title="Scale at map centre (Mars)">
      <span className="mb-0.5">{state.label}</span>
      <div className="h-1.5 border-x-2 border-b-2 border-stone-200" style={{ width: `${state.width}px` }} />
    </div>
  );
}
