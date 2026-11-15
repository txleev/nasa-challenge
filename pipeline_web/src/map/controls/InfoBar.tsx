import { useEffect, useState } from 'react';
import type { Map as MLMap, MapMouseEvent } from 'maplibre-gl';
import { formatLat, formatLon } from '../mars';
import { elevationAt } from '../demProtocol';
import { MarsScaleBar } from './MarsScaleBar';

interface Props {
  getMap: () => MLMap | undefined;
  mobile: boolean;
  /** Values of active data layers under the cursor (generic layer system). */
  readout?: (lng: number, lat: number) => string[];
}

/** Bottom bar: cursor lat/lon (Mars °E), elevation (m, MOLA areoid, read from the DEM tiles), Mars-correct scale bar. */
export function InfoBar({ getMap, mobile, readout }: Props) {
  const [cursor, setCursor] = useState<{ lng: number; lat: number; elev: number | null } | null>(null);

  useEffect(() => {
    const map = getMap();
    if (!map) return;
    let raf = 0;
    let pending: MapMouseEvent | null = null;
    let seq = 0; // drop stale async lookups
    const read = () => {
      raf = 0;
      if (!pending) return;
      const { lng, lat } = pending.lngLat;
      const id = ++seq;
      setCursor((c) => ({ lng, lat, elev: c?.elev ?? null }));
      elevationAt(lng, lat)
        .then((r) => id === seq && setCursor({ lng, lat, elev: r ? r.meters : null }))
        .catch(() => undefined);
    };
    const onMove = (e: MapMouseEvent) => {
      pending = e;
      if (!raf) raf = requestAnimationFrame(read);
    };
    const onOut = () => setCursor(null);
    map.on('mousemove', onMove);
    map.on('mouseout', onOut);
    return () => {
      cancelAnimationFrame(raf);
      map.off('mousemove', onMove);
      map.off('mouseout', onOut);
    };
  }, [getMap]);
  const values = cursor && readout ? readout(cursor.lng, cursor.lat) : [];

  return (
    <div className="pointer-events-none absolute bottom-0 left-0 right-0 z-10 flex items-center justify-between gap-3 bg-gradient-to-t from-black/70 to-transparent px-3 pb-2 pt-6 font-mono text-[11px] text-stone-300 sm:text-xs">
      <div className="min-w-0 truncate" aria-live="off">
        {cursor && !mobile ? (
          <>
            <span>{formatLat(cursor.lat)}</span> <span className="ml-2">{formatLon(cursor.lng)}</span>
            <span className="ml-3 text-stone-100">
              {cursor.elev == null ? 'elev. —' : `${Math.round(cursor.elev).toLocaleString('en-US')} m`}
            </span>
            {values.map((v) => <span key={v} className="ml-3 text-amber-100">{v}</span>)}
          </>
        ) : (
          <span className="text-stone-500">{mobile ? '' : 'Move the cursor for coordinates and elevation'}</span>
        )}
      </div>
      <div className="mr-20 sm:mr-24">
        <MarsScaleBar getMap={getMap} />
      </div>
    </div>
  );
}
