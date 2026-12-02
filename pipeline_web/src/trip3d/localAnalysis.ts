// Browser copy of pipeline/analysis/rules.py (assess) + narrate.py (template). Used when the analysis server is
// not running or fails, so a trip always gets a score and verdict. Keep in sync with rules.py: same thresholds,
// same bands, same text. The server stays the source of truth when it answers.
import type { Analysis, Band, Evidence, Factor, Verdict, tripFacts } from './analysis';

type Facts = ReturnType<typeof tripFacts>;

const GCR_MSV_PER_SOL = 0.64;
const CAREER_LIMIT_MSV = 600;
const REFERENCES = {
  gcr: 'Curiosity RAD surface dose, 0.64 mSv per day (Hassler et al. 2014, Science 343). Unverified.',
  dust: 'Dust storm season Ls 180–360° (Kass et al. 2016, GRL 43; Zurek & Martin 1993, JGR 98). Unverified.',
  career: 'NASA astronaut career limit, 600 mSv effective dose (NASA-STD-3001 Vol. 1 Rev. B, 2022). Unverified.',
};
const T = {
  steep_share_medium: 0.05, steep_share_high: 0.25,
  dose_share_medium: 0.01, dose_share_high: 0.05,
  crew_sols_medium: 3, crew_sols_high: 10,
  robot_sols_medium: 365,
  cell_m_high_conf: 5, cell_m_medium_conf: 60,
};
const PENALTY: Record<Band, number> = { Low: 0, Medium: 15, High: 35 };

const r1 = (x: number, d = 1) => Math.round(x * 10 ** d) / 10 ** d;
const g = (x: number) => String(x); // Python's :g for the small numbers used here
const pct = (x: number) => `${Math.round(x * 100)}%`;
const band = (v: number, m: number, h: number): Band => (v > h ? 'High' : v > m ? 'Medium' : 'Low');
const ev = (label: string, value: number, unit: string, source: string): Evidence => ({ label, value, unit, source });

export function dataConfidence(cellM: number): Band {
  if (cellM <= T.cell_m_high_conf) return 'High';
  return cellM <= T.cell_m_medium_conf ? 'Medium' : 'Low';
}

function terrain(f: Facts): Factor {
  const { route: r, mode: m } = f;
  const blocked = r.legs.filter((l) => l.blocked).length;
  const e = [
    ev('Steepest slope on the route', r1(r.max_slope_deg), '°', 'elevation model'),
    ev(`Share of the route over ${g(m.max_walk_slope_deg)}°`, r1(r.over_soft_share * 100), '%', 'elevation model'),
    ev('Legs with no way through', blocked, 'legs', 'route search on the elevation model'),
  ];
  const t = 'Steep ground';
  if (blocked) return { id: 'terrain', title: t, likelihood: 'High', rule: `${blocked} leg(s) have no path under the ${g(m.no_go_slope_deg)}° no-go slope.`, evidence: e };
  if (r.max_slope_deg > m.no_go_slope_deg) return { id: 'terrain', title: t, likelihood: 'High', rule: `The path crosses slopes over the ${g(m.no_go_slope_deg)}° no-go limit.`, evidence: e };
  return {
    id: 'terrain', title: t, likelihood: band(r.over_soft_share, T.steep_share_medium, T.steep_share_high), evidence: e,
    rule: `Share of the route over ${g(m.max_walk_slope_deg)}° (High above ${pct(T.steep_share_high)}, Medium above ${pct(T.steep_share_medium)}).`,
  };
}

function duration(f: Facts): Factor {
  const { route: r, mode: m } = f;
  const longest = r.legs.length ? Math.max(...r.legs.map((l) => l.hours)) : r.moving_hours;
  const e = [
    ev('Time on the move', r1(r.moving_hours), 'h', 'pace model on the elevation model'),
    ev('Sols on the move', r1(r.sols), 'sols', `${g(m.hours_per_sol)} h of travel per sol`),
    ev('Longest single leg', r1(longest), 'h', 'pace model'),
  ];
  if (m.id === 'foot') {
    e.push(ev('EVA limit', m.eva_max_hours, 'h', 'planning assumption'));
    const eva = g(m.eva_max_hours);
    const mk = (likelihood: Band, rule: string): Factor => ({ id: 'duration', title: 'Time outside', likelihood, rule, evidence: e });
    if (longest > m.eva_max_hours) return mk('High', `One leg takes longer than a ${eva} h EVA, so it cannot be walked in one excursion.`);
    if (r.moving_hours > m.eva_max_hours) return mk('Medium', `The trip needs more than one ${eva} h EVA.`);
    return mk('Low', `The trip fits in one ${eva} h EVA.`);
  }
  if (m.id === 'rover') {
    return {
      id: 'duration', title: 'Time away from base', likelihood: band(r.sols, T.crew_sols_medium, T.crew_sols_high), evidence: e,
      rule: `Crewed sols away from base (High above ${T.crew_sols_high}, Medium above ${T.crew_sols_medium}).`,
    };
  }
  return { id: 'duration', title: 'Mission length', likelihood: r.sols > T.robot_sols_medium ? 'Medium' : 'Low', rule: `Robotic driving sols (Medium above ${T.robot_sols_medium}).`, evidence: e };
}

function radiation(f: Facts): [Factor, number, number] {
  const dose = Math.max(f.route.sols, 0) * GCR_MSV_PER_SOL;
  const share = dose / CAREER_LIMIT_MSV;
  const e = [
    ev('Cosmic ray dose while moving', r1(f.route.moving_dose_usv / 1000, 2), 'mSv', 'RAD baseline × sky exposure along the route'),
    ev('Dose over the sols of the trip', r1(dose, 2), 'mSv', REFERENCES.gcr),
    ev('Share of the career limit', r1(share * 100, 2), '%', REFERENCES.career),
  ];
  const base = { id: 'radiation', title: 'Radiation (crew)', evidence: e };
  if (f.mode.id === 'robot') return [{ ...base, likelihood: 'Low', rule: 'No crew on a robotic trip.' }, dose, share];
  const rule = `Surface dose as a share of the career limit (High above ${pct(T.dose_share_high)}, Medium above ${pct(T.dose_share_medium)}); solar storms not included.`;
  return [{ ...base, likelihood: band(share, T.dose_share_medium, T.dose_share_high), rule }, dose, share];
}

function dataFactor(f: Facts): Factor {
  const cell = f.data.finest_elevation_cell_m;
  const conf = dataConfidence(cell);
  const likelihood: Band = conf === 'High' ? 'Low' : conf === 'Medium' ? 'Medium' : 'High';
  return {
    id: 'data', title: 'Unseen hazards', likelihood,
    rule: `Rocks and slopes smaller than about ${Math.round(cell)} m are not in the data (confidence ${conf}).`,
    evidence: [ev('Finest elevation grid spacing', r1(cell), 'm', f.data.elevation_sources.slice(0, 2).join(', ') || 'elevation model')],
  };
}

function daylightFactor(f: Facts): Factor | null {
  const s = f.schedule;
  if (!s) return null;
  const evidence = [
    ev('Nights out before the last stop', s.nights_out, 'nights', 'daylight-only schedule (Mars24 sun position)'),
    ev('Start to last stop', r1(s.elapsed_sols), 'sols', 'daylight-only schedule'),
    ev('Daylight on the start sol', r1(s.daylight_hours), 'h', 'Mars24 sun position'),
    ev('Waiting for daylight', r1(s.wait_hours), 'h', 'daylight-only schedule'),
  ];
  const mk = (likelihood: Band, rule: string): Factor => ({ id: 'daylight', title: 'Darkness and nights out', likelihood, rule, evidence });
  if (f.mode.id === 'robot') return mk('Low', 'Robots park and sleep at night; travel is daytime only.');
  if (s.nights_out === 0) return mk('Low', 'The trip reaches its last stop before dark.');
  if (f.mode.id === 'foot') return mk('High', `Crew on foot would spend ${s.nights_out} night(s) out: a suit is not a shelter for the night.`);
  return mk('Medium', `${s.nights_out} night(s) in the rover: heating and power must last the night.`);
}

function seasonFactor(f: Facts): Factor | null {
  const s = f.schedule;
  if (!s) return null;
  const evidence = [ev('Season at the start (solar longitude Ls)', Math.round(s.start_ls), '°', REFERENCES.dust)];
  return s.dust_season
    ? { id: 'season', title: 'Dust storm season', likelihood: 'Medium', rule: 'The trip starts in dust storm season (Ls 180–360°): storms can cut sunlight and visibility for weeks.', evidence }
    : { id: 'season', title: 'Dust storm season', likelihood: 'Low', rule: 'The trip starts outside dust storm season (Ls 180–360°).', evidence };
}

export function localAnalysis(f: Facts, note: string): Analysis {
  const t = terrain(f);
  const [rad] = radiation(f);
  const factors = [t, duration(f), rad, dataFactor(f), daylightFactor(f), seasonFactor(f)].filter((x): x is Factor => x !== null);
  let score = Math.max(0, 100 - factors.reduce((s, x) => s + PENALTY[x.likelihood], 0));
  if (f.route.legs.some((l) => l.blocked)) score = Math.min(score, 20);
  const verdict: Verdict = t.likelihood === 'High' ? 'NO-GO' : factors.some((x) => x.likelihood === 'High') || score < 70 ? 'CAUTION' : 'GO';
  // Stable sort by penalty, like Python's sorted().
  const top = [...factors].sort((a, b) => PENALTY[b.likelihood] - PENALTY[a.likelihood]).slice(0, 3);
  const confidence = dataConfidence(f.data.finest_elevation_cell_m);
  const worst = top.filter((x) => x.likelihood !== 'Low').map((x) => `${x.title.toLowerCase()} (${x.likelihood.toLowerCase()})`).join(', ') || 'no factor above Low';
  return {
    assessment: { score, verdict, confidence, factors, top_factor_ids: top.map((x) => x.id), thresholds: T, references: REFERENCES },
    narrative: {
      headline: `${verdict}: score ${score} out of 100, data confidence ${confidence}.`,
      summary: `The rules rate this trip ${verdict}. Main concerns: ${worst}. It covers ${f.route.surface_km.toFixed(1)} km over the ground in about ${f.route.moving_hours.toFixed(1)} h of travel (${f.mode.label}).`,
      factors: factors.map((x) => ({ factor_id: x.id, explanation: `${x.likelihood}: ${x.rule}` })),
      requirements: [],
      unknowns: ['Hazards smaller than the elevation grid.', 'Solar particle events (not modelled).', 'Dust storms and equipment failures.'],
      next_steps: [],
    },
    source: 'template',
    note,
    attempts: 0,
    rejected: [],
    generated: new Date().toISOString(),
  };
}
