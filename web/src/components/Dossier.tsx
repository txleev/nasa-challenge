import type { Location } from '../data/locations'
import { STRINGS } from '../data/strings'

export function Dossier({ location }: { location: Location }) {
  return (
    <aside className="dossier" aria-label={`${location.name} details`}>
      <p className="dossier-tagline">{location.tagline}</p>
      <h3>{STRINGS.factsHeading}</h3>
      <dl>
        {location.facts.map((fact) => (
          <div key={fact.label}>
            <dt>{fact.label}</dt>
            <dd>{fact.value}</dd>
          </div>
        ))}
      </dl>
    </aside>
  )
}
