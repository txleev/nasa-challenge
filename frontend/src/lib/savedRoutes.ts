/** Routes the user saved with a name and notes. Kept in this browser (localStorage). */
export interface SavedRoute {
  id: string
  name: string
  notes: string
  a: { lon: number; lat: number }
  b: { lon: number; lat: number }
  savedAt: string
  distanceKm?: number
  roundTripHours?: number
}

const KEY = 'mme.savedRoutes.v1'

export function loadSavedRoutes(): SavedRoute[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}

export function storeSavedRoutes(list: SavedRoute[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list))
  } catch {
    // storage unavailable (private mode): routes live for this session only
  }
}

export const newRouteId = () => `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
