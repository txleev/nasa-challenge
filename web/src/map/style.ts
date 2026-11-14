// Builds the MapLibre style JSON. Layer stack (bottom -> top):
//   background (Mars dust; shows at the poles) -> Viking colour -> CTX per region -> Viking tint (z9+)
//   -> hillshade -> labels (one layer per min-zoom band, from feature diameter)
import type { LayerSpecification, SourceSpecification, StyleSpecification } from 'maplibre-gl';
import { ATTRIBUTION, COLORS, CTX_MIN_ZOOM, CTX_TINT_OPACITY, VIKING_FILE, tileUrl, type Region } from './config';
import type { DemInfo } from './demProtocol';

const pm = (file: string) => `pmtiles://${tileUrl(file)}`;
export const LABEL_BANDS = Array.from({ length: 14 }, (_, i) => i); // min-zoom 0..13

export function buildStyle(regions: Region[], dem: DemInfo): StyleSpecification {
  // marsdem:// = dem.pmtiles with missing tiles filled from their ancestor (demProtocol.ts), so terrain never drops to 0 m.
  const demTiles = { tiles: ['marsdem://{z}/{x}/{y}'], minzoom: dem.minzoom, maxzoom: dem.maxzoom };
  const sources: Record<string, SourceSpecification> = {
    viking: { type: 'raster', url: pm(VIKING_FILE), tileSize: 256, attribution: ATTRIBUTION.imagery },
    // Terrain and hillshade use separate sources (MapLibre recommendation: better quality/perf).
    // tiles/scripts/demtiles.py writes 512 px lossless-WebP terrain-RGB: global z0-8 + HRSC z9-10 in regions.
    'dem-terrain': { type: 'raster-dem', ...demTiles, tileSize: 512, encoding: 'mapbox', attribution: `${ATTRIBUTION.elevation} ${ATTRIBUTION.regionalElevation}` },
    'dem-hillshade': { type: 'raster-dem', ...demTiles, tileSize: 512, encoding: 'mapbox' },
    // Outlines of the regions that have 5 m CTX / 50 m HRSC / 25 cm HiRISE detail.
    regions: {
      type: 'geojson',
      data: {
        type: 'FeatureCollection',
        features: regions.map((r) => {
          const [w, so, e, n] = r.bbox;
          return { type: 'Feature', properties: { id: r.id, name: r.name }, geometry: { type: 'LineString', coordinates: [[w, so], [e, so], [e, n], [w, n], [w, so]] } };
        }),
      },
    },
    names: { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, attribution: ATTRIBUTION.names },
  };
  const layers: LayerSpecification[] = [
    { id: 'background', type: 'background', paint: { 'background-color': COLORS.poleFill } },
    { id: 'viking', type: 'raster', source: 'viking', paint: { 'raster-fade-duration': 150 } },
  ];

  for (const r of regions) {
    if (!r.imageryUrl) continue;
    sources[`ctx-${r.id}`] = { type: 'raster', url: pm(r.imageryUrl), tileSize: 256, bounds: r.bbox, attribution: ATTRIBUTION.imagery };
    layers.push({ id: `ctx-${r.id}`, type: 'raster', source: `ctx-${r.id}`, minzoom: CTX_MIN_ZOOM - 0.5, metadata: { group: 'ctx' } });
  }

  for (const r of regions) {
    if (!r.hiriseUrl || !r.hiriseBbox) continue;
    sources[`hirise-${r.id}`] = { type: 'raster', url: pm(r.hiriseUrl), tileSize: 256, bounds: r.hiriseBbox, attribution: ATTRIBUTION.imagery };
    layers.push({
      id: `hirise-${r.id}`, type: 'raster', source: `hirise-${r.id}`, minzoom: (r.hiriseMinZoom ?? 13) - 0.5,
      metadata: { group: 'ctx' }, paint: { 'raster-fade-duration': 150 },
    });
  }

  layers.push(
    {
      id: 'viking-tint', type: 'raster', source: 'viking', minzoom: CTX_MIN_ZOOM - 0.5,
      paint: { 'raster-opacity': CTX_TINT_OPACITY, 'raster-fade-duration': 0 },
    },
    {
      id: 'hillshade', type: 'hillshade', source: 'dem-hillshade',
      paint: {
        'hillshade-exaggeration': 0.35,
        'hillshade-shadow-color': '#1a0a05',
        'hillshade-highlight-color': '#ffe6cc',
        'hillshade-accent-color': '#3a1a0e',
      },
    },
  );

  layers.push({
    id: 'region-outline', type: 'line', source: 'regions', maxzoom: CTX_MIN_ZOOM + 1,
    paint: { 'line-color': '#ffd2b0', 'line-width': 1.4, 'line-dasharray': [3, 2], 'line-opacity': ['interpolate', ['linear'], ['zoom'], 6, 0.9, CTX_MIN_ZOOM + 1, 0] },
  });

  for (const band of LABEL_BANDS) {
    layers.push({
      id: `labels-${band}`, type: 'symbol', source: 'names', minzoom: band,
      filter: ['==', ['get', 'mz'], band], metadata: { group: 'labels' },
      layout: {
        'text-field': ['get', 'name'],
        'text-font': [band <= 3 ? 'Noto Sans Italic' : 'Noto Sans Regular'],
        'text-size': band <= 2 ? 15 : band <= 6 ? 13 : 12,
        'text-letter-spacing': band <= 3 ? 0.12 : 0.02,
        'text-transform': band <= 3 ? 'uppercase' : 'none',
        'text-max-width': 8,
        'symbol-sort-key': ['-', 0, ['coalesce', ['get', 'diameter_km'], 0]],
        'text-padding': 4,
      },
      paint: {
        'text-color': band <= 3 ? '#f6d7bf' : '#fff2e6',
        'text-halo-color': 'rgba(20,8,4,0.85)',
        'text-halo-width': 1.4,
      },
    });
  }

  return {
    version: 8,
    projection: { type: 'mercator' },
    glyphs: `${import.meta.env.BASE_URL}fonts/{fontstack}/{range}.pbf`,
    sky: {
      // Thin butterscotch Martian atmosphere instead of Earth blue.
      'sky-color': '#2a120a',
      'horizon-color': '#c9875f',
      'fog-color': '#b8724a',
      'sky-horizon-blend': 0.6,
      'horizon-fog-blend': 0.6,
      'fog-ground-blend': 0.85,
    },
    sources,
    layers,
  };
}
