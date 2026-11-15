export function Letterbox({ closed }: { closed: boolean }) {
  return (
    <div className="letterbox" data-closed={closed} aria-hidden="true">
      <div className="bar top" />
      <div className="bar bottom" />
    </div>
  )
}
