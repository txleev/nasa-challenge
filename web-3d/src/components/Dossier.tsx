import type { ReactNode } from 'react'
import type { Location } from '../data/locations'
import { STRINGS } from '../data/strings'

/** `children` (the map layer switch) sit at the top of the panel. */
export function Dossier({ location, children }: { location: Location; children?: ReactNode }) {
  return (
    <aside className="dossier" aria-label={`${location.name} details`}>
      {children}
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
