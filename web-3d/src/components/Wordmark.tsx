import { STRINGS } from '../data/strings'

/** "Submarsive", with the "mars" in it picked out in the soft sunset blue (sunsets on Mars are blue). */
export function Wordmark() {
  const name = STRINGS.appName
  const at = name.toLowerCase().indexOf('mars')
  return (
    <h1 className="wordmark" aria-label={name}>
      {at < 0 ? (
        name
      ) : (
        <>
          {name.slice(0, at)}
          <span className="wordmark-mars">{name.slice(at, at + 4)}</span>
          {name.slice(at + 4)}
        </>
      )}
    </h1>
  )
}
