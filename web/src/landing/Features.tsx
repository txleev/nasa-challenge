const FEATURES = [
  { title: 'Lorem ipsum globe', body: 'Sed ut perspiciatis unde omnis iste natus error sit voluptatem accusantium doloremque laudantium.' },
  { title: 'Dolor sit terrain', body: 'Nemo enim ipsam voluptatem quia voluptas sit aspernatur aut odit aut fugit, sed quia consequuntur.' },
  { title: 'Amet consectetur detail', body: 'Neque porro quisquam est, qui dolorem ipsum quia dolor sit amet, consectetur, adipisci velit.' },
];

export function Features() {
  return (
    <section id="features" className="mx-auto max-w-6xl px-4 py-20 sm:px-8">
      <h2 className="text-2xl font-semibold text-stone-50 sm:text-3xl">Lorem ipsum for [PRODUCT NAME]</h2>
      <div className="mt-10 grid gap-6 md:grid-cols-3">
        {FEATURES.map((f, i) => (
          <article key={f.title} className="rounded-2xl border border-stone-800 bg-stone-900/50 p-6">
            <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-full bg-dust/15 font-mono text-sm text-dust-light">
              0{i + 1}
            </div>
            <h3 className="text-lg font-semibold text-stone-100">{f.title}</h3>
            <p className="mt-2 text-sm leading-relaxed text-stone-400">{f.body}</p>
          </article>
        ))}
      </div>
    </section>
  );
}
