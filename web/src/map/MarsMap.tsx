import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import Map, { type MapRef } from 'react-map-gl/maplibre';
import maplibregl, { type Map as MLMap } from 'maplibre-gl';
import { Protocol } from 'pmtiles';
import 'maplibre-gl/dist/maplibre-gl.css';
import { buildStyle } from './style';
import { CTX_TINT_OPACITY, DEM_FILE, HERO_REGION_ID, MAX_PITCH, MAX_ZOOM, OUTSIDE_MAX_ZOOM, PITCH_3D, REGION_MARGIN_DEG, tileUrl, type Region } from './config';
import { MARS_EXAGGERATION, bboxIntersects, labelMinZoom, normalizeLon, worldFitZoom, zoomForDiameter } from './mars';
import { registerDemProtocol, type DemInfo } from './demProtocol';
import { MapControls } from './controls/MapControls';
import { LayerSwitcher, type LayerSettings } from './controls/LayerSwitcher';
import { InfoBar } from './controls/InfoBar';
import { SearchBox, type PlaceFeature } from './controls/SearchBox';
import { RegionChips } from './controls/RegionChips';

// PMTiles protocol: one singleton per page.
let protocolReady = false;
function ensureProtocol() {
  if (protocolReady) return;
  maplibregl.addProtocol('pmtiles', new Protocol({ metadata: true }).tile);
  protocolReady = true;
}

export interface MarsMapApi {
  flyToRegion: (id?: string) => void;
}

interface Props {
  apiRef?: RefObject<MarsMapApi | null>;
  onFirstRender?: () => void;
  onUserInteract?: () => void;
}

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const isMobile = () => window.matchMedia('(max-width: 640px)').matches;

// Flat map: whole planet fills the width.
const initialZoom = () => worldFitZoom(window.innerWidth);

let demInfo: Promise<DemInfo> | null = null; // protocol registered once per page

export default function MarsMap({ apiRef, onFirstRender, onUserInteract }: Props) {
  ensureProtocol();
  const mapRef = useRef<MapRef>(null);
  const [regions, setRegions] = useState<Region[] | null>(null);
  const [places, setPlaces] = useState<PlaceFeature[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [settings, setSettings] = useState<LayerSettings>({
    imagery: 'ctx', hillshade: true, labels: true, tint: CTX_TINT_OPACITY, exaggeration: MARS_EXAGGERATION,
  });
  const interacted = useRef(false);
  const mobile = useMemo(isMobile, []);
  const [dem, setDem] = useState<DemInfo | null>(null);

  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}data/regions.generated.json`)
      .then((r) => (r.ok ? r.json() : []))
      .then(setRegions)
      .catch(() => setRegions([]));
    demInfo ??= registerDemProtocol(tileUrl(DEM_FILE));
    demInfo.then(setDem).catch((e) => {
      console.warn('[mars] DEM unavailable, flat map only', e);
      setDem({ minzoom: 0, maxzoom: 0 });
    });
  }, []);

  const style = useMemo(() => (regions && dem ? buildStyle(regions, dem) : null), [regions, dem]);
  const getMap = useCallback((): MLMap | undefined => mapRef.current?.getMap(), []);

  // Place names: load once, add a label min-zoom per feature, feed the map + search.
  useEffect(() => {
    if (!loaded) return;
    fetch(`${import.meta.env.BASE_URL}data/nomenclature.geojson`)
      .then((r) => r.json())
      .then((fc: GeoJSON.FeatureCollection<GeoJSON.Point>) => {
        for (const f of fc.features) {
          const p = f.properties as Record<string, unknown>;
          p.mz = labelMinZoom(Number(p.diameter_km));
          f.geometry.coordinates[0] = normalizeLon(f.geometry.coordinates[0]);
        }
        (getMap()?.getSource('names') as maplibregl.GeoJSONSource | undefined)?.setData(fc);
        setPlaces(fc.features as PlaceFeature[]);
      })
      .catch((e) => console.warn('[mars] nomenclature load failed', e));
  }, [loaded, getMap]);

  // Layer settings -> map
  useEffect(() => {
    const map = getMap();
    if (!map || !loaded) return;
    const vis = (on: boolean) => (on ? 'visible' : 'none');
    for (const l of map.getStyle().layers) {
      const group = (l.metadata as { group?: string } | undefined)?.group;
      if (group === 'ctx') map.setLayoutProperty(l.id, 'visibility', vis(settings.imagery === 'ctx'));
      if (group === 'labels') map.setLayoutProperty(l.id, 'visibility', vis(settings.labels));
    }
    map.setLayoutProperty('viking-tint', 'visibility', vis(settings.imagery === 'ctx' && settings.tint > 0));
    map.setPaintProperty('viking-tint', 'raster-opacity', settings.tint);
    map.setLayoutProperty('hillshade', 'visibility', vis(settings.hillshade));
  }, [settings, loaded, getMap]);

  const flyTo = useCallback((opts: maplibregl.JumpToOptions) => {
    const map = getMap();
    if (!map) return;
    interacted.current = true;
    map.setMaxZoom(MAX_ZOOM); // flights target regions/places; the outside cap is re-applied on moveend
    if (reducedMotion()) map.jumpTo(opts);
    else map.flyTo({ ...opts, essential: true, speed: 1.1, curve: 1.5 });
  }, [getMap]);

  const flyToRegion = useCallback((id?: string) => {
    const map = getMap();
    const r = regions?.find((x) => x.id === (id ?? HERO_REGION_ID)) ?? regions?.[0];
    if (!map || !r) return;
    const cam = map.cameraForBounds(r.bbox, { padding: mobile ? 20 : 80 });
    flyTo({ center: cam?.center ?? r.center, zoom: Math.min((cam?.zoom ?? 8) + 0.3, 12), pitch: PITCH_3D, bearing: -15 });
  }, [regions, getMap, flyTo, mobile]);

  const flyToPlace = useCallback((f: PlaceFeature) => {
    const [lng, lat] = f.geometry.coordinates;
    flyTo({ center: [lng, lat], zoom: Math.min(zoomForDiameter(f.properties.diameter_km, mobile ? 300 : 500), 13) });
  }, [flyTo, mobile]);

  useEffect(() => {
    if (apiRef) apiRef.current = { flyToRegion };
  }, [apiRef, flyToRegion]);

  // Report the first real user interaction (the landing hero hides its overlay).
  useEffect(() => {
    const map = getMap();
    if (!map || !loaded) return;
    const stop = (e?: { originalEvent?: unknown }) => {
      if (e && !e.originalEvent) return;
      if (!interacted.current) onUserInteract?.();
      interacted.current = true;
    };
    map.on('movestart', stop);
    const canvas = map.getCanvasContainer();
    const onDown = () => stop();
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('wheel', onDown, { passive: true });
    return () => {
      map.off('movestart', stop);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('wheel', onDown);
    };
  }, [loaded, getMap, onUserInteract]);

  // Detail only where it exists: full zoom when a developed region is in view, else cap at OUTSIDE_MAX_ZOOM
  // (1.3 km Viking / 2 km DEM — deeper would only magnify blur). Checked on moveend so flights are not cut.
  useEffect(() => {
    const map = getMap();
    if (!map || !loaded || !regions) return;
    const update = () => {
      const b = map.getBounds();
      const view: [number, number, number, number] = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
      const near = regions.some((r) => bboxIntersects(r.bbox, view, REGION_MARGIN_DEG));
      const max = near ? MAX_ZOOM : OUTSIDE_MAX_ZOOM;
      if (map.getMaxZoom() === max) return;
      // Ease out first; its moveend re-runs this and then lowers the cap (setMaxZoom mid-ease would jump).
      if (!near && map.getZoom() > max) return void map.easeTo({ zoom: max, duration: reducedMotion() ? 0 : 500 });
      map.setMaxZoom(max);
    };
    update();
    map.on('moveend', update);
    return () => void map.off('moveend', update);
  }, [loaded, getMap, regions]);

  // Stronger hillshade in 2D, subtler when tilted (the 3D terrain already shows relief).
  useEffect(() => {
    const map = getMap();
    if (!map || !loaded) return;
    // Fade out at close zoom: the DEM is 50-200 m, so it would only blur 5 m / 25 cm imagery.
    const update = () => {
      const base = map.getPitch() < 5 ? 0.45 : 0.2;
      map.setPaintProperty('hillshade', 'hillshade-exaggeration', ['interpolate', ['linear'], ['zoom'], 11, base, 15, 0.05]);
    };
    update();
    map.on('pitchend', update);
    return () => void map.off('pitchend', update);
  }, [loaded, getMap]);

  if (!style) return null;

  return (
    <div className="absolute inset-0">
      <Map
        ref={mapRef}
        mapLib={maplibregl}
        mapStyle={style}
        styleDiffing={false}
        initialViewState={{ longitude: 0, latitude: 0, zoom: initialZoom(), pitch: 0, bearing: 0 }}
        minZoom={0}
        maxZoom={MAX_ZOOM}
        maxPitch={MAX_PITCH}
        terrain={{ source: 'dem-terrain', exaggeration: settings.exaggeration }}
        hash
        attributionControl={{ compact: true }}
        maxTileCacheSize={512}
        renderWorldCopies={false}
        style={{ position: 'absolute', inset: 0 }}
        onLoad={(e) => {
          if (import.meta.env.DEV) (window as unknown as { __marsMap: MLMap }).__marsMap = e.target;
          setLoaded(true);
        }}
        onIdle={() => onFirstRender?.()}
      />
      {loaded && (
        <>
          <div className="pointer-events-none absolute left-3 right-3 top-3 z-10 flex flex-col gap-2 sm:right-auto sm:w-80">
            <SearchBox places={places} onSelect={flyToPlace} />
            {regions && regions.length > 0 && <RegionChips regions={regions} onSelect={flyToRegion} />}
          </div>
          <LayerSwitcher settings={settings} onChange={setSettings} mobile={mobile} />
          <MapControls getMap={getMap} mobile={mobile} reducedMotion={reducedMotion} />
          <InfoBar getMap={getMap} exaggeration={settings.exaggeration} mobile={mobile} />
        </>
      )}
    </div>
  );
}
