/**
 * The rules by which this device and the account agree on the history and the favourite textbooks. Plain functions, no browser APIs, so they can be tested alone.
 *
 * The device is the first place a change is made (it must work offline); the account is where the changes meet. A change that could not reach the account
 * yet waits in the *outbox* (kept on the device, in the person's scope). When the account's list is read, the account wins — except for what is still waiting
 * in the outbox, which is laid over it, so that a change made a minute ago, offline, is not undone by the next refresh.
 */
import type { HistoryItem, SolveResult } from '../../shared/types.ts';

export interface LocalHistoryItem {
  /** = result.id, and the id of the same record in the account (the account stores a result under its own id) */
  id: string;
  createdAt: string;
  favorite: boolean;
  result: SolveResult;
  /** older versions of the app wrote the id of the account's record here: such an item is known to the account */
  hid?: string;
  /** 'saved': the account stored it when it was solved; 'seen': a read of the account's history listed it. Not set: it exists only on this device. */
  remote?: 'saved' | 'seen';
}

/** Does the account have this item (as far as this device knows)? */
export const knownToAccount = (x: LocalHistoryItem): boolean => x.remote !== undefined || !!x.hid;

// ── the outbox ─────────────────────────────────────────────────────────────────
export type Op =
  | { k: 'fav'; id: string; v: boolean }
  | { k: 'del'; id: string }
  | { k: 'clear'; keepFav: boolean }
  /** a favourite textbook */
  | { k: 'tb'; id: string; v: boolean };

export const OUTBOX_CAP = 200;

export function isOp(x: unknown): x is Op {
  if (!x || typeof x !== 'object') return false;
  const o = x as Record<string, unknown>;
  const id = typeof o.id === 'string' && o.id.length > 0 && o.id.length < 200;
  if (o.k === 'fav' || o.k === 'tb') return id && typeof o.v === 'boolean';
  if (o.k === 'del') return id;
  return o.k === 'clear' && typeof o.keepFav === 'boolean';
}

/**
 * Adds a change to the queue. Only the last word on one thing counts: favourite, favourite again → one operation; a deletion cancels what was said about that
 * item before. A "clear" is a barrier: what was said before it has to reach the account before it (a mark decides what the clear keeps), so nothing is
 * merged across it.
 */
export function enqueue(queue: Op[], op: Op): Op[] {
  if (op.k === 'clear') {
    const last = queue[queue.length - 1];
    // two clears in a row are one: the one that deletes more is the one that must reach the account
    const merged: Op = last?.k === 'clear' ? { k: 'clear', keepFav: last.keepFav && op.keepFav } : op;
    return [...(last?.k === 'clear' ? queue.slice(0, -1) : queue), merged].slice(-OUTBOX_CAP);
  }
  const barrier = queue.map((o) => o.k).lastIndexOf('clear') + 1;
  const open = queue.slice(barrier).filter((o) => !('id' in o && o.id === op.id && (o.k === op.k || (op.k === 'del' && o.k === 'fav'))));
  return [...queue.slice(0, barrier), ...open, op].slice(-OUTBOX_CAP);
}

export interface Pending {
  del: Set<string>;
  fav: Map<string, boolean>;
  tb: Map<string, boolean>;
  clear: boolean;
}
export function pendingOf(queue: readonly Op[]): Pending {
  const p: Pending = { del: new Set(), fav: new Map(), tb: new Map(), clear: false };
  for (const o of queue) {
    if (o.k === 'del') p.del.add(o.id);
    else if (o.k === 'fav') p.fav.set(o.id, o.v);
    else if (o.k === 'tb') p.tb.set(o.id, o.v);
    else p.clear = true;
  }
  return p;
}

// ── the history ────────────────────────────────────────────────────────────────
/**
 * At most `cap` records of a list that is newest first. The oldest go first and favourites last of all; a record the account has is let go before one
 * that exists only here (that one would be gone for good); the newest one always stays.
 */
export function capHistory(list: readonly LocalHistoryItem[], cap: number): LocalHistoryItem[] {
  let over = list.length - cap;
  if (over <= 0) return [...list];
  const gone = new Set<number>();
  const passes = [(x: LocalHistoryItem) => !x.favorite && knownToAccount(x), (x: LocalHistoryItem) => !x.favorite, () => true];
  for (const may of passes) {
    for (let i = list.length - 1; i > 0 && over > 0; i--) {
      if (gone.has(i) || !may(list[i] as LocalHistoryItem)) continue;
      gone.add(i);
      over--;
    }
  }
  return list.filter((_, i) => !gone.has(i));
}
/** How long after it was saved in the account an item may be judged "deleted there" without having been listed: longer than the server can lose after a crash. */
export const SAVED_GRACE_MS = 2 * 3600_000;

export interface HistoryPage {
  items: HistoryItem[];
  total: number;
}

/**
 * The account's list comes to the device.
 *  - what the account has is added or refreshed, and its favourite mark wins (unless a change of that mark is still in the outbox);
 *  - what the account does not have any more is removed here — but only an item that this device has *seen* in the account (or that was saved there
 *    hours ago), never one that is only here or was saved a moment ago, so a server that lost its last minutes (it came back from an older copy)
 *    cannot take the only copy of a solution away;
 *  - what is only on this device stays;
 *  - `fresh` are items that appeared on the device while the request was on its way: they are not judged by a list that was made before them.
 */
export function mergeHistory(local: readonly LocalHistoryItem[], page: HistoryPage, pending: Pending, fresh: ReadonlySet<string>, cap: number, now: number = Date.now()): LocalHistoryItem[] {
  // a "clear" that has not reached the account: its list still holds what the person has just cleared
  if (pending.clear) return [...local];

  const byId = new Map(local.map((x) => [x.id, x]));
  const onServer = new Set<string>();
  for (const s of page.items) {
    onServer.add(s.result.id);
    if (pending.del.has(s.result.id)) continue;
    byId.set(s.result.id, {
      id: s.result.id,
      createdAt: s.createdAt,
      favorite: pending.fav.has(s.result.id) ? (pending.fav.get(s.result.id) as boolean) : s.favorite,
      result: s.result,
      remote: 'seen',
    });
  }

  // the list is complete, or it stops at some date: older items were not asked about
  const last = page.items[page.items.length - 1];
  const cutoff = page.items.length >= page.total || !last ? null : last.createdAt;
  for (const x of local) {
    if (onServer.has(x.id) || fresh.has(x.id) || pending.del.has(x.id) || pending.fav.has(x.id)) continue;
    const settled = x.remote === 'seen' || !!x.hid || (x.remote === 'saved' && now - Date.parse(x.createdAt) > SAVED_GRACE_MS);
    if (!settled) continue;
    if (cutoff !== null && x.createdAt < cutoff) continue;
    byId.delete(x.id);
  }
  return capHistory([...byId.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)), cap);
}

// ── favourite textbooks ────────────────────────────────────────────────────────
/** The account's list is the truth; what the person added or removed and the account has not heard of yet is laid over it. */
export function mergeFavorites(remote: readonly string[], pending: ReadonlyMap<string, boolean>, cap: number): string[] {
  const added = [...pending].filter(([, v]) => v).map(([id]) => id);
  const kept = remote.filter((id) => pending.get(id) !== false && !added.includes(id));
  return [...added, ...kept].slice(0, cap);
}
