import type { GroundPoint } from '../engine/mapTools'
import { createValueStore } from './valueStore'

export interface ViewInfo {
  /** Ground metres covered by one screen pixel at the centre of the view. */
  metresPerPixel: number
  /** The ground under the pointer, or null when it is over the sky or off the map. */
  cursor: GroundPoint | null
}

/** The latest scale and cursor from the scene. Kept outside React state so only the readout re-renders when it moves. */
export const viewInfoStore = createValueStore<ViewInfo | null>(null)
