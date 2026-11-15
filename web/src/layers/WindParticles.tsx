// Animated wind streaks on a 2D canvas over the map (no extra dependency). Particles live in lon/lat, move with the
// gridded u/v wind (visually sped up), and are re-projected every frame, so they stay put while the map pans/zooms.
import { useEffect, useRef } from 'react';
import type { Map as MLMap } from 'maplibre-gl';
import { sample, MERC_MAX_LAT } from './binGrid';
import { lut } from './colormaps';
import type { WindFrame } from './useLayerSystem';

const N = 3500;
const MAX_AGE = 90;
const PX_PER_MS = 0.18; // screen pixels per frame per (m/s), at any zoom: visual only (10 m/s ≈ 1.8 px/frame)

export function WindParticles({ getMap, wind, maxSpeed, colormap, opacity }: {
  getMap: () => MLMap | undefined; wind: WindFrame | null; maxSpeed: number; colormap: string; opacity: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const windRef = useRef(wind);
  windRef.current = wind;

  useEffect(() => {
    const map = getMap();
    const canvas = ref.current;
    if (!map || !canvas) return;
    const ctx = canvas.getContext('2d')!;
    const table = lut(colormap);
    const dpr = window.devicePixelRatio || 1;
    const resize = () => {
      const c = map.getContainer();
      canvas.width = c.clientWidth * dpr;
      canvas.height = c.clientHeight * dpr;
      canvas.style.width = `${c.clientWidth}px`;
      canvas.style.height = `${c.clientHeight}px`;
    };
    resize();
    const spawn = () => {
      const b = map.getBounds();
      const s = Math.max(b.getSouth(), -MERC_MAX_LAT), n = Math.min(b.getNorth(), MERC_MAX_LAT);
      return { lon: b.getWest() + Math.random() * (b.getEast() - b.getWest()), lat: s + Math.random() * (n - s), age: Math.floor(Math.random() * MAX_AGE) };
    };
    let ps = Array.from({ length: N }, spawn);
    const reset = () => { ctx.clearRect(0, 0, canvas.width, canvas.height); ps = Array.from({ length: N }, spawn); };
    map.on('movestart', reset);
    map.on('resize', resize);
    let raf = 0;
    const step = () => {
      raf = requestAnimationFrame(step);
      const w = windRef.current;
      if (!w || map.isMoving()) { ctx.clearRect(0, 0, canvas.width, canvas.height); return; }
      // fade old trails
      ctx.globalCompositeOperation = 'destination-in';
      ctx.fillStyle = 'rgba(0,0,0,0.92)';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.globalCompositeOperation = 'source-over';
      ctx.lineWidth = 1.4 * dpr;
      const degPerPx = 360 / (512 * 2 ** map.getZoom());
      for (const p of ps) {
        const u = sample(w.u, w.header, p.lon, p.lat), v = sample(w.v, w.header, p.lon, p.lat);
        if (!Number.isFinite(u) || p.age++ > MAX_AGE) { Object.assign(p, spawn(), { age: 0 }); continue; }
        const a = map.project([p.lon, p.lat]);
        // Mercator: a screen pixel spans degPerPx of longitude and degPerPx·cos(lat) of latitude.
        const cosLat = Math.max(0.05, Math.cos((p.lat * Math.PI) / 180));
        p.lon += u * PX_PER_MS * degPerPx;
        p.lat = Math.max(-MERC_MAX_LAT, Math.min(MERC_MAX_LAT, p.lat + v * PX_PER_MS * degPerPx * cosLat));
        const b = map.project([p.lon, p.lat]);
        const k = Math.round(Math.min(1, Math.hypot(u, v) / maxSpeed) * 255) * 3;
        ctx.strokeStyle = `rgb(${table[k]},${table[k + 1]},${table[k + 2]})`;
        ctx.beginPath();
        ctx.moveTo(a.x * dpr, a.y * dpr);
        ctx.lineTo(b.x * dpr, b.y * dpr);
        ctx.stroke();
      }
    };
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      map.off('movestart', reset);
      map.off('resize', resize);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    };
  }, [getMap, colormap, maxSpeed]);

  return <canvas ref={ref} className="pointer-events-none absolute inset-0 z-[1]" style={{ opacity }} aria-hidden />;
}
