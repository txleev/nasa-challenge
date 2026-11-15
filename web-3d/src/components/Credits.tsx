/** A small source line, one paragraph per entry. */
export function Credits({ lines, surface }: { lines: string[]; surface: boolean }) {
  return (
    <footer className="credits" data-surface={surface}>
      {lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
    </footer>
  )
}
