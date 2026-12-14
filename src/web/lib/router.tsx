import type { AnchorHTMLAttributes, MouseEvent, ReactNode } from 'react';
import { useSyncExternalStore } from 'react';

/**
 * How the screen was entered, so the page can move the right way:
 * `fwd` deeper (comes from the right), `back` returning (comes from the left), `tab` a jump between the main sections (a soft cross-fade),
 * `none` the first screen after launch.
 */
export type Dir = 'fwd' | 'back' | 'tab' | 'none';

export interface Loc {
  path: string;
  query: URLSearchParams;
  /** changes on every navigation: used to restart page animations */
  key: string;
  dir: Dir;
}

/** the screens of the bottom bar: moving between them is a cross-fade, not a "push" */
const TAB_ROOTS = new Set(['/', '/catalog', '/scan', '/history']);
const clean = (p: string): string => p.replace(/\/+$/, '') || '/';

/** position of the current entry in the history: tells "back" from "forward" when the phone's own back gesture fires `popstate` */
const entryIndex = (): number => {
  const i = (history.state as { i?: number } | null)?.i;
  return typeof i === 'number' ? i : 0;
};
let idx = entryIndex();
const navState = (): { k?: string; i?: number; from?: string } => (history.state as { k?: string; i?: number; from?: string } | null) ?? {};

/** how far the screen was scrolled when it was left (the leaving screen is shown as a picture at that place) */
let leftAt = 0;
export const scrollWhenLeft = (): number => leftAt;

let current: Loc = read('none');
const subs = new Set<() => void>();
const scrolls = new Map<string, number>();

function read(dir: Dir): Loc {
  const search = location.search;
  return { path: clean(location.pathname), query: new URLSearchParams(search), key: `${location.pathname}${search}:${(history.state as { k?: string } | null)?.k ?? ''}`, dir };
}

function emit(dir: Dir): void {
  const prev = current;
  const next = read(dir);
  // only the query changed (a filter, a tab inside the page): the page is not entered again, so its direction stays as it was
  current = next.path === prev.path ? { ...next, dir: prev.dir } : next;
  subs.forEach((f) => f());
}

export function navigate(to: string, opts: { replace?: boolean; dir?: Dir } = {}): void {
  leftAt = window.scrollY;
  scrolls.set(current.key, window.scrollY);
  if (!opts.replace) idx += 1;
  // `from` is the screen this entry was opened from: the arrow at the top of a screen uses it to tell "go back" from "go to"
  const from = opts.replace ? navState().from : current.path;
  const state = { k: Math.random().toString(36).slice(2, 8), i: idx, ...(from ? { from } : {}) };
  if (opts.replace) history.replaceState(state, '', to);
  else history.pushState(state, '', to);
  emit(opts.dir ?? (TAB_ROOTS.has(clean(location.pathname)) ? 'tab' : 'fwd'));
  window.scrollTo(0, 0);
}

export function back(fallback = '/'): void {
  if (history.length > 1) history.back();
  else navigate(fallback, { replace: true });
}

/**
 * The arrow at the top of a screen, which leads to `to`. When `to` is the screen we came from this is simply "back"
 * (the history stays tidy and the screen returns where it was); otherwise it is a normal move that looks like going back.
 */
export function up(to: string): void {
  const path = clean(to.split(/[?#]/)[0] as string);
  if (navState().from === path && history.length > 1) history.back();
  else navigate(to, { dir: 'back' });
}

addEventListener('popstate', () => {
  leftAt = window.scrollY;
  scrolls.set(current.key, window.scrollY);
  const i = entryIndex();
  const dir: Dir = i < idx ? 'back' : i > idx ? 'fwd' : 'tab';
  idx = i;
  emit(dir);
  const y = scrolls.get(current.key) ?? 0;
  requestAnimationFrame(() => window.scrollTo(0, y));
});

export function useLoc(): Loc {
  return useSyncExternalStore(
    (fn) => {
      subs.add(fn);
      return () => void subs.delete(fn);
    },
    () => current,
  );
}

type LinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & { to: string; replace?: boolean; children?: ReactNode };

export function Link({ to, replace, onClick, children, ...rest }: LinkProps) {
  const handle = (e: MouseEvent<HTMLAnchorElement>): void => {
    onClick?.(e);
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(to, replace ? { replace: true } : {});
  };
  return (
    <a href={to} onClick={handle} {...rest}>
      {children}
    </a>
  );
}

export function match(path: string, pattern: string): Record<string, string> | null {
  const a = path.split('/').filter(Boolean);
  const b = pattern.split('/').filter(Boolean);
  if (a.length !== b.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < b.length; i++) {
    const p = b[i] as string;
    const v = a[i] as string;
    if (p.startsWith(':')) params[p.slice(1)] = decodeURIComponent(v);
    else if (p !== v) return null;
  }
  return params;
}
