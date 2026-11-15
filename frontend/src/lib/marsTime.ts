import { DEG } from './math'

/**
 * Mars time and sun position — NASA GISS Mars24 algorithm (Allison & McEwen 2000,
 * Planet. Space Sci. 48, 215; https://www.giss.nasa.gov/tools/mars24/help/algorithm.html).
 */
const TT_MINUS_UTC_S = 69.184 // 32.184 s + 37 leap seconds

const msdFromDt = (dt: number) => (dt - 4.5) / 1.0274912517 + 44796.0 - 0.0009626
const dtFromMsd = (msd: number) => (msd - 44796.0 + 0.0009626) * 1.0274912517 + 4.5

/** Mars Sol Date for an Earth time. */
export function msdFromDate(d: Date): number {
  const jdTT = 2440587.5 + d.getTime() / 86400000 + TT_MINUS_UTC_S / 86400
  return msdFromDt(jdTT - 2451545.0)
}

export function dateFromMsd(msd: number): Date {
  const jdTT = dtFromMsd(msd) + 2451545.0
  return new Date((jdTT - TT_MINUS_UTC_S / 86400 - 2440587.5) * 86400000)
}

const PBS: [number, number, number][] = [
  [0.0071, 2.2353, 49.409],
  [0.0057, 2.7543, 168.173],
  [0.0039, 1.1177, 191.837],
  [0.0037, 15.7866, 21.736],
  [0.0021, 2.1354, 15.704],
  [0.002, 2.4694, 95.528],
  [0.0018, 32.8493, 49.095],
]

const sinD = (d: number) => Math.sin(d * DEG)

/** Solar longitude Ls (deg) and equation of time (deg) for a Mars Sol Date. */
export function orbit(msd: number) {
  const dt = dtFromMsd(msd)
  const M = 19.3871 + 0.52402073 * dt
  const aFMS = 270.3871 + 0.524038496 * dt
  const pbs = PBS.reduce((s, [A, tau, phi]) => s + A * Math.cos(((0.985626 * dt) / tau + phi) * DEG), 0)
  const eoc = (10.691 + 3.0e-7 * dt) * sinD(M) + 0.623 * sinD(2 * M) + 0.05 * sinD(3 * M) + 0.005 * sinD(4 * M) + 0.0005 * sinD(5 * M) + pbs
  const ls = (((aFMS + eoc) % 360) + 360) % 360
  const eot = 2.861 * sinD(2 * ls) - 0.071 * sinD(4 * ls) + 0.002 * sinD(6 * ls) - eoc
  return { ls, eot }
}

/** Local mean solar time (hours) at an east longitude. */
export const lmst = (msd: number, lonE: number) => (((24 * msd + lonE / 15) % 24) + 24) % 24

/** Local sol number (days since MSD 0 at that longitude). */
export const localSol = (msd: number, lonE: number) => Math.floor(msd + lonE / 360)

/** MSD at a given LMST hour on a local sol. */
export const msdAt = (sol: number, hour: number, lonE: number) => sol + hour / 24 - lonE / 360

/** Sun elevation and compass azimuth (deg, clockwise from north) at a site. */
export function sunPosition(msd: number, lat: number, lonE: number) {
  const { ls, eot } = orbit(msd)
  const mtc = (((24 * msd) % 24) + 24) % 24
  const subsolarW = (mtc * 15 + eot + 180) % 360
  const dec = Math.asin(0.42565 * sinD(ls)) / DEG + 0.25 * sinD(ls)
  const lonW = (360 - lonE) % 360
  const H = (lonW - subsolarW) * DEG
  const phi = lat * DEG
  const d = dec * DEG
  const el = Math.asin(Math.sin(d) * Math.sin(phi) + Math.cos(d) * Math.cos(phi) * Math.cos(H)) / DEG
  const az = (Math.atan2(Math.sin(H), Math.cos(phi) * Math.tan(d) - Math.sin(phi) * Math.cos(H)) / DEG + 360) % 360
  return { el, az, ls, dec }
}

/** Sunrise / sunset LMST hours on a local sol (sun centre crossing the horizon). */
export function daylight(sol: number, lat: number, lonE: number) {
  let rise: number | null = null
  let set: number | null = null
  let prev = sunPosition(msdAt(sol, 0, lonE), lat, lonE).el
  for (let h = 0.05; h <= 24; h += 0.05) {
    const el = sunPosition(msdAt(sol, h, lonE), lat, lonE).el
    if (prev < 0 && el >= 0) rise = h
    if (prev >= 0 && el < 0) set = h
    prev = el
  }
  return { rise, set }
}

export function season(ls: number) {
  const names = ['Northern spring', 'Northern summer', 'Northern autumn', 'Northern winter']
  return names[Math.floor(ls / 90) % 4]
}

/** Mission sol counted from the landing sol (landing = sol 0). */
export function missionSol(now: Date, landing: Date, lonE: number) {
  return localSol(msdFromDate(now), lonE) - localSol(msdFromDate(landing), lonE)
}

export function formatHour(h: number): string {
  const total = Math.round(h * 60)
  return `${String(Math.floor(total / 60) % 24).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}
