// Where on the route each risk is: walks the routed line on the elevation model and returns coloured stretches
// (too steep, hard, coarse data) and pins (blocked legs, steepest spot, most exposed / most sheltered spot for
// cosmic rays, end of one EVA, night stops), each with its numbers, source and what to do. Rule-based, no AI.
import type { ModeSpec, TravelMode } from '../trips/modes';
import type { XY } from './lib/route';
import { GCR_SOURCE, doseRateUsvPerHour } from './lib/radiation';
import { inside, siteElevation, siteSkyView, siteSlope, type Site } from './lib/terrain';
import type { Schedule } from './schedule';
import type { TripRoute } from './tripRoute';

export type RiskLevel = 'High' | 'Medium' | 'Info';
/** Which analysis factor a spot belongs to (to link factor cards to the map). */
export type RiskFactor = 'terrain' | 'radiation' | 'duration' | 'daylight' | 'data';

export interface RiskSpot extends XY {
  id: string;
  /** Distance along the route, km. */
  d?: number;
  factor: RiskFactor;
  level: RiskLevel;
  /** Short pin text. */
  label: string;
  title: string;
  means: string;
  todo: string;
  facts: { label: string; value: string; source: string }[];
  /** Overlay that shows this risk best. */
  overlay?: 'walk' | 'radiation';
}

export interface RiskStretch { kind: 'nogo' | 'hard' | 'coarse'; points: XY[]; km: number }

export interface RouteSample { d: number; h: number; slope: number; dose: number }
export interface RiskMap {
  spots: RiskSpot[];
  stretches: RiskStretch[];
  /** Along the route, every ~20 m: for the profile charts. */
  samples: RouteSample[];
  /** Distance along the route of each stop (km). */
  stopD: number[];
  /** Distance along the route where each risk stretch starts and ends (km). */
  bands: { kind: RiskStretch['kind']; d0: number; d1: number }[];
}

const STEP_KM = 0.02;
const ELEV = 'elevation model (HiRISE / HRSC / MOLA, finest available)';

interface Sample extends XY { d: number; leg: number; slope: number; sky: number; core: boolean }

function sampleLine(site: Site, legs: XY[][]): Sample[] {
  const out: Sample[] = [];
  let d = 0;
  legs.forEach((pts, leg) => {
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      const n = Math.max(1, Math.ceil(len / STEP_KM));
      for (let k = i === 1 ? 0 : 1; k <= n; k++) {
        const t = k / n;
        const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
        out.push({ x, y, d: d + len * t, leg, slope: siteSlope(site, x, y), sky: siteSkyView(site, x, y), core: inside(site.core, x, y) });
      }
      d += len;
    }
  });
  return out;
}

/** Point at a share of a polyline's length. */
function along(pts: XY[], frac: number): XY {
  const lens = pts.slice(1).map((p, i) => Math.hypot(p.x - pts[i].x, p.y - pts[i].y));
  let left = lens.reduce((a, b) => a + b, 0) * Math.min(Math.max(frac, 0), 1);
  for (let i = 0; i < lens.length; i++) {
    if (left <= lens[i]) { const t = lens[i] ? left / lens[i] : 0; return { x: pts[i].x + (pts[i + 1].x - pts[i].x) * t, y: pts[i].y + (pts[i + 1].y - pts[i].y) * t }; }
    left -= lens[i];
  }
  return pts[pts.length - 1];
}

function runs(samples: Sample[], test: (s: Sample) => boolean, kind: RiskStretch['kind']): RiskStretch[] {
  const out: RiskStretch[] = [];
  let cur: Sample[] = [];
  const flush = () => { if (cur.length > 1) out.push({ kind, points: cur.map(({ x, y }) => ({ x, y })), km: cur[cur.length - 1].d - cur[0].d }); cur = []; };
  for (const s of samples) {
    if (test(s)) cur.push(s);
    else flush();
  }
  flush();
  return out;
}

const fmtKm = (km: number) => (km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`);

export function buildRiskMap(site: Site, route: TripRoute, mode: ModeSpec, modeId: TravelMode, sched: Schedule | null, crewed = modeId !== 'robot'): RiskMap {
  const { maxWalkSlopeDeg: soft, noGoSlopeDeg: nogo, evaMaxHours } = mode.suit;
  const samples = sampleLine(site, route.legPoints);
  const spots: RiskSpot[] = [];
  if (samples.length < 2) return { spots, stretches: [], samples: [], stopD: [], bands: [] };

  const stretches = [
    ...runs(samples, (s) => !s.core, 'coarse'),
    ...runs(samples, (s) => s.slope > soft && s.slope <= nogo, 'hard'),
    ...runs(samples, (s) => s.slope > nogo, 'nogo'),
  ];

  // Blocked legs: no passable way, drawn straight.
  route.legs.forEach((l, i) => {
    if (!l.blocked) return;
    const p = along(route.legPoints[i], 0.5);
    spots.push({
      id: `blocked-${i}`, factor: 'terrain', level: 'High', label: '⛔', ...p, overlay: 'walk',
      title: `No way through: ${l.from} → ${l.to}`,
      means: `The router found no path between these stops that stays under ${nogo}° for this way of travelling. The straight line is shown only to connect them.`,
      todo: 'Skip this stop (see the safer plan), move it to gentler ground, or change the way of travelling.',
      facts: [{ label: 'Steepest slope on the straight line', value: `${l.maxSlope.toFixed(0)}°`, source: ELEV }],
    });
  });

  // Steepest spot on each no-go or hard stretch (the worst few).
  const steep = stretches.filter((r) => r.kind !== 'coarse').map((r) => {
    let best = { x: r.points[0].x, y: r.points[0].y, slope: -1 };
    for (const p of r.points) { const s = siteSlope(site, p.x, p.y); if (s > best.slope) best = { ...p, slope: s }; }
    return { r, best };
  }).sort((a, b) => b.best.slope - a.best.slope).slice(0, 4);
  for (const [i, { r, best }] of steep.entries()) {
    const high = r.kind === 'nogo';
    spots.push({
      id: `steep-${i}`, factor: 'terrain', level: high ? 'High' : 'Medium', label: `${best.slope.toFixed(0)}°`, x: best.x, y: best.y, overlay: 'walk',
      title: high ? 'Too steep to cross' : 'Hard, steep going',
      means: high
        ? `The route crosses ground steeper than the ${nogo}° no-go limit here: a fall or a stuck vehicle is likely.`
        : `Steeper than the ${soft}° comfortable limit: slower, tiring and more risk of slipping or sliding.`,
      todo: high ? 'Reroute around this stretch or move the stop; check it on HiRISE imagery before approval.' : 'Allow extra time here and keep the crew roped or the rover slow.',
      facts: [
        { label: 'Steepest slope here', value: `${best.slope.toFixed(1)}°`, source: ELEV },
        { label: 'Length of this stretch', value: fmtKm(r.km), source: ELEV },
      ],
    });
  }

  // Cosmic rays: most exposed and most sheltered spot along the way.
  if (crewed) {
    const top = samples.reduce((a, s) => (s.sky > a.sky ? s : a));
    const low = samples.reduce((a, s) => (s.sky < a.sky ? s : a));
    const rate = doseRateUsvPerHour(top.sky);
    spots.push({
      id: 'rad-max', factor: 'radiation', level: 'Info', label: '☢', x: top.x, y: top.y, overlay: 'radiation',
      title: 'Most exposed to cosmic rays',
      means: 'Open sky on all sides: nothing blocks the cosmic rays that reach the surface. Lingering here adds the most dose.',
      todo: 'Keep stops here short; do not plan a long stay or a camp on this spot.',
      facts: [
        { label: 'Open sky seen from here', value: `${Math.round(top.sky * 100)}%`, source: `sky-view factor from the ${ELEV}` },
        { label: 'Dose rate (galactic cosmic rays)', value: `${rate.toFixed(1)} µSv/h`, source: GCR_SOURCE },
      ],
    });
    if (top.sky - low.sky > 0.03) {
      spots.push({
        id: 'rad-min', factor: 'radiation', level: 'Info', label: '⛨', x: low.x, y: low.y, overlay: 'radiation',
        title: 'Best natural shelter on the route',
        means: 'Terrain hides the most sky here (crater wall, cliff or valley), so the dose rate is lowest on the route.',
        todo: 'Good place for long stops, a camp, or to wait out a solar storm warning (DONKI) if no shelter is carried.',
        facts: [
          { label: 'Open sky seen from here', value: `${Math.round(low.sky * 100)}%`, source: `sky-view factor from the ${ELEV}` },
          { label: 'Dose rate (galactic cosmic rays)', value: `${doseRateUsvPerHour(low.sky).toFixed(1)} µSv/h`, source: GCR_SOURCE },
        ],
      });
    }
  }

  // Where one EVA runs out (on foot): moving time measured along the route.
  if (modeId === 'foot' && route.hours > evaMaxHours) {
    let t = 0;
    for (let i = 0; i < route.legs.length; i++) {
      const h = route.legs[i].hours;
      if (t + h >= evaMaxHours) {
        const p = along(route.legPoints[i], (evaMaxHours - t) / Math.max(h, 1e-9));
        spots.push({
          id: 'eva', factor: 'duration', level: route.legs[i].hours > evaMaxHours ? 'High' : 'Medium', label: '⏱', ...p,
          title: `One EVA ends here (${evaMaxHours} h)`,
          means: `After ${evaMaxHours} h of walking the suit's planned EVA time is used up, about here on the route.`,
          todo: 'End the excursion at a stop before this point, or bring a rover or shelter to this spot.',
          facts: [
            { label: 'EVA limit', value: `${evaMaxHours} h`, source: 'planning assumption' },
            { label: 'Total walking time', value: `${route.hours.toFixed(1)} h`, source: 'pace model on the elevation model' },
          ],
        });
        break;
      }
      t += h;
    }
  }

  // Night stops from the daylight-only schedule.
  // Robots park every night as routine: no pins for that.
  if (modeId !== 'robot') sched?.nightAt.slice(0, 6).forEach((n, i) => {
    const pts = route.legPoints[n.leg];
    if (!pts) return;
    const p = along(pts, n.frac);
    spots.push({
      id: `night-${i}`, factor: 'daylight', level: modeId === 'foot' ? 'High' : 'Medium', label: `☾${i + 1}`, ...p,
      title: `Night ${i + 1} falls here`,
      means: modeId === 'foot'
        ? 'The sun sets before the crew gets further: a suit is not a shelter for the night.'
        : 'Night stop in the rover: the night is far below freezing and heating runs on stored power.',
      todo: 'Start earlier (see Suggestions), end the day at a stop before this point, or plan a shelter here.',
      facts: [
        { label: 'Night', value: `${i + 1} of ${sched.nightsOut}`, source: 'daylight-only schedule (Mars24 sun position)' },
        { label: 'Travel only with the sun above', value: '5°', source: 'planning assumption' },
      ],
    });
  });

  // Data quality: where the route leaves the high-detail area.
  const firstCoarse = samples.find((s) => !s.core);
  if (firstCoarse) {
    const km = stretches.filter((r) => r.kind === 'coarse').reduce((a, r) => a + r.km, 0);
    spots.push({
      id: 'coarse', factor: 'data', level: 'Medium', label: '?', x: firstCoarse.x, y: firstCoarse.y,
      title: 'Less detailed data from here',
      means: 'The route leaves the area with the finest elevation data. Rocks and short steep steps can be missing from the map.',
      todo: 'Ask for HiRISE coverage of this stretch, or plan a robotic scouting drive first.',
      facts: [{ label: 'Route outside the detailed area', value: fmtKm(km), source: ELEV }],
    });
  }

  const near = (p: XY) => samples.reduce((a, s) => (Math.hypot(s.x - p.x, s.y - p.y) < Math.hypot(a.x - p.x, a.y - p.y) ? s : a)).d;
  for (const s of spots) s.d = near(s);
  const stopD = [0];
  for (let i = 0; i < route.legs.length; i++) stopD.push(samples.filter((s) => s.leg === i).at(-1)?.d ?? stopD[i]);
  const bands: RiskMap['bands'] = [];
  for (const kind of ['coarse', 'hard', 'nogo'] as const) {
    let start: number | null = null;
    samples.forEach((s, i) => {
      const on = kind === 'coarse' ? !s.core : kind === 'hard' ? s.slope > soft && s.slope <= nogo : s.slope > nogo;
      if (on && start === null) start = s.d;
      if ((!on || i === samples.length - 1) && start !== null) { bands.push({ kind, d0: start, d1: s.d }); start = null; }
    });
  }
  return {
    spots, stretches, stopD, bands,
    samples: samples.map((s) => ({ d: s.d, h: siteElevation(site, s.x, s.y), slope: s.slope, dose: doseRateUsvPerHour(s.sky) })),
  };
}
