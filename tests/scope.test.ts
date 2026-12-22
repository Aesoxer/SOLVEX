import { test } from 'node:test';
import assert from 'node:assert/strict';

/** localStorage as a browser has it: the same calls, kept in a Map. */
class FakeStorage {
  private m = new Map<string, string>();
  get length(): number {
    return this.m.size;
  }
  key(i: number): string | null {
    return [...this.m.keys()][i] ?? null;
  }
  getItem(k: string): string | null {
    return this.m.has(k) ? (this.m.get(k) as string) : null;
  }
  setItem(k: string, v: string): void {
    this.m.set(k, String(v));
  }
  removeItem(k: string): void {
    this.m.delete(k);
  }
  keys(): string[] {
    return [...this.m.keys()].sort();
  }
}

const A = '3f2b8c1e-aaaa-4bbb-8ccc-111111111111';
const B = '9d7e6a5b-bbbb-4ccc-8ddd-222222222222';
const C = '5a5a5a5a-cccc-4ddd-8eee-333333333333';
const D = '7c7c7c7c-dddd-4eee-8fff-444444444444';

let n = 0;
/** A fresh copy of the module over a storage that already holds `seed` (the module reads the pointer once, when it is loaded). */
async function load(seed: Record<string, string> = {}) {
  const ls = new FakeStorage();
  for (const [k, v] of Object.entries(seed)) ls.setItem(k, v);
  (globalThis as { localStorage?: unknown }).localStorage = ls;
  const mod = await import(`../src/web/lib/scope.ts?case=${++n}`);
  return { ls, ...(mod as typeof import('../src/web/lib/scope.ts')) };
}

test('scope: a name is the same for the guest and gets the account\'s prefix for an account', async () => {
  const s = await load();
  assert.equal(s.keyFor('solvex.history.v1', 'g'), 'solvex.history.v1');
  assert.equal(s.keyFor('solvex.history.v1', `u:${A}`), `solvex.u.${A}.history.v1`);
  assert.equal(s.keyFor('solvex.snake.best.classic', `u:${A}`), `solvex.u.${A}.snake.best.classic`);
});

test('scope: only well-formed scopes are accepted', async () => {
  const s = await load();
  assert.equal(s.parseScope('g'), 'g');
  assert.equal(s.parseScope(`u:${A}`), `u:${A}`);
  for (const bad of ['', 'guest', 'u:', 'u:a b', 'u:../x', 'u:a.b', `u:${'x'.repeat(65)}`, 'U:abc', null, undefined, 7, {}]) assert.equal(s.parseScope(bad), null, String(bad));
  assert.equal(s.accountScope(A), `u:${A}`);
  assert.equal(s.accountScope('a.b'), null);
  assert.equal(s.accountScope(''), null);
});

test('scope: the app opens as the person it showed last time; a broken pointer means the guest', async () => {
  assert.equal((await load({ 'solvex.scope': `u:${A}` })).getScope(), `u:${A}`);
  assert.equal((await load({ 'solvex.scope': 'u:../../etc' })).getScope(), 'g');
  assert.equal((await load({ 'solvex.scope': 'nonsense' })).getScope(), 'g');
  assert.equal((await load()).getScope(), 'g');
});

test('scope: one person\'s data is not visible to another and comes back when they return', async () => {
  const s = await load();
  s.mine.set('solvex.history.v1', '["guest"]');
  assert.equal(s.setScope(`u:${A}`), true);
  assert.equal(s.mine.get('solvex.history.v1'), null, 'the account starts empty, it does not inherit the guest\'s data');
  s.mine.set('solvex.history.v1', '["a"]');
  s.setScope(`u:${B}`);
  assert.equal(s.mine.get('solvex.history.v1'), null, 'another account does not see the first one\'s data');
  s.mine.set('solvex.history.v1', '["b"]');
  s.setScope(`u:${A}`);
  assert.equal(s.mine.get('solvex.history.v1'), '["a"]');
  s.setScope('g');
  assert.equal(s.mine.get('solvex.history.v1'), '["guest"]');
  assert.equal(s.ls.getItem(`solvex.u.${B}.history.v1`), '["b"]');
});

test('scope: switching tells the listeners, once, and says nothing when nothing changed', async () => {
  const s = await load();
  const seen: string[] = [];
  const off = s.onScopeChange((next, prev) => seen.push(`${prev}>${next}`));
  assert.equal(s.setScope('g'), false);
  assert.equal(s.setScope(`u:${A}`), true);
  assert.equal(s.setScope(`u:${A}`), false);
  s.setScope('g');
  off();
  s.setScope(`u:${B}`);
  assert.deepEqual(seen, [`g>u:${A}`, `u:${A}>g`]);
  assert.equal(s.ls.getItem('solvex.scope'), `u:${B}`, 'the pointer follows, listeners or not');
});

test('scope: a wipe takes one scope only; the guest\'s wipe leaves accounts and the control keys alone', async () => {
  const s = await load();
  s.mine.set('solvex.history.v1', 'g1');
  s.mine.set('solvex.snake.pad', '1');
  s.setScope(`u:${A}`);
  s.mine.set('solvex.history.v1', 'a1');
  s.mine.set('solvex.boot', '{}');
  s.setScope(`u:${B}`);
  s.mine.set('solvex.history.v1', 'b1');

  s.wipeScope(`u:${A}`);
  assert.equal(s.ls.getItem(`solvex.u.${A}.history.v1`), null);
  assert.equal(s.ls.getItem(`solvex.u.${A}.boot`), null);
  assert.equal(s.ls.getItem(`solvex.u.${B}.history.v1`), 'b1');
  assert.equal(s.ls.getItem('solvex.history.v1'), 'g1');

  s.wipeScope('g');
  assert.equal(s.ls.getItem('solvex.history.v1'), null);
  assert.equal(s.ls.getItem('solvex.snake.pad'), null);
  assert.equal(s.ls.getItem(`solvex.u.${B}.history.v1`), 'b1', 'the guest\'s wipe does not reach an account');
  assert.equal(s.ls.getItem('solvex.scope'), `u:${B}`, 'the pointer is not data of any scope');
});

test('scope: a sign-out still waiting for the server is not data of any scope and survives every wipe', async () => {
  const s = await load({ 'solvex.logout.v1': '1', 'solvex.history.v1': 'g' });
  assert.equal(s.PENDING_LOGOUT_KEY, 'solvex.logout.v1');
  assert.ok(!s.keysOf('g').includes('solvex.logout.v1'));
  s.wipeScope('g');
  assert.equal(s.ls.getItem('solvex.logout.v1'), '1');
  s.wipeAll();
  assert.equal(s.ls.getItem('solvex.logout.v1'), '1', 'the server still has to hear about that sign-out');
  assert.equal(s.ls.getItem('solvex.history.v1'), null);
});

test('scope: keys of other apps on the same origin are never touched', async () => {
  const s = await load({ 'other.app.history': 'keep', 'solvexish': 'keep', 'solvex.history.v1': 'x' });
  s.wipeScope('g');
  s.wipeAll();
  assert.equal(s.ls.getItem('other.app.history'), 'keep');
  assert.equal(s.ls.getItem('solvexish'), 'keep');
});

test('scope: "delete all data" removes the guest\'s data and every account\'s, and keeps only the pointer', async () => {
  const s = await load();
  s.mine.set('solvex.history.v1', 'g');
  s.setScope(`u:${A}`);
  s.mine.set('solvex.history.v1', 'a');
  s.setScope(`u:${B}`);
  s.mine.set('solvex.history.v1', 'b');
  let reloads = 0;
  s.onScopeChange(() => reloads++);
  s.wipeAll();
  assert.deepEqual(s.ls.keys(), ['solvex.scope']);
  assert.equal(s.getScope(), `u:${B}`);
  assert.equal(reloads, 1, 'the stores are told to read their (empty) data again');
});

test('scope: only the last few accounts keep a hidden copy on the device; the one in use never goes', async () => {
  const s = await load();
  for (const id of [A, B, C]) {
    s.setScope(`u:${id}`);
    s.mine.set('solvex.history.v1', id);
  }
  assert.equal(s.ls.getItem(`solvex.u.${A}.history.v1`), A, 'three accounts fit');
  s.setScope(`u:${D}`);
  s.mine.set('solvex.history.v1', D);
  assert.equal(s.ls.getItem(`solvex.u.${A}.history.v1`), null, 'the least recently used account went');
  for (const id of [B, C, D]) assert.equal(s.ls.getItem(`solvex.u.${id}.history.v1`), id);
  // a signed-out guest's data is not counted and never evicted
  s.setScope('g');
  s.mine.set('solvex.history.v1', 'guest');
  s.setScope(`u:${A}`);
  assert.equal(s.ls.getItem('solvex.history.v1'), 'guest');
  assert.equal(s.ls.getItem(`solvex.u.${B}.history.v1`), null, 'B was the oldest now');
});

test('scope: another tab changing the person is followed', async () => {
  const s = await load();
  const seen: string[] = [];
  s.onScopeChange((next) => seen.push(next));
  assert.equal(s.followPointer(), false);
  s.ls.setItem('solvex.scope', `u:${A}`); // what another tab writes
  assert.equal(s.followPointer(), true);
  assert.equal(s.getScope(), `u:${A}`);
  assert.equal(s.followPointer(), false);
  s.ls.setItem('solvex.scope', 'garbage');
  assert.equal(s.followPointer(), true, 'a broken pointer means the guest');
  assert.equal(s.getScope(), 'g');
  assert.deepEqual(seen, [`u:${A}`, 'g']);
});

test('scope: work that waits for the network can ask whether it is still for the same person', async () => {
  const s = await load();
  const same = s.scopeGuard();
  assert.equal(same(), true);
  s.setScope(`u:${A}`);
  assert.equal(same(), false);
  s.setScope('g');
  assert.equal(same(), true, 'back as the same person');
});

test('scope: the guard also sees a change another tab made that this one has not heard of yet', async () => {
  const s = await load();
  s.setScope(`u:${A}`);
  const same = s.scopeGuard();
  s.ls.setItem('solvex.scope', `u:${B}`); // written by another tab; followPointer() was not called here
  assert.equal(same(), false);
  s.ls.setItem('solvex.scope', `u:${A}`);
  assert.equal(same(), true);
});

test('scope: at the first start after the split, a signed-in person takes over what is under the plain names', async () => {
  const s = await load({ 'solvex.history.v1': 'h', 'solvex.settings.v1': 's', 'solvex.boot': 'b', 'solvex.scopes': '{}', 'other.key': 'x' });
  assert.equal(s.isUnmarked(), true);
  s.adoptGuestData(`u:${A}`);
  assert.equal(s.ls.getItem(`solvex.u.${A}.history.v1`), 'h');
  assert.equal(s.ls.getItem(`solvex.u.${A}.settings.v1`), 's');
  assert.equal(s.ls.getItem(`solvex.u.${A}.boot`), 'b');
  assert.equal(s.ls.getItem('solvex.history.v1'), null, 'moved, not copied');
  assert.equal(s.ls.getItem('other.key'), 'x');
  s.setScope(`u:${A}`);
  assert.equal(s.isUnmarked(), false);
});

test('scope: adopting never overwrites what the account already has here, and a guest start is written down', async () => {
  const s = await load({ 'solvex.history.v1': 'guest', [`solvex.u.${A}.history.v1`]: 'mine' });
  s.adoptGuestData(`u:${A}`);
  assert.equal(s.ls.getItem(`solvex.u.${A}.history.v1`), 'mine');
  assert.equal(s.ls.getItem('solvex.history.v1'), 'guest');
  s.markGuest();
  assert.equal(s.ls.getItem('solvex.scope'), 'g');
  assert.equal(s.isUnmarked(), false);
});

test('scope: a broken index or a blocked storage never throws', async () => {
  const s = await load({ 'solvex.scopes': '{not json' });
  s.setScope(`u:${A}`);
  s.mine.set('solvex.history.v1', 'x');
  assert.equal(s.mine.get('solvex.history.v1'), 'x');
  // a storage that refuses everything (private mode)
  (globalThis as { localStorage?: unknown }).localStorage = {
    get length(): number {
      throw new Error('blocked');
    },
    key: () => {
      throw new Error('blocked');
    },
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('blocked');
    },
    removeItem: () => {
      throw new Error('blocked');
    },
  };
  assert.equal(s.mine.get('solvex.history.v1'), null);
  assert.equal(s.mine.set('solvex.history.v1', 'y'), false);
  assert.doesNotThrow(() => s.wipeScope(`u:${A}`));
  assert.doesNotThrow(() => s.wipeAll());
  assert.deepEqual(s.keysOf('g'), []);
});

test('scope: no key the app writes is called like a scope\'s prefix, so the guest\'s keys and an account\'s can never meet', async () => {
  const { readdirSync, readFileSync, statSync } = await import('node:fs');
  const { join } = await import('node:path');
  const root = new URL('../src/web', import.meta.url).pathname;
  const found = new Set<string>();
  const walk = (dir: string): void => {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.tsx?$/.test(f) && p !== join(root, 'lib', 'scope.ts')) for (const m of readFileSync(p, 'utf8').matchAll(/['"`](solvex\.[A-Za-z0-9_.${}]+)['"`]/g)) found.add(m[1] as string);
    }
  };
  walk(root);
  assert.ok(found.size > 8, `expected to find the keys the app uses, found ${[...found].join(', ')}`);
  for (const k of found) {
    assert.ok(!k.startsWith('solvex.u.'), `${k} would be read as an account's key`);
    assert.ok(k !== 'solvex.scope' && k !== 'solvex.scopes', `${k} is the pointer or the index of the scopes`);
  }
});
