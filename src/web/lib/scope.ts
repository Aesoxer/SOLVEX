/**
 * Whose data this device is showing.
 *
 * One browser can be used by a guest and by several accounts. Each of them is a *scope*, and every per-person key (history, favourites, settings,
 * records, the outbox of changes waiting for the server) lives under its scope, so nothing of one person can be shown to — or sent as — another:
 *
 *   'g'        nobody is signed in. These keys keep the names they always had (`solvex.history.v1`), so nothing is lost on update.
 *   'u:<id>'   an account: the same keys under `solvex.u.<id>.` (`solvex.u.<id>.history.v1`).
 *
 * The last scope is remembered in `solvex.scope`, so the app opens with the right data at once, before the server has said who is signed in
 * (offline too). `public/boot.js` reads the same pointer and builds the same key names for the colours it applies before the first paint.
 *
 * A scope is never emptied because the server said "nobody is signed in": the session may have expired, or the server may have lost its database,
 * and then this is the only copy. A scope is emptied only when the person asks (sign-out, delete the account, "delete all data on this device").
 */
import { safeStorage } from './store.ts';

export type Scope = 'g' | `u:${string}`;
export const GUEST: Scope = 'g';

/** Where the active scope is written; never inside a scope. */
export const POINTER_KEY = 'solvex.scope';
/** Set while a sign-out made without a network has not reached the server yet (store/session.ts). Not anybody's data: nothing wipes it. */
export const PENDING_LOGOUT_KEY = 'solvex.logout.v1';
const INDEX_KEY = 'solvex.scopes';
/** How many accounts keep a (hidden) copy of their data on one device; the least recently used one is dropped first. */
export const MAX_ACCOUNT_SCOPES = 3;

const ID = /^[A-Za-z0-9_-]{1,64}$/;

export function parseScope(raw: unknown): Scope | null {
  if (raw === GUEST) return GUEST;
  return typeof raw === 'string' && raw.startsWith('u:') && ID.test(raw.slice(2)) ? (raw as Scope) : null;
}
export const accountScope = (userId: string): Scope | null => (ID.test(userId) ? `u:${userId}` : null);

/** `solvex.history.v1` → the key it has in this scope. */
export function keyFor(name: string, scope: Scope): string {
  return scope === GUEST ? name : name.replace(/^solvex\./, `solvex.u.${scope.slice(2)}.`);
}

function readPointer(): Scope {
  return parseScope(safeStorage.get(POINTER_KEY)) ?? GUEST;
}

let current: Scope = readPointer();
export const getScope = (): Scope => current;

type Listener = (next: Scope, prev: Scope) => void;
const listeners = new Set<Listener>();
/** Runs after the scope changed (the stores read their data again there). Returns the way to stop listening. */
export function onScopeChange(fn: Listener): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

function enter(next: Scope): void {
  const prev = current;
  current = next;
  for (const fn of listeners) fn(next, prev);
}

// ── which accounts have a copy here ────────────────────────────────────────────
function readIndex(): Record<string, number> {
  const raw = safeStorage.json<unknown>(INDEX_KEY, {});
  const out: Record<string, number> = {};
  if (raw && typeof raw === 'object') for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (parseScope(k) && k !== GUEST && typeof v === 'number') out[k] = v;
  return out;
}

/** The keys of one scope as they are in the storage right now. */
export function keysOf(scope: Scope): string[] {
  const out: string[] = [];
  try {
    const own = scope === GUEST ? null : `solvex.u.${scope.slice(2)}.`;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;
      if (own ? k.startsWith(own) : k.startsWith('solvex.') && !k.startsWith('solvex.u.') && k !== POINTER_KEY && k !== INDEX_KEY && k !== PENDING_LOGOUT_KEY) out.push(k);
    }
  } catch {
    /* storage blocked */
  }
  return out;
}

/** Removes everything of one scope from this device. The stores must be told to read again (`setScope` does it for a change; `reloadScope` for the same scope). */
export function wipeScope(scope: Scope): void {
  for (const k of keysOf(scope)) safeStorage.remove(k);
  if (scope !== GUEST) {
    const idx = readIndex();
    delete idx[scope];
    safeStorage.set(INDEX_KEY, JSON.stringify(idx));
  }
}

function touch(scope: Scope): void {
  if (scope === GUEST) return;
  const idx = readIndex();
  idx[scope] = Date.now();
  const old = Object.entries(idx)
    .filter(([k]) => k !== scope)
    .sort((a, b) => a[1] - b[1]);
  while (Object.keys(idx).length > MAX_ACCOUNT_SCOPES && old.length) {
    const [k] = old.shift() as [string, number];
    delete idx[k];
    for (const key of keysOf(k as Scope)) safeStorage.remove(key);
  }
  safeStorage.set(INDEX_KEY, JSON.stringify(idx));
}

/** Switches to another person's data. Returns false when it already was the active one. */
export function setScope(next: Scope): boolean {
  if (next === current) {
    touch(next);
    return false;
  }
  safeStorage.set(POINTER_KEY, next);
  touch(next);
  enter(next);
  return true;
}

/** Another tab of the app may have changed who is signed in; this tab follows. True when the scope changed. */
export function followPointer(): boolean {
  const p = readPointer();
  if (p === current) return false;
  enter(p);
  return true;
}

/** Tells the stores to read the active scope again (after it was emptied). */
export function reloadScope(): void {
  enter(current);
}

/** "Delete all data on this device": every scope goes, the guest's, the active account's and the hidden copies of the others. The pointer to the active one (and a sign-out still waiting for the server) stays. */
export function wipeAll(): void {
  try {
    const all: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('solvex.') && k !== POINTER_KEY && k !== PENDING_LOGOUT_KEY) all.push(k);
    }
    for (const k of all) safeStorage.remove(k);
  } catch {
    /* storage blocked */
  }
  reloadScope();
}

/** A storage of the active scope: the same calls as `safeStorage`, with the names of the keys as they are written in the code (`solvex.xxx`). */
export const mine = {
  get: (name: string): string | null => safeStorage.get(keyFor(name, current)),
  set: (name: string, value: string): boolean => safeStorage.set(keyFor(name, current), value),
  remove: (name: string): void => safeStorage.remove(keyFor(name, current)),
  json: <T>(name: string, fallback: T): T => safeStorage.json<T>(keyFor(name, current), fallback),
};

/**
 * Captures the scope now; the returned function says whether it is still the active one (for work that waits for the network). It also reads the pointer:
 * another tab may have changed who is signed in before this one has heard of it (a tab the phone has put to sleep), and then the session cookie that
 * requests would carry is already somebody else's.
 */
export function scopeGuard(): () => boolean {
  const at = current;
  return () => {
    if (current !== at) return false;
    const raw = safeStorage.get(POINTER_KEY);
    return raw === null || parseScope(raw) === at; // no pointer (never written, or storage is blocked): nothing says otherwise
  };
}

// ── the first start after the data was split by person ─────────────────────────
/** True while nothing has ever been written about whose data this is: a new device, or one that has not run this version yet. */
export const isUnmarked = (): boolean => safeStorage.get(POINTER_KEY) === null;
/** Writes down that what is here is the guest's. */
export function markGuest(): void {
  if (current === GUEST) safeStorage.set(POINTER_KEY, GUEST);
}
/**
 * Before the data was kept per person everything was under the plain names, and whoever was signed in saw it as theirs. At the first start after that,
 * if somebody is signed in, it is moved under their account: otherwise it would seem to vanish with the update.
 */
export function adoptGuestData(scope: Scope): void {
  if (scope === GUEST) return;
  for (const name of keysOf(GUEST)) {
    const value = safeStorage.get(name);
    const target = keyFor(name, scope);
    if (value === null || safeStorage.get(target) !== null) continue;
    if (safeStorage.set(target, value)) safeStorage.remove(name);
  }
}
