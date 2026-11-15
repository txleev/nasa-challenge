import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { ThemeToggle } from '../theme';
import Map, { type MapRef } from 'react-map-gl/maplibre';
import maplibregl, { type Map as MLMap } from 'maplibre-gl';
import { Protocol } from 'pmtiles';
import 'maplibre-gl/dist/maplibre-gl.css';
import { buildStyle } from './style';
import { CTX_TINT_OPACITY, DEM_FILE, HERO_REGION_ID, MAX_ZOOM, OUTSIDE_MAX_ZOOM, REGION_MARGIN_DEG, tileUrl, type Region } from './config';
import { bboxIntersects, labelMinZoom, normalizeLon, worldFitZoom, zoomForDiameter } from './mars';
import { ensureDem, type DemInfo } from './demProtocol';
import { MapControls } from './controls/MapControls';
import { LayerSwitcher, type LayerSettings } from './controls/LayerSwitcher';
import { InfoBar } from './controls/InfoBar';
import { SearchBox, type PlaceFeature } from './controls/SearchBox';
import { RegionChips } from './controls/RegionChips';
import { useLayerSystem } from '../layers/useLayerSystem';
import { Legend } from '../layers/Legend';
import { TimeControls } from '../layers/TimeControls';
import { WindParticles } from '../layers/WindParticles';
import { FeatureChart } from '../layers/FeatureChart';
import type { PanelTab } from './controls/LayerSwitcher';
import { useTripPlanner } from '../trips/useTripPlanner';
import { TripPanel } from '../trips/TripPanel';
import type { Trip } from '../trips/types';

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
  /** Fly here when it changes (e.g. a place picked on the globe). */
  target?: { lon: number; lat: number; zoom: number; nonce: number } | null;
  /** Open a side panel when it changes (e.g. "Plan a trip" on the globe). */
  tabRequest?: { tab: PanelTab; sub?: 'plan' | 'past'; nonce: number } | null;
  onOpenTrip?: (trip: Trip) => void;
  /** Edits made in the 3D view, applied back to the planner. */
  tripUpdate?: Trip | null;
  /** Back to the globe. */
  onHome?: () => void;
}

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const isMobile = () => window.matchMedia('(max-width: 640px)').matches;

// Flat map: whole planet fills the width.
const initialZoom = () => worldFitZoom(window.innerWidth);

let demInfo: Promise<DemInfo> | null = null; // protocol registered once per page

export default function MarsMap({ apiRef, onFirstRender, onUserInteract, target, tabRequest, onOpenTrip, tripUpdate, onHome }: Props) {
  ensureProtocol();
  const mapRef = useRef<MapRef>(null);
  const [regions, setRegions] = useState<Region[] | null>(null);
  const [places, setPlaces] = useState<PlaceFeature[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [settings, setSettings] = useState<LayerSettings>({
    imagery: 'ctx', hillshade: true, labels: true, tint: CTX_TINT_OPACITY,
  });
  const interacted = useRef(false);
  const mobile = useMemo(isMobile, []);
  const [dem, setDem] = useState<DemInfo | null>(null);
  const [view, setView] = useState<[number, number, number, number] | null>(null);
  const [tab, setTab] = useState<PanelTab>(tabRequest?.tab ?? null);
  useEffect(() => {
    if (tabRequest) setTab(tabRequest.tab);
  }, [tabRequest]);

  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}data/regions.generated.json`)
      .then((r) => (r.ok ? r.json() : []))
      .then(setRegions)
      .catch(() => setRegions([]));
    demInfo = ensureDem(tileUrl(DEM_FILE));
    demInfo.then(setDem).catch((e) => {
      console.warn('[mars] DEM unavailable, flat map only', e);
      setDem({ minzoom: 0, maxzoom: 0 });
    });
  }, []);

  const style = useMemo(() => (regions && dem ? buildStyle(regions, dem) : null), [regions, dem]);
  const getMap = useCallback((): MLMap | undefined => mapRef.current?.getMap(), []);
  const sys = useLayerSystem(getMap, loaded);
  const inView = (b?: [number, number, number, number]) => !b || !view || bboxIntersects(b, view);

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

  useEffect(() => {
    const map = getMap();
    if (!map || !loaded) return;
    const upd = () => {
      const b = map.getBounds();
      setView([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]);
    };
    upd();
    map.on('moveend', upd);
    return () => void map.off('moveend', upd);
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

  const planner = useTripPlanner(getMap, loaded, flyTo);
  const { replace } = planner;
  useEffect(() => { if (tripUpdate) replace(tripUpdate); }, [tripUpdate, replace]);
  useEffect(() => {
    if (loaded && target) flyTo({ center: [target.lon, target.lat], zoom: target.zoom });
  }, [loaded, target, flyTo]);

  const flyToRegion = useCallback((id?: string) => {
    const map = getMap();
    const r = regions?.find((x) => x.id === (id ?? HERO_REGION_ID)) ?? regions?.[0];
    if (!map || !r) return;
    const cam = map.cameraForBounds(r.bbox, { padding: mobile ? 20 : 80 });
    flyTo({ center: cam?.center ?? r.center, zoom: Math.min((cam?.zoom ?? 8) + 0.3, 12), bearing: 0 });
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

  // Hillshade (2D relief shading) softens at close zoom so it does not muddy 5 m CTX / 25 cm HiRISE imagery.
  useEffect(() => {
    const map = getMap();
    if (!map || !loaded) return;
    map.setPaintProperty('hillshade', 'hillshade-exaggeration', ['interpolate', ['linear'], ['zoom'], 11, 0.45, 16, 0.15]);
  }, [loaded, getMap]);

  if (!style) return null;

  return (
    <div className="theme-indira absolute inset-0">
      <Map
        ref={mapRef}
        mapLib={maplibregl}
        mapStyle={style}
        styleDiffing={false}
        initialViewState={{ longitude: 0, latitude: 0, zoom: initialZoom(), pitch: 0, bearing: 0 }}
        minZoom={0}
        maxZoom={MAX_ZOOM}
        maxPitch={0}
        pitchWithRotate={false}
        touchPitch={false}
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
            <div className="pointer-events-auto flex gap-2">
              {onHome && <button onClick={onHome} className="rounded-md bg-stone-900/85 px-3 py-2 text-sm text-stone-100 shadow-lg backdrop-blur hover:bg-stone-800" aria-label="Back to the globe">← Globe</button>}
              <ThemeToggle />
              <div className="min-w-0 flex-1"><SearchBox places={places} onSelect={flyToPlace} /></div>
            </div>
            {regions && regions.length > 0 && <RegionChips regions={regions} onSelect={flyToRegion} />}
            <div className="pointer-events-auto flex max-h-[40vh] flex-col gap-2 overflow-y-auto">
              {sys.activeLayers.filter((l) => l.kind !== 'vector-points' && inView(l.source.bounds)).map((l) => (
                <section key={l.id} className="relative rounded-lg bg-stone-900/90 p-3 shadow-xl backdrop-blur" aria-label={`${l.title} legend`}>
                  <button className="absolute right-2 top-1 text-stone-400 hover:text-stone-100" aria-label={`Hide ${l.title}`} onClick={() => sys.toggle(l.id)}>×</button>
                  <Legend l={l} frameLabel={sys.frameLabels[l.id]} />
                  <p className="mt-1 text-[11px] leading-snug text-stone-300">{l.info}</p>
                </section>
              ))}
            </div>
          </div>
          <LayerSwitcher
            settings={settings} onChange={setSettings}
            trips={onOpenTrip && <TripPanel key={tabRequest?.nonce ?? 0} p={planner} onOpen3d={onOpenTrip} initial={tabRequest?.sub} />}
            sys={sys} tab={tab} setTab={setTab} onFly={(lon, lat) => flyTo({ center: [lon, lat], zoom: Math.max(getMap()?.getZoom() ?? 6, 9) })}
          />
          <MapControls getMap={getMap} mobile={mobile} reducedMotion={reducedMotion} />
          <TimeControls sys={sys} />
          {sys.active.has('wind') && (
            <WindParticles getMap={getMap} wind={sys.wind} maxSpeed={sys.layers.find((l) => l.id === 'wind')?.legend.max ?? 40}
              colormap="viridis" opacity={sys.opacity.wind ?? 0.9} />
          )}
          {sys.selectedFeature && (
            <FeatureChart key={String(sys.selectedFeature.props.id)} layer={sys.selectedFeature.layer} props={sys.selectedFeature.props}
              onClose={() => sys.setSelectedFeature(null)} />
          )}
          <InfoBar getMap={getMap} mobile={mobile} readout={sys.readout} />
        </>
      )}
    </div>
  );
}
