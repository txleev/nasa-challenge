import { fetchJson } from './sitepack'

export interface Waypoint {
  sol: number
  site: number
  drive: number
  lon: number
  lat: number
  elev: number
  distKm: number
}

export interface RoverData {
  /** [lon, lat, sol] */
  path: [number, number, number][]
  waypoints: Waypoint[]
}

export async function loadRover(): Promise<RoverData> {
  const [t, w] = await Promise.all([
    fetchJson<{ path: [number, number, number][] }>('traverse.json'),
    fetchJson<{ waypoints: Waypoint[] }>('waypoints.json'),
  ])
  return { path: t.path, waypoints: w.waypoints }
}
