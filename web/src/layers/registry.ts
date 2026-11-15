// Layer registry (web/public/data/layers.json). Adding a layer = a registry entry + pipeline output; no new components.
import { TILES_BASE_URL } from '../map/config';

export type LayerKind = 'raster-colorized' | 'raster-values' | 'raster-tiles' | 'vector-points' | 'vector-lines' | 'vector-polygons' | 'wind-particles' | 'globe-effect';
export type Confidence = 'High' | 'Medium' | 'Low';

export interface RegistryLayer {
  id: string;
  title: string;
  group: string;
  kind: LayerKind;
  missions: string[];
  /** url may contain ${TILES}; `bounds` [w,s,e,n] for single images; `v_url` for the v-component of wind. */
  source: { url: string; format: 'png' | 'webp' | 'pmtiles' | 'geojson' | 'bin-grid'; bounds?: [number, number, number, number]; v_url?: string };
  /** For raster-tiles with one file per date: values [{t, ls, label}] and {t} in source.url. Grid layers read time from their index. */
  time?: { dimension: 'ls' | 'sol' | 'date' | 'localTime'; values: unknown; default?: number; localTime?: { values: number[]; default?: number } };
  altitude?: { levels_km: number[]; default: number };
  legend: { unit: string; colormap: string; min: number; max: number; labels?: { value: number; label: string }[] };
  opacity: number;
  minzoom?: number;
  maxzoom?: number;
  attribution: string;
  info: string;
  confidence?: Confidence;
  confidence_reason?: string;
  site?: string | null;
  defaultVisible?: boolean;
  /** vector-points look: circle colour/radius, show `name` labels (default true). */
  style?: { color?: string; radius?: number; label?: boolean };
  /** Click a point -> chart of chart.url[feature.properties.id]. */
  chart?: ChartSpec;
}

export interface ChartSeries { key: string; label: string; unit: string; scale?: 'linear' | 'log'; panel?: string }
export interface ChartSpec {
  /** JSON {featureId: {axisKey: number[], seriesKey: (number|null)[] ...}} */
  url: string;
  /** profile: axis (altitude) on y, values on x. timeseries: axis (sol/date) on x, values on y. */
  type: 'profile' | 'timeseries';
  axis: { key: string; label: string; unit: string };
  series: ChartSeries[];
  /** "{date} Ls {ls}°" filled from the clicked feature's properties. */
  subtitle?: string;
}

export const GROUP_ORDER = ['Surface', 'Composition', 'Ice & water', 'Hazards', 'Atmosphere', 'Missions'];
export const REGISTRY_URL = `${import.meta.env.BASE_URL}data/layers.json`;
export const MISSIONS_URL = `${import.meta.env.BASE_URL}data/missions.json`;

/** ${TILES}/x -> tile server; relative paths -> app base; absolute URLs unchanged. */
export function resolveUrl(url: string, base = import.meta.env.BASE_URL, tiles = TILES_BASE_URL): string {
  if (url.includes('${TILES}')) return url.replace('${TILES}', tiles);
  if (/^https?:\/\//.test(url)) return url;
  return `${base.replace(/\/?$/, '/')}${url.replace(/^\//, '')}`;
}

export interface TimedValue { t: string; ls: number; label: string }
export const timedValues = (l: RegistryLayer): TimedValue[] =>
  Array.isArray(l.time?.values) ? (l.time!.values as TimedValue[]).filter((v) => typeof v === 'object' && v !== null && 'ls' in v) : [];

/** Plain-language season for a solar longitude (northern hemisphere). */
export function seasonLabel(ls: number): string {
  const l = ((ls % 360) + 360) % 360;
  const names = ['N spring', 'N summer', 'N autumn', 'N winter'];
  return names[Math.floor(l / 90)];
}

export function groupLayers(layers: RegistryLayer[]): [string, RegistryLayer[]][] {
  const groups = new Map<string, RegistryLayer[]>();
  for (const l of layers) groups.set(l.group, [...(groups.get(l.group) ?? []), l]);
  const rank = (g: string) => (GROUP_ORDER.indexOf(g) + 1 || 99);
  return [...groups.entries()].sort((a, b) => rank(a[0]) - rank(b[0]));
}

export const AGENCY_FLAG: Record<string, string> = {
  NASA: '🇺🇸', ESA: '🇪🇺', ISRO: '🇮🇳', CNSA: '🇨🇳', 'UAE (MBRSC)': '🇦🇪', 'ESA/Roscosmos': '🇪🇺🇷🇺',
};
export const TYPE_ICON: Record<string, string> = { orbiter: '🛰️', lander: '📍', rover: '🚙', helicopter: '🚁', flyby: '☄️' };

export interface Mission {
  id: string; name: string; agency: string; type: string; dataStart: string; dataEnd: string | null; statusNote?: string;
  instruments: string[]; mapUses: string[]; archives: { name: string; url: string }[]; licenceNote: string;
  landingSites?: { name: string; date: string; lon: number; lat: number; source: string; verified: boolean }[];
}
