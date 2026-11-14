export function Footer() {
  return (
    <footer className="border-t border-stone-800">
      <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-8 text-xs text-stone-500 sm:flex-row sm:justify-between sm:px-8">
        <span>© {new Date().getFullYear()} [PRODUCT NAME]. Lorem ipsum dolor sit amet.</span>
        <a href="#credits" className="hover:text-stone-300">Data &amp; credits</a>
      </div>
    </footer>
  );
}
