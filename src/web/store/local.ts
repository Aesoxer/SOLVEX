/**
 * Everything kept on the device for the person who is using it (the guest or one account — see lib/scope.ts): history, favourite textbooks,
 * recently opened books, recent queries, today's count, and the outbox of changes the account has not heard of yet.
 */
import type { SolveResult } from '../../shared/types.ts';
import { ApiFail, api } from '../lib/api.ts';
import { todayKey } from '../lib/format.ts';
import { capHistory, enqueue, isOp, knownToAccount, mergeFavorites, mergeHistory, pendingOf } from '../lib/historySync.ts';
import type { LocalHistoryItem, Op } from '../lib/historySync.ts';
import { getScope, mine, onScopeChange, scopeGuard, wipeAll } from '../lib/scope.ts';
import type { Scope } from '../lib/scope.ts';
import { createStore, useStore } from '../lib/store.ts';
import { env, getSetting } from './settings.ts';

export type { LocalHistoryItem } from '../lib/historySync.ts';

const KEYS = { history: 'solvex.history.v1', fav: 'solvex.favtb.v1', recent: 'solvex.recent.v1', queries: 'solvex.queries.v1', daily: 'solvex.daily.v1', graphHint: 'solvex.graphhint.v1', outbox: 'solvex.outbox.v1' };
const HISTORY_CAP = 100;
const FAV_CAP = 200;

const asList = <T>(raw: unknown, ok: (x: unknown) => x is T, cap: number): T[] => (Array.isArray(raw) ? raw.filter(ok).slice(0, cap) : []);
const isStr = (x: unknown): x is string => typeof x === 'string' && x.length > 0 && x.length < 200;
const isItem = (x: unknown): x is LocalHistoryItem => !!x && typeof x === 'object' && typeof (x as LocalHistoryItem).id === 'string' && typeof (x as LocalHistoryItem).result === 'object' && (x as LocalHistoryItem).result !== null && Array.isArray((x as LocalHistoryItem).result.variants);

const readHistory = (): LocalHistoryItem[] => asList(mine.json<unknown>(KEYS.history, []), isItem, HISTORY_CAP);
const readFav = (): string[] => asList(mine.json<unknown>(KEYS.fav, []), isStr, FAV_CAP);
const readRecent = (): string[] => asList(mine.json<unknown>(KEYS.recent, []), isStr, 12);
const readQueries = (): string[] => asList(mine.json<unknown>(KEYS.queries, []), isStr, 8);
const readDaily = (): { day: string; count: number } => {
  const d = mine.json<{ day?: string; count?: number }>(KEYS.daily, {});
  return d.day === todayKey() && typeof d.count === 'number' ? { day: d.day, count: d.count } : { day: todayKey(), count: 0 };
};

export const localHistory = createStore<LocalHistoryItem[]>(readHistory());
export const favTextbooks = createStore<string[]>(readFav());
export const recentTextbooks = createStore<string[]>(readRecent());
export const recentQueries = createStore<string[]>(readQueries());
export const daily = createStore<{ day: string; count: number }>(readDaily());
/** The person has dragged a ball of the home graph at least once, so the hint is not needed any more. */
export const graphHintSeen = createStore<boolean>(mine.get(KEYS.graphHint) === '1');

// another person's data (or none) is shown from now on: everything is read again from that scope
onScopeChange(() => {
  localHistory.set(readHistory());
  favTextbooks.set(readFav());
  recentTextbooks.set(readRecent());
  recentQueries.set(readQueries());
  daily.set(readDaily());
  graphHintSeen.set(mine.get(KEYS.graphHint) === '1');
});

export function markGraphHintSeen(): void {
  if (graphHintSeen.get()) return;
  graphHintSeen.set(true);
  mine.set(KEYS.graphHint, '1');
}

/** Writes the history; when the browser is out of space the oldest non-favourite records go first. */
function saveHistory(list: LocalHistoryItem[]): LocalHistoryItem[] {
  let cur = list;
  for (let i = 0; i < 40; i++) {
    if (mine.set(KEYS.history, JSON.stringify(cur))) return cur;
    const idx = [...cur].reverse().findIndex((x) => !x.favorite);
    if (idx === -1) break;
    cur = cur.filter((_, k) => k !== cur.length - 1 - idx);
  }
  return cur;
}

// ── once at a time, per person ─────────────────────────────────────────────────
const running = new Map<string, Promise<void>>();
/** The same work is not started twice for the same person while it is running; another person's work is a different job. */
function once(name: string, job: () => Promise<void>): Promise<void> {
  const k = `${name}|${getScope()}`;
  const hit = running.get(k);
  if (hit) return hit;
  const p = job().finally(() => running.delete(k));
  running.set(k, p);
  return p;
}

// ── the outbox: changes the account has not heard of yet ───────────────────────
const readOutbox = (): Op[] => asList(mine.json<unknown>(KEYS.outbox, []), isOp, 200);
function writeOutbox(q: Op[]): void {
  if (q.length === 0) mine.remove(KEYS.outbox);
  else mine.set(KEYS.outbox, JSON.stringify(q));
}
/** Should the same operation be tried again later? 404 and the like mean there is nothing left to do; no network, a busy or broken server, a lost sign-in do. */
const retryable = (e: unknown): boolean => !(e instanceof ApiFail) || e.status === 401 || e.status === 408 || e.status === 425 || e.status === 429 || e.status >= 500;

async function runOp(op: Op): Promise<void> {
  try {
    if (op.k === 'fav') {
      try {
        await api.setHistoryFavorite(op.id, op.v);
      } catch (e) {
        // the account does not have it: with "send history to the account" on, a favourite mark is a reason to send it
        if (e instanceof ApiFail && e.status === 404 && op.v && getSetting('privacy.syncHistory') === true) await api.saveHistory(op.id, true);
        else throw e;
      }
    } else if (op.k === 'del') await api.deleteHistory(op.id);
    else if (op.k === 'clear') await api.clearHistory(op.keepFav);
    else if (op.v) await api.addFavorite('textbook', op.id);
    else await api.removeFavorite('textbook', op.id);
  } catch (e) {
    if (retryable(e)) throw e;
  }
}

/** Sends what is waiting, oldest first; stops at the first change that cannot be sent now (it and the rest wait for the next try). */
export function flushOutbox(): Promise<void> {
  return once('outbox', async () => {
    const same = scopeGuard();
    while (same() && env.get().loggedIn) {
      const op = readOutbox()[0];
      if (!op) return;
      try {
        await runOp(op);
      } catch {
        return;
      }
      if (!same()) return;
      // the queue may have changed while the request was on its way: only the operation that was sent leaves it
      const sent = JSON.stringify(op);
      const q = readOutbox();
      const at = q.findIndex((o) => JSON.stringify(o) === sent);
      if (at >= 0) writeOutbox(q.filter((_, i) => i !== at));
    }
  });
}

function queue(op: Op): void {
  if (!env.get().loggedIn) return;
  writeOutbox(enqueue(readOutbox(), op));
  void flushOutbox();
}

// ── history ────────────────────────────────────────────────────────────────────
/** ids that appeared on the device while the account's list was being read: that list was made before them and must not judge them */
const fresh = new Map<Scope, Set<string>>();

/** `saved`: the account stored this result when it was solved. */
export function addHistory(result: SolveResult, opts: { force?: boolean; saved?: boolean } = {}): void {
  if (!opts.force && getSetting('privacy.saveHistory') === false) return;
  fresh.get(getScope())?.add(result.id);
  localHistory.set((l) => {
    const old = l.find((x) => x.id === result.id);
    const remote = old?.remote ?? (old?.hid ? ('seen' as const) : opts.saved ? ('saved' as const) : undefined);
    const item: LocalHistoryItem = { id: result.id, createdAt: result.createdAt, favorite: old?.favorite ?? false, result, ...(remote ? { remote } : {}) };
    return saveHistory(capHistory([item, ...l.filter((x) => x.id !== result.id)], HISTORY_CAP));
  });
}

/** The account's history comes to this device (see lib/historySync.ts for what wins). */
export function pullHistory(): Promise<void> {
  return once('history', async () => {
    if (!env.get().loggedIn || getSetting('privacy.saveHistory') === false) return;
    const same = scopeGuard();
    const at = getScope();
    await flushOutbox();
    if (!same()) return;
    const mark = new Set<string>();
    fresh.set(at, mark);
    try {
      const page = await api.history({ limit: HISTORY_CAP });
      if (!same()) return;
      localHistory.set(saveHistory(mergeHistory(localHistory.get(), page, pendingOf(readOutbox()), mark, HISTORY_CAP)));
    } catch {
      /* offline: the next refresh tries again */
    } finally {
      fresh.delete(at);
    }
  });
}

export function setHistoryFavorite(id: string, favorite: boolean): void {
  localHistory.set((l) => saveHistory(l.map((x) => (x.id === id ? { ...x, favorite } : x))));
  queue({ k: 'fav', id, v: favorite });
}

export function removeHistory(id: string): void {
  localHistory.set((l) => saveHistory(l.filter((x) => x.id !== id)));
  queue({ k: 'del', id });
}

export async function clearHistory(keepFavorites: boolean): Promise<number> {
  const before = localHistory.get().length;
  localHistory.set((l) => saveHistory(keepFavorites ? l.filter((x) => x.favorite) : []));
  queue({ k: 'clear', keepFav: keepFavorites });
  await flushOutbox();
  return before - localHistory.get().length;
}

export const useHistory = (): LocalHistoryItem[] => useStore(localHistory);

/** Solutions that exist only on this device (the account does not have them): signing out would delete them. */
export const localOnlyCount = (): number => localHistory.get().filter((x) => !knownToAccount(x)).length;

// ── favourite textbooks ────────────────────────────────────────────────────────
export function toggleFavTextbook(id: string): boolean {
  const has = favTextbooks.get().includes(id);
  const next = has ? favTextbooks.get().filter((x) => x !== id) : [id, ...favTextbooks.get()].slice(0, FAV_CAP);
  favTextbooks.set(next);
  mine.set(KEYS.fav, JSON.stringify(next));
  queue({ k: 'tb', id, v: !has });
  return !has;
}
export const useFavTextbooks = (): string[] => useStore(favTextbooks);

/** The account's list of favourite textbooks comes to this device; what was changed here and has not reached the account is laid over it. */
export function syncFavorites(): Promise<void> {
  return once('favorites', async () => {
    if (!env.get().loggedIn) return;
    const same = scopeGuard();
    await flushOutbox();
    if (!same()) return;
    try {
      const remote = (await api.favorites()).items.filter((x) => x.kind === 'textbook').map((x) => x.refId);
      if (!same()) return;
      const next = mergeFavorites(remote, pendingOf(readOutbox()).tb, FAV_CAP);
      favTextbooks.set(next);
      mine.set(KEYS.fav, JSON.stringify(next));
    } catch {
      /* offline */
    }
  });
}

// ── recents ────────────────────────────────────────────────────────────────────
export function pushRecentTextbook(id: string): void {
  const next = [id, ...recentTextbooks.get().filter((x) => x !== id)].slice(0, 12);
  recentTextbooks.set(next);
  mine.set(KEYS.recent, JSON.stringify(next));
}

export function pushQuery(q: string): void {
  const text = q.trim().slice(0, 120);
  if (text.length < 2 || getSetting('search.remember') === false) return;
  const next = [text, ...recentQueries.get().filter((x) => x.toLowerCase() !== text.toLowerCase())].slice(0, 8);
  recentQueries.set(next);
  mine.set(KEYS.queries, JSON.stringify(next));
}
export function clearQueries(): void {
  recentQueries.set([]);
  mine.remove(KEYS.queries);
}

// ── daily goal ─────────────────────────────────────────────────────────────────
export function countSolved(): void {
  const d = readDaily();
  const next = { day: d.day, count: d.count + 1 };
  daily.set(next);
  mine.set(KEYS.daily, JSON.stringify(next));
}
export const useDailyCount = (): number => useStore(daily, (d) => (d.day === todayKey() ? d.count : 0));

// ── what takes space on this device ────────────────────────────────────────────
export function localUsage(): Array<{ id: string; label: string; bytes: number }> {
  const size = (k: string): number => (mine.get(k)?.length ?? 0) * 2;
  return [
    { id: 'history', label: 'История решений', bytes: size(KEYS.history) },
    { id: 'settings', label: 'Настройки и профили', bytes: size('solvex.settings.v1') + size('solvex.boot') },
    { id: 'misc', label: 'Избранное, последние запросы', bytes: size(KEYS.fav) + size(KEYS.recent) + size(KEYS.queries) + size(KEYS.daily) },
  ];
}

/** Everything this app keeps on the device — the guest's data and every account's — goes; the account on the server is not touched, its data comes back at the next sign-in. */
export function wipeLocalData(): void {
  wipeAll();
}
