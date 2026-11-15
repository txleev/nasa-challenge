// Generic layer system: reads the registry and keeps MapLibre in sync with active layers, opacity, season (Ls),
// local time and altitude. Grid layers (bin-grid) are coloured client-side into a Web-Mercator image source.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Map as MLMap, ImageSource } from 'maplibre-gl';
import { WORLD_COORDS, loadFrame, renderMercator, sample, lsDist, type GridHeader } from './binGrid';
import { MISSIONS_URL, REGISTRY_URL, resolveUrl, timedValues, type Mission, type RegistryLayer } from './registry';

const BEFORE = 'region-outline';
const BLANK = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const GRID_PX = 512;
const lid = (id: string) => `reg-${id}`;

export interface GridFrame { values: Float32Array; header: GridHeader; label: string }
export interface WindFrame { u: Float32Array; v: Float32Array; header: GridHeader; label: string }

const EMPTY = { type: 'FeatureCollection' as const, features: [] };

function addToMap(map: MLMap, l: RegistryLayer) {
  const id = lid(l.id);
  if (map.getSource(`${id}-attr`)) return;
  // Image sources cannot carry attribution, so every layer gets an empty GeoJSON "carrier" source with it; MapLibre's
  // attribution control lists a source only while one of its layers is visible -> footer = active layers' credits.
  map.addSource(`${id}-attr`, { type: 'geojson', data: EMPTY, attribution: l.attribution });
  map.addLayer({ id: `${id}-attr`, type: 'circle', source: `${id}-attr`, layout: { visibility: 'none' } });
  const before = map.getLayer(BEFORE) ? BEFORE : undefined;
  const hidden = { visibility: 'none' as const };
  const raster = () => map.addLayer({ id, type: 'raster', source: id, layout: hidden, minzoom: l.minzoom ?? 0,
    paint: { 'raster-opacity': l.opacity, 'raster-fade-duration': 0, 'raster-resampling': 'linear' } }, before);
  if (l.kind === 'raster-colorized' && l.source.bounds) {
    const [w, s, e, n] = l.source.bounds;
    map.addSource(id, { type: 'image', url: resolveUrl(l.source.url), coordinates: [[w, n], [e, n], [e, s], [w, s]] });
    raster();
  } else if (l.kind === 'raster-values') {
    map.addSource(id, { type: 'image', url: BLANK, coordinates: WORLD_COORDS });
    raster();
  } else if (l.kind === 'vector-points') {
    map.addSource(id, { type: 'geojson', data: resolveUrl(l.source.url) });
    const r = l.style?.radius ?? 6;
    map.addLayer({ id, type: 'circle', source: id, layout: hidden, paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 0, r, 6, r * 1.5], 'circle-color': l.style?.color ?? '#fdae61',
      'circle-stroke-color': '#1c0f0a', 'circle-stroke-width': r < 5 ? 1 : 2, 'circle-opacity': l.opacity } });
    if (l.style?.label !== false) map.addLayer({ id: `${id}-label`, type: 'symbol', source: id, layout: { ...hidden, 'text-field': ['get', 'name'],
      'text-font': ['Noto Sans Regular'], 'text-size': 12, 'text-offset': [0, 1.1], 'text-anchor': 'top' },
      paint: { 'text-color': '#ffe2c4', 'text-halo-color': 'rgba(20,8,4,0.9)', 'text-halo-width': 1.4 } });
  } else if (l.kind === 'wind-particles') {
    // drawn by WindParticles on a canvas; only the attribution carrier lives on the map
  }
  // raster-tiles are added per time step in syncTiles()
}

export function useLayerSystem(getMap: () => MLMap | undefined, loaded: boolean) {
  const [layers, setLayers] = useState<RegistryLayer[]>([]);
  const [missions, setMissions] = useState<Mission[]>([]);
  const [active, setActive] = useState<Set<string>>(new Set());
  const [opacity, setOpacity] = useState<Record<string, number>>({});
  const [ls, setLs] = useState(205);
  const [lt, setLt] = useState(14);
  const [altKm, setAltKm] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [frameLabels, setFrameLabels] = useState<Record<string, string>>({});
  const [wind, setWind] = useState<WindFrame | null>(null);
  const [selectedMission, setSelectedMission] = useState<string | null>(null);
  const [selectedFeature, setSelectedFeature] = useState<{ layer: RegistryLayer; props: Record<string, unknown> } | null>(null);
  const grids = useRef<Record<string, GridFrame>>({});
  const tileStep = useRef<Record<string, string>>({});

  useEffect(() => {
    fetch(REGISTRY_URL).then((r) => (r.ok ? r.json() : { layers: [] })).then((j: { layers: RegistryLayer[] }) => {
      setLayers(j.layers);
      setActive(new Set(j.layers.filter((l) => l.defaultVisible).map((l) => l.id)));
      setOpacity(Object.fromEntries(j.layers.map((l) => [l.id, l.opacity])));
    }).catch((e) => console.warn('[layers] registry load failed', e));
    fetch(MISSIONS_URL).then((r) => r.json()).then((j: { missions: Mission[] }) => setMissions(j.missions))
      .catch((e) => console.warn('[layers] missions load failed', e));
  }, []);

  // Add every registry layer (hidden) once the style is ready.
  useEffect(() => {
    const map = getMap();
    if (!map || !loaded) return;
    for (const l of layers) addToMap(map, l);
  }, [layers, loaded, getMap]);

  // Visibility + opacity.
  useEffect(() => {
    const map = getMap();
    if (!map || !loaded) return;
    for (const l of layers) {
      const on = active.has(l.id) ? 'visible' : 'none';
      const op = opacity[l.id] ?? l.opacity;
      for (const id of [lid(l.id), `${lid(l.id)}-label`, `${lid(l.id)}-attr`]) {
        const ml = map.getLayer(id);
        if (!ml) continue;
        map.setLayoutProperty(id, 'visibility', on);
        if (ml.type === 'raster') map.setPaintProperty(id, 'raster-opacity', op);
        if (ml.type === 'circle' && l.kind === 'vector-points') map.setPaintProperty(id, 'circle-opacity', op);
      }
    }
  }, [layers, active, opacity, loaded, getMap]);

  // Grid layers: load the frame for (Ls, local time, altitude), colour it, push to the image source.
  useEffect(() => {
    const map = getMap();
    if (!map || !loaded) return;
    let cancelled = false;
    for (const l of layers) {
      if (!active.has(l.id)) continue;
      if (l.kind === 'raster-values') {
        loadFrame(resolveUrl(l.source.url), { ls, lt, altKm }).then(({ index, ref, values }) => {
          if (cancelled) return;
          grids.current[l.id] = { values, header: index.grid, label: ref.label };
          setFrameLabels((f) => (f[l.id] === ref.label ? f : { ...f, [l.id]: ref.label }));
          const rgba = renderMercator(values, index.grid, l.legend.colormap, l.legend.min, l.legend.max, GRID_PX);
          const c = document.createElement('canvas');
          c.width = c.height = GRID_PX;
          c.getContext('2d')!.putImageData(new ImageData(rgba, GRID_PX, GRID_PX), 0, 0);
          (map.getSource(lid(l.id)) as ImageSource | undefined)?.updateImage({ url: c.toDataURL(), coordinates: WORLD_COORDS });
        }).catch((e) => console.warn(`[layers] ${l.id}`, e));
      } else if (l.kind === 'wind-particles' && l.source.v_url) {
        Promise.all([loadFrame(resolveUrl(l.source.url), { ls, lt, altKm }), loadFrame(resolveUrl(l.source.v_url), { ls, lt, altKm })])
          .then(([u, v]) => {
            if (cancelled) return;
            setWind({ u: u.values, v: v.values, header: u.index.grid, label: u.ref.label });
            setFrameLabels((f) => ({ ...f, [l.id]: u.ref.label }));
          }).catch((e) => console.warn(`[layers] ${l.id}`, e));
      }
    }
    return () => void (cancelled = true);
  }, [layers, active, ls, lt, altKm, loaded, getMap]);

  // Time-stepped tile layers (e.g. MARCI daily maps): show the date nearest the chosen season.
  useEffect(() => {
    const map = getMap();
    if (!map || !loaded) return;
    for (const l of layers) {
      if (l.kind !== 'raster-tiles') continue;
      const id = lid(l.id);
      const vals = timedValues(l);
      const best = vals.length ? vals.reduce((a, b) => (lsDist(b.ls, ls) < lsDist(a.ls, ls) ? b : a)) : null;
      const step = best?.t ?? '';
      if (!active.has(l.id)) { if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', 'none'); continue; }
      if (tileStep.current[l.id] !== step) {
        if (map.getLayer(id)) map.removeLayer(id);
        if (map.getSource(id)) map.removeSource(id);
        map.addSource(id, { type: 'raster', url: `pmtiles://${resolveUrl(l.source.url.replace('{t}', step))}`, tileSize: 256 });
        map.addLayer({ id, type: 'raster', source: id, paint: { 'raster-opacity': opacity[l.id] ?? l.opacity, 'raster-fade-duration': 0 } },
          map.getLayer(BEFORE) ? BEFORE : undefined);
        tileStep.current[l.id] = step;
        if (best) setFrameLabels((f) => ({ ...f, [l.id]: best.label }));
      }
      map.setLayoutProperty(id, 'visibility', 'visible');
      map.setPaintProperty(id, 'raster-opacity', opacity[l.id] ?? l.opacity);
    }
  }, [layers, active, ls, opacity, loaded, getMap]);

  // Play: one Mars year in ~25 s.
  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => setLs((v) => (v + 2) % 360), 140);
    return () => clearInterval(t);
  }, [playing]);

  const activeLayers = useMemo(() => layers.filter((l) => active.has(l.id)), [layers, active]);
  const hasTime = activeLayers.some((l) => l.time);
  const hasLocalTime = activeLayers.some((l) => l.time?.localTime);
  const altitudeLevels = useMemo(() => {
    const s = new Set<number>();
    activeLayers.forEach((l) => l.altitude?.levels_km.forEach((k) => s.add(k)));
    return [...s].sort((a, b) => a - b);
  }, [activeLayers]);

  /** Values under the cursor for active grid layers, e.g. "Ground temperature 213 K (−60 °C)". */
  const readout = useCallback((lng: number, lat: number): string[] => {
    const out: string[] = [];
    for (const l of activeLayers) {
      if (l.kind === 'raster-values') {
        const g = grids.current[l.id];
        if (!g) continue;
        const v = sample(g.values, g.header, lng, lat);
        if (!Number.isFinite(v)) continue;
        const unit = g.header.unit;
        const extra = unit === 'K' ? ` (${Math.round(v - 273.15)} °C)` : '';
        out.push(`${l.title}: ${v < 10 ? v.toFixed(2) : Math.round(v)} ${unit}${extra}`);
      } else if (l.kind === 'wind-particles' && wind) {
        const u = sample(wind.u, wind.header, lng, lat), v = sample(wind.v, wind.header, lng, lat);
        if (Number.isFinite(u)) out.push(`Wind: ${Math.hypot(u, v).toFixed(0)} m/s`);
      }
    }
    return out;
  }, [activeLayers, wind]);

  const toggle = useCallback((id: string) => setActive((a) => {
    const n = new Set(a);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  }), []);

  /** Click on a point: layers with `chart` open the chart; landing sites select their mission. */
  useEffect(() => {
    const map = getMap();
    if (!map || !loaded) return;
    const pts = layers.filter((l) => l.kind === 'vector-points' && map.getLayer(lid(l.id)));
    const handlers = pts.map((l) => {
      const onClick = (e: { features?: { properties: Record<string, unknown> }[] }) => {
        const props = e.features?.[0]?.properties;
        if (!props) return;
        if (l.chart) setSelectedFeature({ layer: l, props });
        if (typeof props.mission === 'string') setSelectedMission(props.mission);
      };
      return [lid(l.id), onClick] as const;
    });
    const enter = () => void (map.getCanvas().style.cursor = 'pointer');
    const leave = () => void (map.getCanvas().style.cursor = '');
    for (const [id, h] of handlers) { map.on('click', id, h as never); map.on('mouseenter', id, enter); map.on('mouseleave', id, leave); }
    return () => { for (const [id, h] of handlers) { map.off('click', id, h as never); map.off('mouseenter', id, enter); map.off('mouseleave', id, leave); } };
  }, [layers, loaded, getMap]);

  // Hide the chart when its layer is switched off.
  useEffect(() => {
    if (selectedFeature && !active.has(selectedFeature.layer.id)) setSelectedFeature(null);
  }, [active, selectedFeature]);

  return {
    layers, missions, active, toggle, opacity, setOpacity, ls, setLs, lt, setLt, altKm, setAltKm, playing, setPlaying,
    frameLabels, wind, readout, activeLayers, hasTime, hasLocalTime, altitudeLevels, selectedMission, setSelectedMission,
    selectedFeature, setSelectedFeature,
  };
}
export type LayerSystem = ReturnType<typeof useLayerSystem>;
