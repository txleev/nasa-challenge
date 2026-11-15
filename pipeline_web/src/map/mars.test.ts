import { describe, expect, it } from 'vitest';
import {
  MARS_EXAGGERATION, MARS_RADIUS_KM, earthFrameToMarsMeters, labelMinZoom, marsDistanceKm,
  marsDistanceKmTurf, marsMetersPerPixel, niceScale, worldFitZoom, bboxIntersects, mercatorTilePixel, normalizeLon, terrainToMarsElevation, zoomForDiameter,
} from './mars';

const KM_PER_DEG = (Math.PI / 180) * MARS_RADIUS_KM; // ≈ 59.27 km

describe('mars constants', () => {
  it('exaggeration is Earth/Mars radius ≈ 1.878', () => {
    expect(MARS_EXAGGERATION).toBeCloseTo(1.878, 3);
  });
});

describe('normalizeLon', () => {
  it('maps USGS 0..360°E to -180..180', () => {
    expect(normalizeLon(226.1975)).toBeCloseTo(-133.8025, 6); // Olympus Mons
    expect(normalizeLon(77.69)).toBeCloseTo(77.69, 6);
    expect(normalizeLon(360)).toBeCloseTo(0, 6);
    expect(normalizeLon(-190)).toBeCloseTo(170, 6);
    expect(normalizeLon(180)).toBe(180);
  });
});

describe('distances', () => {
  it('1° of latitude ≈ 59.27 km on Mars', () => {
    expect(marsDistanceKm([0, 0], [0, 1])).toBeCloseTo(KM_PER_DEG, 2);
  });
  it('Gale Crater rim to rim across its centre ≈ 154 km', () => {
    const half = 154.084 / 2 / KM_PER_DEG;
    const d = marsDistanceKm([137.811, -5.3672 - half], [137.811, -5.3672 + half]);
    expect(d).toBeCloseTo(154.08, 1);
  });
  it('turf path agrees with haversine', () => {
    const a: [number, number] = [-133.8, 18.65];
    const b: [number, number] = [77.69, 18.41];
    expect(marsDistanceKmTurf(a, b)).toBeCloseTo(marsDistanceKm(a, b), 3);
  });
  it('Earth-frame metres convert to Mars metres', () => {
    expect(earthFrameToMarsMeters(1878.3)).toBeCloseTo(1000, 0);
  });
});

describe('terrain elevation', () => {
  it('removes the exaggeration from queryTerrainElevation', () => {
    expect(terrainToMarsElevation(21_229 * MARS_EXAGGERATION, MARS_EXAGGERATION)).toBeCloseTo(21_229, 6);
    expect(terrainToMarsElevation(-8_200 * 2, 2)).toBeCloseTo(-8_200, 6);
    expect(terrainToMarsElevation(null, MARS_EXAGGERATION)).toBeNull();
  });
});

describe('scale', () => {
  it('metres per pixel at z0 equator = Mars circumference / 512', () => {
    expect(marsMetersPerPixel(0, 0)).toBeCloseTo((2 * Math.PI * 3_396_190) / 512, 3);
  });
  it('nice scale steps', () => {
    expect(niceScale(870)).toEqual({ meters: 500, label: '500 m' });
    expect(niceScale(2300)).toEqual({ meters: 2000, label: '2 km' });
    expect(niceScale(99_000)).toEqual({ meters: 50_000, label: '50 km' });
  });
});

describe('zoom from diameter', () => {
  it('bigger features get lower zooms', () => {
    expect(labelMinZoom(3761)).toBeLessThan(labelMinZoom(154));
    expect(labelMinZoom(154)).toBeLessThan(labelMinZoom(10));
    expect(zoomForDiameter(154)).toBeGreaterThan(4);
    expect(zoomForDiameter(154)).toBeLessThan(7);
  });
});

describe('flat map + zoom limits', () => {
  it('fits the whole planet to the viewport width', () => {
    expect(worldFitZoom(512)).toBe(0);
    expect(worldFitZoom(2048)).toBeCloseTo(2);
    expect(worldFitZoom(100)).toBe(0);
  });
  it('MAX_ZOOM 18 reaches HiRISE 25 cm on 2x screens at Jezero', () => {
    expect(marsMetersPerPixel(18.4, 18) * 2).toBeLessThan(0.35); // device px ≈ native HiRISE
    expect(marsMetersPerPixel(18.4, 13)).toBeLessThan(6); // CTX 5 m fully used by z13
  });
  it('detects regions in view (with margin)', () => {
    const jezero: [number, number, number, number] = [76.5, 17.5, 78.5, 19.5];
    expect(bboxIntersects(jezero, [77, 18, 77.1, 18.1])).toBe(true);
    expect(bboxIntersects(jezero, [79, 18, 80, 19])).toBe(false);
    expect(bboxIntersects(jezero, [78.8, 18, 80, 19], 0.5)).toBe(true);
  });
});

describe('mercatorTilePixel', () => {
  it('finds the right z11 tile for the Jezero landing site', () => {
    const t = mercatorTilePixel(77.4509, 18.4447, 11);
    expect(t.x).toBe(1464);
    expect(t.y).toBe(917); // focus box spans z11 rows 916-917 (demtiles log)
    expect(t.px).toBeGreaterThanOrEqual(0);
    expect(t.px).toBeLessThan(512);
  });
  it('maps 0,0 to the centre of the world', () => {
    expect(mercatorTilePixel(0, 0, 1)).toEqual({ x: 1, y: 1, px: 0, py: 0 });
  });
});
