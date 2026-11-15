import { STRINGS } from '../data/strings'
import type { TerrainLayerName } from '../engine/terrainMaterial'

const OPTIONS: { value: TerrainLayerName; label: string }[] = [
  { value: 'photo', label: STRINGS.layerPhoto },
  { value: 'elevation', label: STRINGS.layerElevation },
]

/** Two toggle buttons: the surface as a photo, or coloured by height. */
export function LayerSwitch({ value, onChange }: { value: TerrainLayerName; onChange(layer: TerrainLayerName): void }) {
  return (
    <div className="layer-switch" role="group" aria-label={STRINGS.layerLabel}>
      {OPTIONS.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}
