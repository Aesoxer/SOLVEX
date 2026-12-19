/** Loading for the owner's screens: every failure goes through `ownerFailure`, so an ended session sends the page back to the key screen. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ownerFailure } from '../../store/owner.ts';

export interface OwnerData<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  /** when the data on the screen came (ms) */
  at: number | null;
  reload: () => void;
}

/**
 * Loads one piece of the panel. With `pollMs` it asks again by itself, but only while the page is visible, and at once when the
 * person comes back to it. The old data stays on the screen while the next arrives, so numbers do not blink.
 */
export function useOwnerData<T>(load: (signal: AbortSignal) => Promise<T>, deps: readonly unknown[], pollMs = 0): OwnerData<T> {
  const [st, setSt] = useState<{ data: T | null; error: string | null; loading: boolean; at: number | null }>({ data: null, error: null, loading: true, at: null });
  const [tick, setTick] = useState(0);
  const fn = useRef(load);
  fn.current = load;
  const lastAt = useRef(0);

  useEffect(() => {
    const ctl = new AbortController();
    setSt((s) => ({ ...s, loading: true }));
    fn.current(ctl.signal)
      .then((data) => {
        if (ctl.signal.aborted) return;
        lastAt.current = Date.now();
        setSt({ data, error: null, loading: false, at: lastAt.current });
      })
      .catch((e) => {
        if (ctl.signal.aborted) return;
        setSt((s) => ({ ...s, error: ownerFailure(e), loading: false }));
      });
    return () => ctl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);

  useEffect(() => {
    if (!pollMs) return;
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') setTick((t) => t + 1);
    }, pollMs);
    const back = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastAt.current > pollMs) setTick((t) => t + 1);
    };
    document.addEventListener('visibilitychange', back);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', back);
    };
  }, [pollMs]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { ...st, reload };
}

export interface Paged<T> {
  items: T[];
  total: number;
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
  more: boolean;
  loadMore: () => void;
  /** asks again for what is on the screen now (after a change), without going back to the top of the list */
  reload: () => void;
}

/** A list read page by page: "show more" adds the next page; a change of `deps` (a filter) starts again from the first. */
export function useOwnerPaged<T extends { id: string | number }>(
  fetchPage: (o: { offset: number; limit: number }, signal: AbortSignal) => Promise<{ items: T[]; total: number }>,
  deps: readonly unknown[],
  pageSize = 25,
): Paged<T> {
  const [st, setSt] = useState<{ items: T[]; total: number; loading: boolean; loadingMore: boolean; error: string | null }>({ items: [], total: 0, loading: true, loadingMore: false, error: null });
  const [tick, setTick] = useState(0);
  const fn = useRef(fetchPage);
  fn.current = fetchPage;
  const items = useRef<T[]>([]);
  /** how many rows a reload asks for (what is on the screen), reset to one page when the filter changes */
  const keep = useRef(0);
  /** a new filter makes answers of the old one worthless */
  const gen = useRef(0);

  useEffect(() => {
    gen.current += 1;
    keep.current = 0;
    items.current = [];
    setSt({ items: [], total: 0, loading: true, loadingMore: false, error: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(() => {
    const ctl = new AbortController();
    const limit = Math.min(100, Math.max(pageSize, keep.current));
    setSt((s) => ({ ...s, loading: true, error: null }));
    fn.current({ offset: 0, limit }, ctl.signal)
      .then((r) => {
        if (ctl.signal.aborted) return;
        items.current = r.items;
        setSt({ items: r.items, total: r.total, loading: false, loadingMore: false, error: null });
      })
      .catch((e) => {
        if (ctl.signal.aborted) return;
        setSt((s) => ({ ...s, loading: false, error: ownerFailure(e) }));
      });
    return () => ctl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);

  const loadMore = useCallback(() => {
    const g = gen.current;
    setSt((s) => ({ ...s, loadingMore: true, error: null }));
    fn
      .current({ offset: items.current.length, limit: pageSize }, new AbortController().signal)
      .then((r) => {
        if (g !== gen.current) return;
        const seen = new Set(items.current.map((x) => x.id));
        const next = [...items.current, ...r.items.filter((x) => !seen.has(x.id))];
        items.current = next;
        setSt((s) => ({ ...s, items: next, total: r.total, loadingMore: false }));
      })
      .catch((e) => {
        if (g !== gen.current) return;
        setSt((s) => ({ ...s, loadingMore: false, error: ownerFailure(e) }));
      });
  }, [pageSize]);

  const reload = useCallback(() => {
    keep.current = items.current.length;
    setTick((t) => t + 1);
  }, []);

  return { ...st, more: st.items.length < st.total, loadMore, reload };
}
