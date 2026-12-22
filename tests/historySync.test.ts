import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OUTBOX_CAP, SAVED_GRACE_MS, capHistory, enqueue, isOp, knownToAccount, mergeFavorites, mergeHistory, pendingOf } from '../src/web/lib/historySync.ts';
import type { LocalHistoryItem, Op } from '../src/web/lib/historySync.ts';
import type { HistoryItem, SolveResult } from '../src/shared/types.ts';

const NOW = Date.parse('2026-12-21T12:00:00Z');
const at = (minutesAgo: number): string => new Date(NOW - minutesAgo * 60_000).toISOString();
const result = (id: string, createdAt: string, text = `task ${id}`): SolveResult => ({ id, createdAt, task: { text }, variants: [{ steps: [] }] }) as unknown as SolveResult;
const local = (id: string, minutesAgo: number, extra: Partial<LocalHistoryItem> = {}): LocalHistoryItem => ({ id, createdAt: at(minutesAgo), favorite: false, result: result(id, at(minutesAgo)), ...extra });
const server = (id: string, minutesAgo: number, favorite = false): HistoryItem => ({ id, createdAt: at(minutesAgo), favorite, result: result(id, at(minutesAgo)) });
const none = pendingOf([]);
const ids = (l: LocalHistoryItem[]): string[] => l.map((x) => x.id);
const merge = (l: LocalHistoryItem[], items: HistoryItem[], total = items.length, pending = none, fresh: string[] = []): LocalHistoryItem[] => mergeHistory(l, { items, total }, pending, new Set(fresh), 100, NOW);

// ── the outbox ─────────────────────────────────────────────────────────────────
test('outbox: only the last word on one thing is kept', () => {
  let q: Op[] = [];
  q = enqueue(q, { k: 'fav', id: 'a', v: true });
  q = enqueue(q, { k: 'fav', id: 'b', v: true });
  q = enqueue(q, { k: 'fav', id: 'a', v: false });
  assert.deepEqual(q, [{ k: 'fav', id: 'b', v: true }, { k: 'fav', id: 'a', v: false }]);
  q = enqueue(q, { k: 'tb', id: 'a', v: true });
  assert.equal(q.length, 3, 'a textbook with the same id as a solution is another thing');
  q = enqueue(q, { k: 'del', id: 'a' });
  assert.deepEqual(q, [{ k: 'fav', id: 'b', v: true }, { k: 'tb', id: 'a', v: true }, { k: 'del', id: 'a' }], 'a deletion cancels what was said about that solution before');
});

test('outbox: nothing is merged across a "clear": a mark made before it decides what the clear keeps', () => {
  let q = enqueue([], { k: 'fav', id: 'a', v: true });
  q = enqueue(q, { k: 'clear', keepFav: true });
  q = enqueue(q, { k: 'fav', id: 'a', v: false });
  assert.deepEqual(q, [{ k: 'fav', id: 'a', v: true }, { k: 'clear', keepFav: true }, { k: 'fav', id: 'a', v: false }]);
  q = enqueue(q, { k: 'del', id: 'a' });
  assert.deepEqual(q, [{ k: 'fav', id: 'a', v: true }, { k: 'clear', keepFav: true }, { k: 'del', id: 'a' }], 'after the barrier a deletion still replaces the mark');
  q = enqueue(q, { k: 'clear', keepFav: false });
  assert.deepEqual(q.map((o) => o.k), ['fav', 'clear', 'del', 'clear'], 'a second clear after other changes keeps its place');
});

test('outbox: two "clear" in a row become the one that deletes more', () => {
  let q = enqueue([], { k: 'clear', keepFav: true });
  q = enqueue(q, { k: 'clear', keepFav: false });
  assert.deepEqual(q, [{ k: 'clear', keepFav: false }]);
  q = enqueue(q, { k: 'clear', keepFav: true });
  assert.deepEqual(q, [{ k: 'clear', keepFav: false }], 'a gentler clear after a full one does not undo it');
});

test('outbox: it cannot grow without limit, and the newest changes stay', () => {
  let q: Op[] = [];
  for (let i = 0; i < OUTBOX_CAP + 30; i++) q = enqueue(q, { k: 'del', id: `x${i}` });
  assert.equal(q.length, OUTBOX_CAP);
  assert.deepEqual(q[q.length - 1], { k: 'del', id: `x${OUTBOX_CAP + 29}` });
});

test('outbox: what comes back from the storage is checked, not trusted', () => {
  assert.equal(isOp({ k: 'fav', id: 'a', v: true }), true);
  assert.equal(isOp({ k: 'del', id: 'a' }), true);
  assert.equal(isOp({ k: 'clear', keepFav: false }), true);
  assert.equal(isOp({ k: 'tb', id: 'book', v: false }), true);
  for (const bad of [null, 5, 'x', {}, { k: 'fav', id: 'a' }, { k: 'fav', id: '', v: true }, { k: 'del' }, { k: 'del', id: 3 }, { k: 'clear' }, { k: 'rm', id: 'a' }, { k: 'del', id: 'x'.repeat(300) }]) assert.equal(isOp(bad), false, JSON.stringify(bad));
});

test('outbox: pendingOf reads the queue', () => {
  const p = pendingOf([{ k: 'fav', id: 'a', v: true }, { k: 'del', id: 'b' }, { k: 'tb', id: 'c', v: false }]);
  assert.equal(p.fav.get('a'), true);
  assert.equal(p.del.has('b'), true);
  assert.equal(p.tb.get('c'), false);
  assert.equal(p.clear, false);
  assert.equal(pendingOf([{ k: 'clear', keepFav: true }]).clear, true);
});

// ── the history ────────────────────────────────────────────────────────────────
test('history: the account\'s items come in, newest first, and are marked as known to the account', () => {
  const out = merge([local('b', 30)], [server('a', 10), server('c', 50)]);
  assert.deepEqual(ids(out), ['a', 'b', 'c']);
  assert.equal(out.find((x) => x.id === 'a')?.remote, 'seen');
  assert.equal(out.find((x) => x.id === 'b')?.remote, undefined, 'what is only on this device stays unmarked');
});

test('history: the account\'s favourite mark wins, both ways (it is how a change on another device arrives)', () => {
  assert.equal(merge([local('a', 10, { favorite: false, remote: 'seen' })], [server('a', 10, true)])[0]?.favorite, true);
  assert.equal(merge([local('a', 10, { favorite: true, remote: 'seen' })], [server('a', 10, false)])[0]?.favorite, false);
});

test('history: a change that has not reached the account yet is not undone by the account\'s list', () => {
  const pending = pendingOf([{ k: 'fav', id: 'a', v: true }]);
  assert.equal(merge([local('a', 10, { favorite: true, remote: 'seen' })], [server('a', 10, false)], 1, pending)[0]?.favorite, true);
  const del = pendingOf([{ k: 'del', id: 'a' }]);
  assert.deepEqual(ids(merge([], [server('a', 10), server('b', 20)], 2, del)), ['b'], 'deleted here a minute ago, still on the server: it does not come back');
});

test('history: while a "clear" waits, nothing is brought in', () => {
  const l = [local('x', 5)];
  assert.deepEqual(ids(merge(l, [server('a', 10)], 1, pendingOf([{ k: 'clear', keepFav: false }]))), ['x']);
});

test('history: an item that the account no longer lists is removed — but only one this device has seen there', () => {
  const l = [local('seen', 30, { remote: 'seen' }), local('legacy', 40, { hid: 'legacy' }), local('mine', 50), local('keep', 60, { remote: 'seen' })];
  const out = merge(l, [server('keep', 60)]);
  assert.deepEqual(ids(out).sort(), ['keep', 'mine'], 'deleted elsewhere: gone; never on the account: stays');
  assert.equal(knownToAccount(local('x', 1, { hid: 'x' })), true, 'an item written by an older version of the app counts as known');
});

test('history: a server that came back from an older copy cannot take away what was only just saved', () => {
  // solved 3 minutes ago, saved in the account at that moment ('saved'), the server lost the last minutes
  const out = merge([local('new', 3, { remote: 'saved' })], [server('old', 300)]);
  assert.deepEqual(ids(out).sort(), ['new', 'old']);
  // hours later the same item missing from a complete list does mean "deleted there"
  const later = merge([local('gone', (SAVED_GRACE_MS / 60_000) + 10, { remote: 'saved' })], [server('old', 900)]);
  assert.deepEqual(ids(later), ['old']);
});

test('history: an item that appeared on the device while the list was on its way is not judged by that list', () => {
  const out = merge([local('born', 1, { remote: 'seen' })], [server('old', 100)], 1, none, ['born']);
  assert.deepEqual(ids(out).sort(), ['born', 'old']);
});

test('history: a list that stops at some date says nothing about older items', () => {
  const l = [local('recent-gone', 5, { remote: 'seen' }), local('old-unknown', 900, { remote: 'seen' })];
  // the server has 5 items, sent the 2 newest (down to 60 minutes ago): 'recent-gone' is judged (newer than the cut), 'old-unknown' is not
  const out = merge(l, [server('n1', 1), server('n2', 60)], 5);
  assert.deepEqual(ids(out).sort(), ['n1', 'n2', 'old-unknown']);
});

test('history: an empty account list removes what was seen there (cleared on another device) and keeps what is only here', () => {
  const out = merge([local('seen', 10, { remote: 'seen' }), local('mine', 20)], []);
  assert.deepEqual(ids(out), ['mine']);
});

test('history: nothing is dropped from the account list itself, and the cap is kept (newest first)', () => {
  const many = Array.from({ length: 120 }, (_, i) => server(`s${i}`, i + 1));
  const out = mergeHistory([], { items: many, total: 120 }, none, new Set(), 100, NOW);
  assert.equal(out.length, 100);
  assert.equal(out[0]?.id, 's0');
  assert.equal(out[99]?.id, 's99');
});

test('history: over the cap, what the account has goes before what exists only here, favourites last, the newest never', () => {
  const l = [
    local('new', 1, { remote: 'saved' }),
    local('only-here', 2),
    local('fav-seen', 3, { remote: 'seen', favorite: true }),
    local('seen', 4, { remote: 'seen' }),
    local('old-only-here', 5),
  ];
  assert.deepEqual(ids(capHistory(l, 4)), ['new', 'only-here', 'fav-seen', 'old-only-here'], 'the account has "seen": it goes first');
  assert.deepEqual(ids(capHistory(l, 3)), ['new', 'only-here', 'fav-seen'], 'then the oldest that exists only here; the just-solved one stays although the account has it');
  assert.deepEqual(ids(capHistory(l, 2)), ['new', 'fav-seen'], 'favourites go last');
  assert.deepEqual(ids(capHistory(l, 1)), ['new']);
  assert.deepEqual(capHistory(l, 10), l);
});

// ── favourite textbooks ────────────────────────────────────────────────────────
test('favourites: the account\'s list is the truth', () => {
  assert.deepEqual(mergeFavorites(['a', 'b'], new Map(), 200), ['a', 'b']);
  assert.deepEqual(mergeFavorites([], new Map(), 200), [], 'removed on another device: removed here');
});

test('favourites: what was changed here and has not been sent yet is laid over the account\'s list', () => {
  assert.deepEqual(mergeFavorites(['a', 'b'], new Map([['c', true]]), 200), ['c', 'a', 'b']);
  assert.deepEqual(mergeFavorites(['a', 'b'], new Map([['a', false]]), 200), ['b']);
  assert.deepEqual(mergeFavorites(['a'], new Map([['a', true]]), 200), ['a'], 'no duplicate when the account already has it');
});

test('favourites: the cap is kept', () => {
  assert.equal(mergeFavorites(Array.from({ length: 300 }, (_, i) => `b${i}`), new Map(), 200).length, 200);
});
