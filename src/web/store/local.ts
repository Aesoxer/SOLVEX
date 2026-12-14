/** Everything kept on the device: history, favourite textbooks, recently opened books, recent queries, today's count. */
import type { HistoryItem, SolveResult } from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { todayKey } from '../lib/format.ts';
import { createStore, safeStorage, useStore } from '../lib/store.ts';
import { env, getSetting } from './settings.ts';

export interface LocalHistoryItem {
  /** = result.id */
  id: string;
  createdAt: string;
  favorite: boolean;
  result: SolveResult;
  /** id of the same record in the account history (when it was saved there) */
  hid?: string;
}

const KEYS = { history: 'solvex.history.v1', fav: 'solvex.favtb.v1', recent: 'solvex.recent.v1', queries: 'solvex.queries.v1', daily: 'solvex.daily.v1', graphHint: 'solvex.graphhint.v1' };
const HISTORY_CAP = 100;

const asList = <T>(raw: unknown, ok: (x: unknown) => x is T, cap: number): T[] => (Array.isArray(raw) ? raw.filter(ok).slice(0, cap) : []);
const isStr = (x: unknown): x is string => typeof x === 'string' && x.length > 0 && x.length < 200;
const isItem = (x: unknown): x is LocalHistoryItem => !!x && typeof x === 'object' && typeof (x as LocalHistoryItem).id === 'string' && typeof (x as LocalHistoryItem).result === 'object' && (x as LocalHistoryItem).result !== null && Array.isArray((x as LocalHistoryItem).result.variants);

export const localHistory = createStore<LocalHistoryItem[]>(asList(safeStorage.json<unknown>(KEYS.history, []), isItem, HISTORY_CAP));
export const favTextbooks = createStore<string[]>(asList(safeStorage.json<unknown>(KEYS.fav, []), isStr, 200));
export const recentTextbooks = createStore<string[]>(asList(safeStorage.json<unknown>(KEYS.recent, []), isStr, 12));
export const recentQueries = createStore<string[]>(asList(safeStorage.json<unknown>(KEYS.queries, []), isStr, 8));
const readDaily = (): { day: string; count: number } => {
  const d = safeStorage.json<{ day?: string; count?: number }>(KEYS.daily, {});
  return d.day === todayKey() && typeof d.count === 'number' ? { day: d.day, count: d.count } : { day: todayKey(), count: 0 };
};
export const daily = createStore<{ day: string; count: number }>(readDaily());
/** The person has dragged a ball of the home graph at least once, so the hint is not needed any more. */
export const graphHintSeen = createStore<boolean>(safeStorage.get(KEYS.graphHint) === '1');
export function markGraphHintSeen(): void {
  if (graphHintSeen.get()) return;
  graphHintSeen.set(true);
  safeStorage.set(KEYS.graphHint, '1');
}

/** Writes the history; when the browser is out of space the oldest non-favourite records go first. */
function saveHistory(list: LocalHistoryItem[]): LocalHistoryItem[] {
  let cur = list;
  for (let i = 0; i < 40; i++) {
    if (safeStorage.set(KEYS.history, JSON.stringify(cur))) return cur;
    const idx = [...cur].reverse().findIndex((x) => !x.favorite);
    if (idx === -1) break;
    cur = cur.filter((_, k) => k !== cur.length - 1 - idx);
  }
  return cur;
}

export function addHistory(result: SolveResult, hid?: string, force = false): void {
  if (!force && getSetting('privacy.saveHistory') === false) return;
  localHistory.set((l) => {
    const old = l.find((x) => x.id === result.id);
    const item: LocalHistoryItem = { id: result.id, createdAt: result.createdAt, favorite: old?.favorite ?? false, result, ...(hid ? { hid } : old?.hid ? { hid: old.hid } : {}) };
    let next = [item, ...l.filter((x) => x.id !== result.id)];
    while (next.length > HISTORY_CAP) {
      const idx = [...next].reverse().findIndex((x) => !x.favorite);
      next = idx === -1 ? next.slice(0, HISTORY_CAP) : next.filter((_, k) => k !== next.length - 1 - idx);
    }
    return saveHistory(next);
  });
}

/** Account history comes to this device (the records that are only here stay). */
export function mergeServerHistory(items: HistoryItem[]): void {
  if (getSetting('privacy.saveHistory') === false || items.length === 0) return;
  localHistory.set((l) => {
    const byId = new Map(l.map((x) => [x.id, x]));
    for (const it of items) {
      const old = byId.get(it.result.id);
      byId.set(it.result.id, { id: it.result.id, createdAt: it.createdAt, favorite: it.favorite || old?.favorite || false, result: it.result, hid: it.id });
    }
    return saveHistory([...byId.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, HISTORY_CAP));
  });
}

export function setHistoryFavorite(id: string, favorite: boolean): void {
  const item = localHistory.get().find((x) => x.id === id);
  localHistory.set((l) => saveHistory(l.map((x) => (x.id === id ? { ...x, favorite } : x))));
  if (item?.hid && env.get().loggedIn) void api.setHistoryFavorite(item.hid, favorite).catch(() => undefined);
}

export function removeHistory(id: string): void {
  const item = localHistory.get().find((x) => x.id === id);
  localHistory.set((l) => saveHistory(l.filter((x) => x.id !== id)));
  if (item?.hid && env.get().loggedIn) void api.deleteHistory(item.hid).catch(() => undefined);
}

export async function clearHistory(keepFavorites: boolean): Promise<number> {
  const before = localHistory.get().length;
  localHistory.set((l) => saveHistory(keepFavorites ? l.filter((x) => x.favorite) : []));
  if (env.get().loggedIn) await api.clearHistory(keepFavorites).catch(() => undefined);
  return before - localHistory.get().length;
}

export const useHistory = (): LocalHistoryItem[] => useStore(localHistory);

// ── favourite textbooks ────────────────────────────────────────────────────────
export function toggleFavTextbook(id: string): boolean {
  const has = favTextbooks.get().includes(id);
  const next = has ? favTextbooks.get().filter((x) => x !== id) : [id, ...favTextbooks.get()].slice(0, 200);
  favTextbooks.set(next);
  safeStorage.set(KEYS.fav, JSON.stringify(next));
  if (env.get().loggedIn) void (has ? api.removeFavorite('textbook', id) : api.addFavorite('textbook', id)).catch(() => undefined);
  return !has;
}
export const useFavTextbooks = (): string[] => useStore(favTextbooks);

/** After sign-in: favourites from the account and from this device are merged both ways. */
export async function syncFavorites(): Promise<void> {
  try {
    const remote = (await api.favorites()).items.filter((x) => x.kind === 'textbook').map((x) => x.refId);
    const local = favTextbooks.get();
    const merged = [...new Set([...local, ...remote])];
    favTextbooks.set(merged);
    safeStorage.set(KEYS.fav, JSON.stringify(merged));
    for (const id of local) if (!remote.includes(id)) await api.addFavorite('textbook', id).catch(() => undefined);
  } catch {
    /* offline */
  }
}

// ── recents ────────────────────────────────────────────────────────────────────
export function pushRecentTextbook(id: string): void {
  const next = [id, ...recentTextbooks.get().filter((x) => x !== id)].slice(0, 12);
  recentTextbooks.set(next);
  safeStorage.set(KEYS.recent, JSON.stringify(next));
}

export function pushQuery(q: string): void {
  const text = q.trim().slice(0, 120);
  if (text.length < 2 || getSetting('search.remember') === false) return;
  const next = [text, ...recentQueries.get().filter((x) => x.toLowerCase() !== text.toLowerCase())].slice(0, 8);
  recentQueries.set(next);
  safeStorage.set(KEYS.queries, JSON.stringify(next));
}
export function clearQueries(): void {
  recentQueries.set([]);
  safeStorage.remove(KEYS.queries);
}

// ── daily goal ─────────────────────────────────────────────────────────────────
export function countSolved(): void {
  const d = readDaily();
  const next = { day: d.day, count: d.count + 1 };
  daily.set(next);
  safeStorage.set(KEYS.daily, JSON.stringify(next));
}
export const useDailyCount = (): number => useStore(daily, (d) => (d.day === todayKey() ? d.count : 0));

// ── what takes space on this device ────────────────────────────────────────────
export function localUsage(): Array<{ id: string; label: string; bytes: number }> {
  const size = (k: string): number => (safeStorage.get(k)?.length ?? 0) * 2;
  return [
    { id: 'history', label: 'История решений', bytes: size(KEYS.history) },
    { id: 'settings', label: 'Настройки и профили', bytes: size('solvex.settings.v1') + size('solvex.boot') },
    { id: 'misc', label: 'Избранное, последние запросы', bytes: size(KEYS.fav) + size(KEYS.recent) + size(KEYS.queries) + size(KEYS.daily) },
  ];
}

export function wipeLocalData(): void {
  for (const k of Object.values(KEYS)) safeStorage.remove(k);
  localHistory.set([]);
  favTextbooks.set([]);
  recentTextbooks.set([]);
  recentQueries.set([]);
  daily.set({ day: todayKey(), count: 0 });
  graphHintSeen.set(false);
}
