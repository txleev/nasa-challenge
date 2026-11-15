import { fetchJson } from './sitepack'

export type Risk = 'GO' | 'CAUTION' | 'NO-GO'

export interface MarsArrival {
  cmeIds: string[]
  arrival: string | null
  glancing: boolean
  minor: boolean
  speedKms: number | null
  link?: string
}

export interface SpaceWeather {
  risk: Risk
  reasons: string[]
  window: [string, string]
  fetched: string
  live: boolean
  arrivals: MarsArrival[]
  xFlares: string[]
  seps: string[]
}

interface Sim {
  simulationID?: string
  link?: string
  impactList?: { location?: string; arrivalTime?: string; isGlancingBlow?: boolean; isMinorImpact?: boolean }[]
  cmeInputs?: { CMEID?: string; speed?: number }[]
}
interface Flare { flrID?: string; classType?: string }
interface Sep { sepID?: string }

const BASE = 'https://ccmc.gsfc.nasa.gov/DONKI-API/get'
const LOOKBACK_DAYS = 30 // backend/pipeline/config.yaml donki.lookback_days

/** Predicted CME arrivals at Mars from WSA-ENLIL runs (deduplicated by CME) — as pipeline/sources/donki.py. */
function marsArrivals(sims: Sim[]): MarsArrival[] {
  const seen = new Map<string, MarsArrival>()
  for (const sim of sims) {
    for (const hit of sim.impactList ?? []) {
      if (hit.location !== 'Mars') continue
      const cmeIds = (sim.cmeInputs ?? []).map((c) => c.CMEID).filter((x): x is string => !!x)
      const speeds = (sim.cmeInputs ?? []).map((c) => c.speed).filter((x): x is number => !!x)
      seen.set(cmeIds.join(',') || sim.simulationID || String(seen.size), {
        cmeIds,
        arrival: hit.arrivalTime ?? null,
        glancing: !!hit.isGlancingBlow,
        minor: !!hit.isMinorImpact,
        speedKms: speeds.length ? Math.max(...speeds) : null,
        link: sim.link,
      })
    }
  }
  return [...seen.values()].sort((a, b) => (a.arrival ?? '').localeCompare(b.arrival ?? ''))
}

/** Same rule as DONKI.risk_level in pipeline/sources/donki.py. */
function riskLevel(arrivals: MarsArrival[], flares: Flare[], seps: Sep[], now: Date): { risk: Risk; reasons: string[] } {
  for (const a of arrivals) {
    const t = a.arrival ? Date.parse(a.arrival.replace('Z', ':00Z')) : NaN
    if (Number.isFinite(t) && Math.abs(t - now.getTime()) <= 2 * 86400e3 && !a.minor) {
      return { risk: 'NO-GO', reasons: [`CME predicted to reach Mars ${a.arrival}`] }
    }
  }
  const reasons: string[] = []
  const hits = arrivals.filter((a) => a.arrival)
  if (hits.length) reasons.push(`${hits.length} predicted CME arrival${hits.length > 1 ? 's' : ''} at Mars in window`)
  if (seps.length) reasons.push(`${seps.length} SEP event${seps.length > 1 ? 's' : ''} in window`)
  if (reasons.length) return { risk: 'CAUTION', reasons }
  const x = flares.filter((f) => (f.classType ?? '').startsWith('X'))
  if (x.length) return { risk: 'CAUTION', reasons: [`${x.length} X-class flare${x.length > 1 ? 's' : ''} in window`] }
  return { risk: 'GO', reasons: ['No Mars CME arrivals, SEP events or X-class flares in the last 30 days'] }
}

function summarize(sims: Sim[], flr: Flare[], sep: Sep[], window: [string, string], fetched: string, live: boolean): SpaceWeather {
  const arrivals = marsArrivals(sims)
  const { risk, reasons } = riskLevel(arrivals, flr, sep, new Date())
  return {
    risk,
    reasons,
    window,
    fetched,
    live,
    arrivals,
    xFlares: flr.filter((f) => (f.classType ?? '').startsWith('X')).map((f) => f.flrID ?? ''),
    seps: sep.map((s) => s.sepID ?? ''),
  }
}

async function getEvents<T>(event: string, start: string, end: string): Promise<T[]> {
  const res = await fetch(`${BASE}/${event}?startDate=${start}&endDate=${end}`)
  if (!res.ok) throw new Error(`DONKI ${event}: ${res.status}`)
  const text = await res.text()
  return text.trim() ? (JSON.parse(text) as T[]) : []
}

/** Live DONKI (CCMC allows browser requests); falls back to the site-pack snapshot. */
export async function loadSpaceWeather(): Promise<SpaceWeather> {
  const end = new Date()
  const day = (t: Date) => t.toISOString().slice(0, 10)
  const window: [string, string] = [day(new Date(end.getTime() - LOOKBACK_DAYS * 86400e3)), day(end)]
  try {
    const [sims, flr, sep] = await Promise.all([
      getEvents<Sim>('WSAEnlilSimulations', ...window),
      getEvents<Flare>('FLR', ...window),
      getEvents<Sep>('SEP', ...window),
    ])
    return summarize(sims, flr, sep, window, end.toISOString(), true)
  } catch {
    const snap = await fetchJson<{ window: [string, string]; fetched: string; sims: Sim[]; flr: Flare[]; sep: Sep[] }>('donki_snapshot.json')
    return summarize(snap.sims, snap.flr, snap.sep, snap.window, snap.fetched, false)
  }
}
