// Trip planning on the 2D map: click to drop waypoints, see quick numbers, save, or open a past mission.
import { useCallback, useEffect, useRef, useState } from 'react';
import type maplibregl from 'maplibre-gl';
import type { Map as MLMap } from 'maplibre-gl';
import { elevationAt } from '../map/demProtocol';
import { marsDistanceKm, normalizeLon } from '../map/mars';
import { MODES, type TravelMode } from './modes';
import { loadPastMissions, loadSavedTrips, storeSavedTrips } from './store';
import { newTripId, type Trip } from './types';

export interface QuickStats {
  km: number;
  climbM: number;
  descentM: number;
  hours: number;
  sols: number;
  profile: { d: number; h: number }[];
  /** Elevation at each waypoint, metres (null where the DEM has nothing). */
  waypointElev: (number | null)[];
}

const blank = (): Trip => ({ id: newTripId(), name: '', kind: 'planned', mode: 'foot', waypoints: [] });
const SRC = 'trip';

function geojson(trip: Trip): GeoJSON.FeatureCollection {
  const line = trip.path ?? trip.waypoints.map((w) => [w.lon, w.lat] as [number, number]);
  const last = trip.waypoints.length - 1;
  return {
    type: 'FeatureCollection',
    features: [
      ...(line.length > 1 ? [{ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: line } }] : []),
      ...trip.waypoints.map((w, i) => ({
        type: 'Feature' as const,
        properties: { label: w.name || (i === 0 ? 'Start' : i === last ? 'End' : String(i)) },
        geometry: { type: 'Point' as const, coordinates: [w.lon, w.lat] },
      })),
    ],
  };
}

export function useTripPlanner(getMap: () => MLMap | undefined, loaded: boolean, flyTo: (o: maplibregl.JumpToOptions) => void) {
  const [trip, setTrip] = useState<Trip>(blank);
  const [adding, setAdding] = useState(false);
  const [saved, setSaved] = useState<Trip[]>(loadSavedTrips);
  const [past, setPast] = useState<Trip[]>([]);
  const [stats, setStats] = useState<QuickStats | null>(null);
  const editable = trip.kind === 'planned';

  useEffect(() => { loadPastMissions().then(setPast, () => setPast([])); }, []);

  // Source + layers, once.
  useEffect(() => {
    const map = getMap();
    if (!map || !loaded || map.getSource(SRC)) return;
    map.addSource(SRC, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({ id: 'trip-casing', type: 'line', source: SRC, filter: ['==', ['geometry-type'], 'LineString'], paint: { 'line-color': '#1b1411', 'line-width': 6, 'line-opacity': 0.7 }, layout: { 'line-cap': 'round', 'line-join': 'round' } });
    map.addLayer({ id: 'trip-line', type: 'line', source: SRC, filter: ['==', ['geometry-type'], 'LineString'], paint: { 'line-color': '#ff8a3d', 'line-width': 3 }, layout: { 'line-cap': 'round', 'line-join': 'round' } });
    map.addLayer({ id: 'trip-points', type: 'circle', source: SRC, filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 7, 'circle-color': '#ff8a3d', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } });
    map.addLayer({
      id: 'trip-labels', type: 'symbol', source: SRC, filter: ['==', ['geometry-type'], 'Point'],
      layout: { 'text-field': ['get', 'label'], 'text-font': ['Noto Sans Regular'], 'text-size': 12, 'text-offset': [0, -1.3], 'text-allow-overlap': true },
      paint: { 'text-color': '#fff2e6', 'text-halo-color': 'rgba(20,8,4,0.9)', 'text-halo-width': 1.5 },
    });
  }, [getMap, loaded]);

  useEffect(() => {
    if (!loaded) return;
    (getMap()?.getSource(SRC) as maplibregl.GeoJSONSource | undefined)?.setData(geojson(trip));
  }, [trip, loaded, getMap]);

  // Clicks add waypoints while "adding" is on.
  useEffect(() => {
    const map = getMap();
    if (!map || !loaded || !adding || !editable) return;
    const onClick = (e: maplibregl.MapMouseEvent) => {
      setTrip((t) => ({ ...t, savedAt: undefined, waypoints: [...t.waypoints, { lon: normalizeLon(e.lngLat.lng), lat: e.lngLat.lat }] }));
    };
    map.on('click', onClick);
    map.getCanvas().style.cursor = 'crosshair';
    return () => {
      map.off('click', onClick);
      map.getCanvas().style.cursor = '';
    };
  }, [getMap, loaded, adding, editable]);

  // Quick numbers: straight legs on the sphere, heights read from the DEM tiles along them.
  const run = useRef(0);
  useEffect(() => {
    const line = trip.path ?? trip.waypoints.map((w) => [w.lon, w.lat] as [number, number]);
    if (line.length < 2) return setStats(null);
    const id = ++run.current;
    const timer = setTimeout(async () => {
      const cum = [0];
      for (let i = 1; i < line.length; i++) cum.push(cum[i - 1] + marsDistanceKm(line[i - 1], line[i]));
      const km = cum[cum.length - 1];
      const N = 96;
      const profile: { d: number; h: number }[] = [];
      let seg = 1;
      for (let n = 0; n <= N; n++) {
        const d = (km * n) / N;
        while (seg < line.length - 1 && cum[seg] < d) seg++;
        const t = cum[seg] > cum[seg - 1] ? (d - cum[seg - 1]) / (cum[seg] - cum[seg - 1]) : 0;
        const e = await elevationAt(line[seg - 1][0] + (line[seg][0] - line[seg - 1][0]) * t, line[seg - 1][1] + (line[seg][1] - line[seg - 1][1]) * t);
        if (run.current !== id) return;
        if (e) profile.push({ d, h: e.meters });
      }
      const waypointElev = await Promise.all(trip.waypoints.map((w) => elevationAt(w.lon, w.lat).then((e) => e?.meters ?? null)));
      if (run.current !== id) return;
      let climbM = 0, descentM = 0;
      for (let i = 1; i < profile.length; i++) {
        const dh = profile[i].h - profile[i - 1].h;
        if (dh > 0) climbM += dh; else descentM -= dh;
      }
      const hours = km / MODES[trip.mode].paceKmh;
      setStats({ km, climbM, descentM, hours, sols: hours / MODES[trip.mode].hoursPerSol, profile, waypointElev });
    }, 250);
    return () => clearTimeout(timer);
  }, [trip.waypoints, trip.path, trip.mode]);

  const show = useCallback((t: Trip) => {
    const map = getMap();
    const pts = [...t.waypoints.map((w) => [w.lon, w.lat]), ...(t.path ?? [])];
    if (!map || !pts.length) return;
    const lons = pts.map((p) => p[0]), lats = pts.map((p) => p[1]);
    const b: [number, number, number, number] = [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)];
    if (b[0] === b[2] && b[1] === b[3]) return flyTo({ center: [b[0], b[1]], zoom: 11 });
    const cam = map.cameraForBounds(b, { padding: 90 });
    flyTo({ center: cam?.center ?? [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], zoom: Math.min(cam?.zoom ?? 9, 16), bearing: 0 });
  }, [getMap, flyTo]);

  const replace = useCallback((t: Trip) => setTrip((cur) => (cur.id === t.id ? t : cur)), []);

  return {
    trip, adding, replace, saved, past, stats, editable,
    setAdding,
    setName: (name: string) => setTrip((t) => ({ ...t, name, savedAt: undefined })),
    setNotes: (notes: string) => setTrip((t) => ({ ...t, notes, savedAt: undefined })),
    setStart: (start: Trip['start']) => setTrip((t) => ({ ...t, start, savedAt: undefined })),
    setWaypoints: (waypoints: Trip['waypoints']) => setTrip((t) => ({ ...t, waypoints, savedAt: undefined })),
    setStay: (i: number, h: number) => setTrip((t) => ({ ...t, savedAt: undefined, waypoints: t.waypoints.map((w, k) => (k === i ? { ...w, stayHours: Math.max(0, h) } : w)) })),
    setMode: (mode: TravelMode) => setTrip((t) => ({ ...t, mode, savedAt: undefined })),
    undo: () => setTrip((t) => ({ ...t, savedAt: undefined, waypoints: t.waypoints.slice(0, -1) })),
    removeAt: (i: number) => setTrip((t) => ({ ...t, savedAt: undefined, waypoints: t.waypoints.filter((_, k) => k !== i) })),
    reset: () => { setTrip(blank()); setAdding(true); },
    save: () => {
      const t: Trip = { ...trip, name: trip.name.trim() || `Trip ${saved.length + 1}`, savedAt: new Date().toISOString() };
      const list = [t, ...saved.filter((s) => s.id !== t.id)];
      setTrip(t); setSaved(list); storeSavedTrips(list);
    },
    remove: (id: string) => { const list = saved.filter((s) => s.id !== id); setSaved(list); storeSavedTrips(list); },
    open: (t: Trip) => { setAdding(false); setTrip(t); show(t); },
  };
}
export type TripPlanner = ReturnType<typeof useTripPlanner>;
