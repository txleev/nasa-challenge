// Tunables and data locations for the Mars map.
export const TILES_BASE_URL = (import.meta.env.VITE_TILES_BASE_URL ?? 'http://localhost:8787').replace(/\/$/, '');

export const tileUrl = (file: string) => (/^https?:\/\//.test(file) ? file : `${TILES_BASE_URL}/${file}`);

export const DEM_FILE = 'dem.pmtiles';
export const VIKING_FILE = 'viking.pmtiles';

/** Opacity of the Viking colour layer drawn over greyscale CTX (0 = pure grey CTX). */
export const CTX_TINT_OPACITY = 0.35;
/** CTX (and its Viking tint) appear from this zoom inside regions (ctx.py writes overviews down to z7). */
export const CTX_MIN_ZOOM = 7;
/** Map zoom 18 ≈ 0.15 m per CSS px (256 px raster tiles load at zoom + 1): HiRISE 25 cm z18 tiles are shown
 *  1:1 at zoom 17 and 1:1 on 2x screens at 18. Deeper would only magnify pixels. */
export const MAX_ZOOM = 18;
/** Outside the developed regions only 1.3 km Viking + 2 km DEM exist; deeper zoom would just be blur. */
export const OUTSIDE_MAX_ZOOM = 7;
/** A region counts as "in view" if its bbox, grown by this many degrees, touches the viewport. */
export const REGION_MARGIN_DEG = 0.5;
export const MAX_PITCH = 78;
export const PITCH_3D = 60;
/** Region the hero "Explore Mars" button flies to. */
export const HERO_REGION_ID = 'jezero';

export const COLORS = {
  space: '#0b0706',
  dust: '#c1440e',
  dustLight: '#e08a5a',
  /** Fill for polar caps beyond ±85.05° and for missing tiles — Mars dust, not white/black. */
  poleFill: '#9c5a3c',
};

export const ATTRIBUTION = {
  imagery:
    'Imagery: Viking MDIM 2.1 colorized mosaic: NASA / JPL / USGS. CTX Global Mosaic: NASA/JPL/MSSS/The Murray Lab (Dickson et al., 2024). HiRISE: NASA/JPL/University of Arizona.',
  elevation:
    'Elevation: MOLA (NASA/GSFC) and HRSC (ESA/DLR/FU Berlin), blended by USGS Astrogeology (Fergason, Hare & Laura, 2018). HRSC under CC BY-SA 3.0 IGO.',
  regionalElevation:
    'Regional elevation: HRSC DTMs (ESA/DLR/FU Berlin); HMC-30 mosaics by DLR (Gwinner et al., 2016), level-4 DTMs via NASA PDS.',
  names: 'Names: IAU / USGS Gazetteer of Planetary Nomenclature.',
};

export interface Region {
  id: string;
  name: string;
  bbox: [number, number, number, number];
  center: [number, number];
  imageryUrl: string | null;
  imageryMinZoom: number;
  imageryMaxZoom: number;
  demUrl?: string | null;
  /** HiRISE 25 cm detail for a small focus area (z13-18), if built. */
  hiriseUrl?: string | null;
  hiriseBbox?: [number, number, number, number];
  hiriseMinZoom?: number;
  hiriseMaxZoom?: number;
}
