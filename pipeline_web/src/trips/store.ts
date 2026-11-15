// Saved trips (this browser only) and past missions (real data shipped with the app).
import { normalizeLon } from '../map/mars';
import type { Trip } from './types';

const KEY = 'mars.trips.v1';

export function loadSavedTrips(): Trip[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function storeSavedTrips(list: Trip[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* private mode / full storage: trips just do not persist */
  }
}

interface MissionRecord {
  id: string;
  name: string;
  type: string;
  agency: string;
  dataStart: string;
  dataEnd?: string | null;
  landingSites?: { name: string; lon: number; lat: number; date: string; verified?: boolean }[];
  archives: { name: string; url: string }[];
}

const base = import.meta.env.BASE_URL;
const json = <T,>(file: string) => fetch(base + file).then((r) => (r.ok ? (r.json() as Promise<T>) : Promise.reject(new Error(`${file}: HTTP ${r.status}`))));

/** Keep at most `max` points of a dense path (first and last always kept). */
function thin<T>(pts: T[], max: number): T[] {
  if (pts.length <= max) return pts;
  const step = (pts.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => pts[Math.round(i * step)]);
}

let past: Promise<Trip[]> | null = null;

/** Real missions as trips: Perseverance with its driven path; other landers and rovers as their landing sites. */
export function loadPastMissions(): Promise<Trip[]> {
  return (past ??= (async () => {
    const trips: Trip[] = [];
    const [catalogue, traverse, waypoints] = await Promise.all([
      json<{ missions: MissionRecord[] }>('data/missions.json').catch(() => ({ missions: [] })),
      json<{ path: [number, number, number][] }>('missions/perseverance-traverse.json').catch(() => null),
      json<{ waypoints: { sol: number; lon: number; lat: number; distKm: number }[] }>('missions/perseverance-waypoints.json').catch(() => null),
    ]);
    if (traverse?.path.length) {
      const first = traverse.path[0];
      const last = traverse.path[traverse.path.length - 1];
      const km = waypoints?.waypoints.at(-1)?.distKm;
      trips.push({
        id: 'past-m2020-traverse',
        name: 'Perseverance traverse',
        kind: 'past',
        mode: 'robot',
        subtitle: `Driven path, sols ${first[2]}–${last[2]}${km ? `, ${km.toFixed(1)} km logged by the rover` : ''}`,
        waypoints: [
          { lon: first[0], lat: first[1], name: `Sol ${first[2]}` },
          { lon: last[0], lat: last[1], name: `Sol ${last[2]}` },
        ],
        path: thin(traverse.path, 3000).map(([lon, lat]) => [normalizeLon(lon), lat]),
        source: { title: 'Perseverance traverse and waypoints — NASA/JPL MMGIS', url: 'https://mars.nasa.gov/mmgis-maps/M20/Layers/json/M20_traverse.json' },
      });
    }
    for (const m of catalogue.missions) {
      for (const s of m.landingSites ?? []) {
        trips.push({
          id: `past-${m.id}-${s.name}`,
          name: `${m.name}: ${s.name}`,
          kind: 'past',
          mode: 'robot',
          subtitle: `Landing site, ${s.date}${s.verified ? '' : ' · coordinates not yet hand-checked'}${m.type === 'rover' ? ' · driven path not loaded yet' : ''}`,
          waypoints: [{ lon: normalizeLon(s.lon), lat: s.lat, name: s.name }],
          source: m.archives[0] ? { title: m.archives[0].name, url: m.archives[0].url } : undefined,
        });
      }
    }
    return trips;
  })());
}
