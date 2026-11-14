import { STRINGS } from '../data/strings'

export function Fallback() {
  return (
    <div className="fallback" role="alert">
      <p>{STRINGS.noWebGL}</p>
    </div>
  )
}
