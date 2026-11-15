// Light (Indira) / dark theme for the map and trip screens. The choice is a per-viewer convenience kept in
// localStorage and applied as data-theme on <html>; CSS in index.css and trip3d/analysis.css does the rest.
import { useSyncExternalStore } from 'react';

export type Theme = 'light' | 'dark';
const KEY = 'mars-planner-theme';
const listeners = new Set<() => void>();

function read(): Theme {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'light' || v === 'dark') return v;
  } catch { /* storage blocked: fall through to the default */ }
  return 'light';
}

let current: Theme = read();
if (typeof document !== 'undefined') document.documentElement.dataset.theme = current;

export function setTheme(t: Theme) {
  current = t;
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem(KEY, t); } catch { /* not saved; still applied for this visit */ }
  listeners.forEach((f) => f());
}

export function useTheme(): Theme {
  return useSyncExternalStore((f) => { listeners.add(f); return () => listeners.delete(f); }, () => current, () => current);
}

/** Small switch: shows what you get by pressing it. */
export function ThemeToggle({ className = '' }: { className?: string }) {
  const theme = useTheme();
  const next: Theme = theme === 'dark' ? 'light' : 'dark';
  return (
    <button
      onClick={() => setTheme(next)}
      aria-label={`Switch to ${next} theme`}
      title={`Switch to ${next} theme`}
      className={`inline-flex items-center gap-1.5 rounded-md bg-stone-900/90 px-3 py-2 text-sm text-stone-100 shadow-lg backdrop-blur hover:bg-stone-800 ${className}`}
    >
      <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        {next === 'dark'
          ? <path d="M15.5 12.5A6.5 6.5 0 0 1 7.5 4.5a6.5 6.5 0 1 0 8 8Z" />
          : <><circle cx="10" cy="10" r="3.5" /><path d="M10 2v2M10 16v2M2 10h2M16 10h2M4.3 4.3l1.4 1.4M14.3 14.3l1.4 1.4M4.3 15.7l1.4-1.4M14.3 5.7l1.4-1.4" /></>}
      </svg>
      {next === 'dark' ? 'Dark' : 'Light'}
    </button>
  );
}
