/**
 * The copy of the database outside the server (src/server/storage.ts), against a stand-in for Cloudflare KV (tests/kvMock.ts) and real SQLite
 * files. Time is a fake clock, so a wait of a minute costs nothing. What these tests prove is how the code behaves against Cloudflare's
 * documented API; that Cloudflare itself accepts these requests is proven only by a run against a real account.
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { gzipSync } from 'node:zlib';
import { loadConfig } from '../src/server/config.ts';
import { SCHEMA_VERSION, openDb } from '../src/server/db.ts';
import type { Db } from '../src/server/db.ts';
import { createLogger } from '../src/server/logger.ts';
import { StoreError, cloudflareKvStore, createStorage, decide, fileStore, resolveKvNamespace } from '../src/server/storage.ts';
import type { Manifest, Storage } from '../src/server/storage.ts';
import { kvEnv, startKvMock } from './kvMock.ts';
import type { KvMock } from './kvMock.ts';

// ── helpers ──────────────────────────────────────────────────────────────────

function clockAt(iso = '2026-12-20T10:00:00Z') {
  const c = { t: Date.parse(iso) };
  return { now: (): number => c.t, sleep: async (ms: number): Promise<void> => void (c.t += ms), advance: (ms: number): void => void (c.t += ms), at: (): string => new Date(c.t).toISOString() };
}
type Clock = ReturnType<typeof clockAt>;

interface Run {
  storage: Storage;
  db: Db;
  dir: string;
  dbPath: string;
  logs: string[];
  restarts: string[];
  /** what the server does after prepare(): the database is opened (a new one when the disk has none) and watched */
  stop(): void;
}

async function start(t: TestContext, kv: KvMock, o: { dir?: string; clock?: Clock; env?: Record<string, string>; sleep?: (ms: number) => Promise<void>; real?: boolean; beforePrepare?: (dbPath: string) => void } = {}): Promise<Run> {
  const dir = o.dir ?? mkdtempSync(join(tmpdir(), 'solvex-st-'));
  const dbPath = join(dir, 'solvex.sqlite');
  const clock = o.clock ?? clockAt();
  const logs: string[] = [];
  const restarts: string[] = [];
  o.beforePrepare?.(dbPath);
  const config = loadConfig({ ...kvEnv(kv), ...o.env }, { dbPath, logLevel: 'silent' });
  const storage = createStorage(config, {
    log: createLogger('debug', (line) => logs.push(line)),
    ...(o.real ? {} : { now: clock.now, sleep: o.sleep ?? clock.sleep }),
    onRestartNeeded: (why) => restarts.push(why),
    autoStart: false,
  });
  await storage.prepare();
  const db = openDb(dbPath);
  storage.attach(db);
  const run: Run = {
    storage, db, dir, dbPath, logs, restarts,
    stop: () => {
      storage.close();
      try {
        db.close();
      } catch {
        /* closed */
      }
    },
  };
  t.after(() => run.stop());
  return run;
}

const setMeta = (db: Db, k: string, v: string): void => void db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v);
const getMeta = (db: Db | DatabaseSync, k: string): string | undefined => (db.prepare('SELECT value FROM meta WHERE key = ?').get(k) as { value: string } | undefined)?.value;
const manifestOf = (kv: KvMock): Manifest => JSON.parse(kv.get('solvex:manifest') as string) as Manifest;
const chunkKeys = (kv: KvMock): string[] => kv.keys().filter((k) => k.startsWith('solvex:g:'));
const gensOf = (kv: KvMock): string[] => [...new Set(chunkKeys(kv).map((k) => k.split(':')[2] as string))].sort();

/** the usual first step of a test: the mock, closed at the end */
async function mock(t: TestContext, o: Parameters<typeof startKvMock>[0] = {}): Promise<KvMock> {
  const kv = await startKvMock(o);
  t.after(() => kv.close());
  return kv;
}

/** one change, then enough time for a copy to be due, then the round the timer would make */
async function changeAndTick(r: Run, clock: Clock, k: string, v: string, ms = 10_000): Promise<void> {
  setMeta(r.db, k, v);
  clock.advance(ms);
  await r.storage.tick();
}

// ── what a start does ────────────────────────────────────────────────────────

test('decide: what a start does with the disk and with the copy', () => {
  const copy = { gen: 'abcd1234', chunks: 1, bytes: 10, rawBytes: 20, sha256: '0'.repeat(64), at: '2026-12-20T10:00:00.000Z', seq: 3 };
  const remote = (over: Partial<Manifest> = {}): Manifest => ({ v: 1, lineage: 'life-one-aaaa', seq: 3, current: copy, prev: null, instance: 'run1', clean: true, schema: SCHEMA_VERSION, writes: { day: '2026-12-20', n: 2 }, ...over });
  const local = (over: Partial<{ lineage: string | null; seq: number; schema: number }> = {}) => ({ lineage: 'life-one-aaaa' as string | null, seq: 3, schema: SCHEMA_VERSION, ...over });

  assert.deepEqual(decide(null, null, 'stop'), { action: 'fresh' });
  assert.deepEqual(decide(local(), null, 'stop'), { action: 'adopt-local' }, 'a disk with data and no copy: the disk becomes the first copy');
  assert.deepEqual(decide(null, remote(), 'stop'), { action: 'restore' }, 'an empty disk: the copy is put back');
  assert.deepEqual(decide(local(), remote(), 'stop'), { action: 'keep-local' }, 'the same life, equally new: the disk stays');
  assert.deepEqual(decide(local({ seq: 9 }), remote(), 'stop'), { action: 'keep-local' }, 'the same life, the disk is newer: the disk stays');

  const older = decide(local({ seq: 2 }), remote(), 'stop');
  assert.equal(older.action, 'conflict');
  assert.match((older as { why: string }).why, /новее/, 'the copy is newer than the disk: never overwritten silently');
  for (const other of [local({ lineage: 'another-life-b' }), local({ lineage: null })]) {
    const d = decide(other, remote(), 'stop');
    assert.equal(d.action, 'conflict');
    assert.match((d as { why: string }).why, /разное происхождение/);
    assert.deepEqual(decide(other, remote(), 'remote'), { action: 'restore' }, 'the owner says: the copy wins');
    assert.deepEqual(decide(other, remote(), 'local'), { action: 'adopt-local' }, 'the owner says: the disk wins');
  }
  assert.equal(decide(local({ schema: SCHEMA_VERSION + 1 }), remote(), 'remote').action, 'conflict', 'a database of a newer build is never replaced or used by an older one, whatever the policy says');
});

// ── the places ───────────────────────────────────────────────────────────────

test('the Cloudflare adapter: values, a missing key, and what an error says', async (t) => {
  const kv = await mock(t);
  const store = cloudflareKvStore({ apiBase: kv.url, accountId: kv.accountId, namespaceId: kv.namespaceId as string, token: kv.token, prefix: 'p:' });
  assert.equal(await store.get('a'), null, 'a key that is not there is null, not an error');
  await store.put('a', 'значение / with spaces & symbols?');
  assert.equal(await store.get('a'), 'значение / with spaces & symbols?');
  assert.deepEqual(kv.keys(), ['p:a'], 'the prefix is part of the key');
  await store.delete('a');
  await store.delete('a');
  assert.equal(await store.get('a'), null, 'deleting twice is not an error');

  const bad = cloudflareKvStore({ apiBase: kv.url, accountId: kv.accountId, namespaceId: kv.namespaceId as string, token: 'cfut_wrong_token_value_000000000' });
  const auth = (await bad.get('a').catch((e: unknown) => e)) as StoreError;
  assert.ok(auth instanceof StoreError);
  assert.equal(auth.kind, 'auth');
  assert.match(auth.message, /Workers KV Storage: Edit/, 'it says which permission the token needs');
  assert.ok(!auth.message.includes('cfut_wrong'), 'the token is never part of a message');

  kv.failNext(1, 429, 'PUT');
  const rate = (await store.put('b', '1').catch((e: unknown) => e)) as StoreError;
  assert.equal(rate.kind, 'rate');
  assert.equal(rate.transient, true);
  kv.failNext(1, 500, 'PUT');
  assert.equal(((await store.put('b', '1').catch((e: unknown) => e)) as StoreError).kind, 'server');

  // a namespace that does not exist: reading says "no key" (that is all a 404 on a value says), writing says what is wrong
  const lost = cloudflareKvStore({ apiBase: kv.url, accountId: kv.accountId, namespaceId: 'f'.repeat(32), token: kv.token });
  assert.equal(await lost.get('x'), null);
  const cfg = (await lost.put('x', '1').catch((e: unknown) => e)) as StoreError;
  assert.equal(cfg.kind, 'config');
  assert.match(cfg.message, /STORAGE_KV_NAMESPACE_ID/);

  const gone = await startKvMock();
  const deadUrl = gone.url;
  await gone.close();
  const net = (await cloudflareKvStore({ apiBase: deadUrl, accountId: 'a', namespaceId: 'b', token: 't', timeoutMs: 2000 }).get('a').catch((e: unknown) => e)) as StoreError;
  assert.equal(net.kind, 'network');
  assert.equal(net.transient, true);
});

test('the folder store: values, a missing key, whole files', async () => {
  const store = fileStore(join(mkdtempSync(join(tmpdir(), 'solvex-fs-')), 'copy'));
  assert.equal(await store.get('solvex:manifest'), null);
  await store.put('solvex:manifest', '{"a":1}');
  assert.equal(await store.get('solvex:manifest'), '{"a":1}');
  await store.put('solvex:manifest', '{"a":2}');
  assert.equal(await store.get('solvex:manifest'), '{"a":2}');
  await store.delete('solvex:manifest');
  assert.equal(await store.get('solvex:manifest'), null);
});

test('the namespace is found by its title, and made when there is none', async (t) => {
  const kv = await mock(t, { namespaceId: null });
  const base = { apiBase: kv.url, accountId: kv.accountId, token: kv.token, title: 'solvex-data' };
  const id = await resolveKvNamespace(base);
  assert.match(id, /^[0-9a-f]{32}$/);
  assert.equal(kv.stats.creates, 1);
  assert.equal(await resolveKvNamespace(base), id, 'the second time it is found, not made again');
  assert.equal(kv.stats.creates, 1);
  const other = await resolveKvNamespace({ ...base, title: 'another' });
  assert.notEqual(other, id);
  const bad = (await resolveKvNamespace({ ...base, token: 'cfut_nope_nope_nope_nope_nope_000' }).catch((e: unknown) => e)) as StoreError;
  assert.equal(bad.kind, 'auth');
  assert.match(bad.message, /Workers KV Storage: Edit/);
});

// ── the round trip ───────────────────────────────────────────────────────────

test('a copy made while running is put back on an empty disk, and the manifest says who holds what', async (t) => {
  const kv = await mock(t);
  const clock = clockAt();
  const a = await start(t, kv, { clock });
  assert.equal(a.storage.status().restored, 'fresh');
  assert.equal(a.storage.durable(), true);
  assert.equal(a.storage.blocked(), false);
  assert.equal(a.storage.status().pending, false, 'what the start itself wrote is not "a change to save"');

  setMeta(a.db, 'hello', 'мир');
  assert.equal(a.storage.status().pending, true);
  clock.advance(10_000);
  await a.storage.tick();
  assert.equal(chunkKeys(kv).length, 1);
  const m1 = manifestOf(kv);
  assert.equal(m1.seq, 1);
  assert.equal(m1.clean, false, 'a run that is still going says so');
  assert.equal(m1.schema, SCHEMA_VERSION);
  assert.equal(m1.prev, null);
  assert.equal(a.storage.status().pending, false);
  assert.equal(a.storage.status().snapshots, 1);

  setMeta(a.db, 'late', 'yes');
  await a.storage.flush();
  const m2 = manifestOf(kv);
  assert.equal(m2.clean, true, 'told to stop: everything is handed over');
  assert.equal(m2.seq, 2);
  assert.equal(m2.prev?.gen, m1.current.gen, 'the copy before is kept');

  const b = await start(t, kv, { clock });
  assert.equal(b.storage.status().restored, 'restored');
  assert.match(b.storage.status().note ?? '', /восстановлены/);
  assert.equal(getMeta(b.db, 'hello'), 'мир');
  assert.equal(getMeta(b.db, 'late'), 'yes', 'what was saved at the stop is there');
  assert.equal(b.db.prepare('PRAGMA quick_check').get()?.['quick_check'], 'ok');
  assert.equal(b.storage.status().pending, false);
});

test('a database of several megabytes goes in several parts and comes back whole', async (t) => {
  const kv = await mock(t);
  const clock = clockAt();
  const a = await start(t, kv, { clock });
  const values: string[] = [];
  for (let i = 0; i < 5; i++) {
    const v = randomBytes(1_000_000).toString('base64');
    values.push(v);
    setMeta(a.db, `big${i}`, v);
  }
  clock.advance(10_000);
  await a.storage.tick();
  const m = manifestOf(kv);
  assert.ok(m.current.chunks >= 2, `chunks: ${m.current.chunks}`);
  assert.equal(chunkKeys(kv).length, m.current.chunks);
  await a.storage.flush();
  const b = await start(t, kv, { clock });
  for (let i = 0; i < 5; i++) assert.equal(getMeta(b.db, `big${i}`), values[i]);
});

test('only the current copy and the one before it are kept', async (t) => {
  const kv = await mock(t);
  const clock = clockAt();
  const a = await start(t, kv, { clock });
  const seen: string[] = [];
  for (let i = 1; i <= 5; i++) {
    await changeAndTick(a, clock, 'n', String(i));
    seen.push(manifestOf(kv).current.gen);
  }
  assert.equal(new Set(seen).size, 5);
  assert.deepEqual(gensOf(kv), [seen[3] as string, seen[4] as string].sort(), 'the three older copies were deleted');
  const m = manifestOf(kv);
  assert.equal(m.prev?.gen, seen[3]);
});

test('a damaged newest copy falls back to the one before it; two damaged copies never become a fresh start', async (t) => {
  const kv = await mock(t);
  const clock = clockAt();
  const a = await start(t, kv, { clock });
  await changeAndTick(a, clock, 'first', '1');
  await changeAndTick(a, clock, 'second', '2');
  await a.storage.flush();
  const m = manifestOf(kv);
  kv.corrupt(new RegExp(`:g:${m.current.gen}:`), (v) => `${v.slice(0, 40)}AAAA${v.slice(44)}`);

  const b = await start(t, kv, { clock });
  assert.equal(b.storage.blocked(), false);
  assert.equal(b.storage.status().restored, 'restored');
  assert.equal(getMeta(b.db, 'first'), '1', 'the copy before the damaged one');
  assert.match(b.logs.join('\n'), /a copy could not be used/);

  kv.corrupt(new RegExp(`:g:${m.prev?.gen}:`), (v) => `${v.slice(0, 40)}AAAA${v.slice(44)}`);
  const c = await start(t, kv, { clock });
  assert.equal(c.storage.blocked(), true, 'nothing to restore from: the server does not pretend that there was no data');
  assert.equal(c.storage.status().restored, 'failed');
  assert.equal(c.storage.status().state, 'error');
  assert.equal(c.storage.durable(), false);
  assert.equal(c.storage.status().mode, 'durable', 'it is configured, only broken: the panel must not say "no storage"');
  c.storage.close();
  await assert.rejects(c.storage.snapshotNow(), /копию|Копию/);
  assert.equal(manifestOf(kv).current.gen, m.current.gen, 'and nothing was written over the copies');
});

test('a copy that is not what was written is refused (checksum)', async (t) => {
  const kv = await mock(t);
  const clock = clockAt();
  const a = await start(t, kv, { clock });
  await changeAndTick(a, clock, 'x', '1');
  await a.storage.flush();
  kv.corrupt(/:g:/, () => gzipSync(Buffer.from('this is some other file entirely')).toString('base64'));
  const b = await start(t, kv, { clock });
  assert.equal(b.storage.blocked(), true);
  assert.match(b.storage.status().lastError ?? '', /контрольной суммы/);
});

test('a copy made by a newer build is not put on the disk of an older one', async (t) => {
  const kv = await mock(t);
  const clock = clockAt();
  const a = await start(t, kv, { clock });
  a.db.prepare('INSERT INTO schema_version (version) VALUES (?)').run(SCHEMA_VERSION + 5);
  await changeAndTick(a, clock, 'x', '1');
  await a.storage.flush();
  const b = await start(t, kv, { clock });
  assert.equal(b.storage.blocked(), true);
  assert.match(b.storage.status().lastError ?? '', /более новой версией/);
});

// ── when the copy cannot be read ─────────────────────────────────────────────

test('a storage that cannot be read at start blocks writing, and a start never goes on "fresh" over a copy it could not see', async (t) => {
  const kv = await mock(t);
  const clock = clockAt();
  kv.down = true;
  const a = await start(t, kv, { clock });
  assert.equal(a.storage.blocked(), true);
  assert.equal(a.storage.status().state, 'error');
  assert.equal(a.storage.status().restored, 'failed');
  assert.match(a.storage.status().lastError ?? '', /503/);
  assert.equal(a.storage.durable(), false);
  setMeta(a.db, 'nobody-should-count-on-this', 'x');
  clock.advance(10_000);
  await a.storage.tick();
  assert.equal(kv.stats.writes, 0, 'nothing is written while the copy is unreadable');

  // it heals, and there was no copy: the start becomes an ordinary fresh one
  kv.down = false;
  clock.advance(61_000);
  await a.storage.tick();
  assert.equal(a.storage.blocked(), false);
  assert.equal(a.storage.status().restored, 'fresh');
  assert.equal(a.storage.durable(), true);
  assert.equal(a.restarts.length, 0);
});

test('a storage that heals after a blocked start and holds a copy makes the server restart to pick it up', async (t) => {
  const kv = await mock(t);
  const clock = clockAt();
  const first = await start(t, kv, { clock });
  await changeAndTick(first, clock, 'precious', 'data');
  await first.storage.flush();

  kv.down = true;
  const b = await start(t, kv, { clock });
  assert.equal(b.storage.blocked(), true);
  kv.down = false;
  clock.advance(61_000);
  await b.storage.tick();
  assert.equal(b.restarts.length, 1, 'a throwaway database is open: only a fresh start can put the copy back');
  assert.match(b.restarts[0] as string, /перезапуск/);
  assert.equal(b.storage.blocked(), true, 'and until then nothing is accepted');
  clock.advance(61_000);
  await b.storage.tick();
  assert.equal(b.restarts.length, 1, 'asked once');
});

test('a wrong token or a wrong namespace is reported as what it is, and the token is nowhere in what is reported', async (t) => {
  const kv = await mock(t, { token: 'cfut_test_aaaaaaaaaaaaaaaaaaaaaaaaaa' });
  const secret = 'cfut_test_bbbbbbbbbbbbbbbbbbbbbbbbbb';
  const a = await start(t, kv, { env: { STORAGE_KV_API_TOKEN: secret } });
  assert.equal(a.storage.blocked(), true);
  const st = JSON.stringify(a.storage.status());
  assert.match(st, /Workers KV Storage: Edit/);
  assert.ok(!st.includes(secret) && !a.logs.join('\n').includes(secret), 'the token is in no status line and in no log line');

  const kv2 = await mock(t);
  const b = await start(t, kv2, { env: { STORAGE_KV_NAMESPACE_ID: 'c'.repeat(32) } });
  assert.equal(b.storage.blocked(), true, 'a wrong namespace is found out by the probe write, not mistaken for "no copy yet"');
  assert.match(b.storage.status().lastError ?? '', /STORAGE_KV_NAMESPACE_ID/);
});

test('asked for but incomplete: nothing is called, the owner is told what is missing, nothing is blocked', async (t) => {
  const kv = await mock(t);
  const r = await start(t, kv, { env: { CLOUDFLARE_ACCOUNT_ID: '', STORAGE_KV_API_TOKEN: '' } });
  assert.equal(r.storage.wanted, true);
  assert.equal(kv.calls.length, 0);
  assert.equal(r.storage.blocked(), false);
  assert.equal(r.storage.durable(), false);
  const s = r.storage.status();
  assert.equal(s.mode, 'ephemeral');
  assert.equal(s.state, 'warn');
  assert.match(s.note ?? '', /CLOUDFLARE_ACCOUNT_ID/);
  assert.match(s.note ?? '', /STORAGE_KV_API_TOKEN/);
  await assert.rejects(r.storage.snapshotNow(), /не настроена/);
  await r.storage.tick();
  await r.storage.flush();
});

test('the namespace is made once by its title when no id was given, and the next start finds it', async (t) => {
  const kv = await mock(t, { namespaceId: null });
  const clock = clockAt();
  const a = await start(t, kv, { clock, env: { STORAGE_KV_NAMESPACE_ID: '' } });
  assert.equal(kv.stats.creates, 1);
  assert.equal(a.storage.durable(), true);
  assert.equal([...kv.spaces.values()][0]?.title, 'solvex-data');
  await changeAndTick(a, clock, 'x', '1');
  await a.storage.flush();
  const b = await start(t, kv, { clock, env: { STORAGE_KV_NAMESPACE_ID: '' } });
  assert.equal(kv.stats.creates, 1, 'the next start finds it');
  assert.equal(b.storage.durable(), true);
  assert.equal(getMeta(b.db, 'x'), '1', 'and what was saved there comes back');
});

// ── two runs, one storage ────────────────────────────────────────────────────

test('a run never overwrites a copy that another run wrote after the one it knew', async (t) => {
  const kv = await mock(t);
  const clock = clockAt();
  const a = await start(t, kv, { clock });
  await changeAndTick(a, clock, 'base', '1');
  await a.storage.flush();
  const b = await start(t, kv, { clock }); // restored from the same copy: the same life
  await changeAndTick(b, clock, 'from-b', '1');
  const winner = manifestOf(kv).current.gen;

  setMeta(a.db, 'from-a', '1');
  const writesBefore = kv.stats.writes;
  await assert.rejects(a.storage.snapshotNow(), /другой запуск/);
  assert.equal(kv.stats.writes, writesBefore, 'checked before anything is written');
  assert.equal(manifestOf(kv).current.gen, winner);
  assert.equal(a.storage.blocked(), true);
  assert.equal(a.restarts.length, 1, 'it asks to be restarted so that it picks up the newer copy');
  await a.storage.flush();
  assert.equal(manifestOf(kv).current.gen, winner, 'and a stop does not write either');
});

test('a start waits for the previous run to hand over, and takes what was handed over', async (t) => {
  const kv = await mock(t);
  const clock = clockAt();
  const a = await start(t, kv, { clock });
  await changeAndTick(a, clock, 'early', '1');
  assert.equal(manifestOf(kv).clean, false);
  setMeta(a.db, 'after-the-copy', 'kept');

  let polls = 0;
  const b = await start(t, kv, {
    clock,
    sleep: async (ms) => {
      clock.advance(ms);
      polls++;
      if (polls === 2) await a.storage.flush(); // the old run is told to stop while the new one waits
    },
  });
  assert.equal(polls, 2, 'it looked again every few seconds and stopped waiting as soon as it was handed over');
  assert.equal(getMeta(b.db, 'after-the-copy'), 'kept', 'what the old run saved when it stopped');
  assert.match(b.logs.join('\n'), /waiting/);
});

test('a run that never hands over is waited for only so long; its last copy is used', async (t) => {
  const kv = await mock(t);
  const clock = clockAt();
  const a = await start(t, kv, { clock });
  await changeAndTick(a, clock, 'saved', '1');
  setMeta(a.db, 'lost-with-the-crash', '1');
  a.stop(); // killed: no flush

  const t0 = clock.at();
  const b = await start(t, kv, { clock });
  assert.equal(getMeta(b.db, 'saved'), '1');
  assert.equal(getMeta(b.db, 'lost-with-the-crash'), undefined, 'what was not copied before a kill is gone (at most a few minutes of changes)');
  assert.ok(Date.parse(clock.at()) - Date.parse(t0) >= 8000, 'it waited the whole STORAGE_BOOT_WAIT_SEC');
  assert.match(b.logs.join('\n'), /did not hand the data over in time/);

  // and it does not leave the next start waiting again: a stop marks the copy as handed over
  await b.storage.flush();
  assert.equal(manifestOf(kv).clean, true);
});

// ── what the disk says ───────────────────────────────────────────────────────

test('a disk that holds the same data (or newer) is kept, and the copy catches up', async (t) => {
  const kv = await mock(t);
  const clock = clockAt();
  const dir = mkdtempSync(join(tmpdir(), 'solvex-disk-'));
  const a = await start(t, kv, { clock, dir });
  await changeAndTick(a, clock, 'k', 'v');
  await a.storage.flush();
  a.stop();

  const b = await start(t, kv, { clock, dir }); // a restart on a disk that survived
  assert.equal(b.storage.status().restored, 'none');
  assert.equal(getMeta(b.db, 'k'), 'v');
  assert.equal(b.storage.status().pending, true, 'the disk may hold more than the copy: it is saved again');
  clock.advance(10_000);
  await b.storage.tick();
  assert.equal(manifestOf(kv).seq, 2, 'the numbering goes on from the copy that was there');
});

test('a disk that is older than the copy, or of another life, is a conflict: nothing is overwritten and the owner is told what to decide', async (t) => {
  const kv = await mock(t);
  const clock = clockAt();
  const dirA = mkdtempSync(join(tmpdir(), 'solvex-disk-'));
  const a = await start(t, kv, { clock, dir: dirA });
  await changeAndTick(a, clock, 'v', '1');
  await a.storage.flush();
  a.stop();
  // the same data lives on in a second place and moves on
  const b = await start(t, kv, { clock });
  await changeAndTick(b, clock, 'v', '2');
  await changeAndTick(b, clock, 'v', '3');
  await b.storage.flush();
  const newest = manifestOf(kv).current.gen;

  // the first disk comes back (a developer starts an old copy of the project with the production keys)
  const stale = await start(t, kv, { clock, dir: dirA });
  assert.equal(stale.storage.blocked(), true);
  assert.match(stale.storage.status().lastError ?? '', /новее/);
  assert.match(stale.storage.status().lastError ?? '', /STORAGE_CONFLICT/);
  stale.storage.close();
  await stale.storage.flush();
  await assert.rejects(stale.storage.snapshotNow());
  assert.equal(manifestOf(kv).current.gen, newest, 'the newer copy is untouched');
  assert.equal(stale.restarts.length, 0, 'a conflict is not cured by a restart: no restart loop');
  clock.advance(120_000);
  await stale.storage.tick();
  assert.equal(stale.restarts.length, 0);
});

test('STORAGE_CONFLICT=remote puts the copy on the disk and keeps the old database next to it', async (t) => {
  const kv = await mock(t);
  const clock = clockAt();
  const a = await start(t, kv, { clock });
  await changeAndTick(a, clock, 'from', 'copy');
  await a.storage.flush();

  const dir = mkdtempSync(join(tmpdir(), 'solvex-disk-'));
  const b = await start(t, kv, {
    clock, dir, env: { STORAGE_CONFLICT: 'remote' },
    beforePrepare: (p) => { const d = openDb(p); setMeta(d, 'from', 'disk'); setMeta(d, 'storage_lineage', 'some-other-life'); d.close(); },
  });
  assert.equal(b.storage.blocked(), false);
  assert.equal(getMeta(b.db, 'from'), 'copy');
  const aside = readdirSync(dir).filter((f) => f.includes('.bak-'));
  assert.equal(aside.length, 1, 'the database that was replaced is kept for a human');
  const old = new DatabaseSync(join(dir, aside[0] as string), { readOnly: true });
  assert.equal(getMeta(old, 'from'), 'disk');
  old.close();
});

test('STORAGE_CONFLICT=local replaces the copy with the disk, and the replaced copy is deleted', async (t) => {
  const kv = await mock(t);
  const clock = clockAt();
  const a = await start(t, kv, { clock });
  await changeAndTick(a, clock, 'from', 'copy');
  await a.storage.flush();
  const oldLife = manifestOf(kv).lineage;
  const oldGens = gensOf(kv);

  const b = await start(t, kv, {
    clock, env: { STORAGE_CONFLICT: 'local' },
    beforePrepare: (p) => { const d = openDb(p); setMeta(d, 'from', 'disk'); setMeta(d, 'storage_lineage', 'the-disks-own-life'); d.close(); },
  });
  assert.equal(b.storage.blocked(), false);
  assert.equal(b.storage.status().pending, true);
  clock.advance(10_000);
  await b.storage.tick();
  const m = manifestOf(kv);
  assert.equal(m.lineage, 'the-disks-own-life');
  assert.notEqual(m.lineage, oldLife);
  assert.equal(m.prev, null, 'a copy of another life is never offered as "the one before"');
  assert.ok(oldGens.every((g) => !gensOf(kv).includes(g)), 'the replaced copy was deleted');
});

test('a file that is not a database is set aside, never read or replaced silently', async (t) => {
  const kv = await mock(t);
  const clock = clockAt();
  const a = await start(t, kv, { clock });
  await changeAndTick(a, clock, 'k', 'v');
  await a.storage.flush();

  const junk = (p: string): void => writeFileSync(p, 'this is not a database '.repeat(100));
  const dir = mkdtempSync(join(tmpdir(), 'solvex-disk-'));
  const b = await start(t, kv, { clock, dir, beforePrepare: junk });
  assert.equal(getMeta(b.db, 'k'), 'v', 'with a copy to restore from, it is restored');
  assert.equal(readdirSync(dir).filter((f) => f.includes('.bak-')).length, 1);

  const kv2 = await mock(t);
  const dir2 = mkdtempSync(join(tmpdir(), 'solvex-disk-'));
  const c = await start(t, kv2, { clock, dir: dir2, beforePrepare: junk });
  assert.equal(c.storage.status().restored, 'fresh', 'without a copy: a fresh database');
  assert.equal(readdirSync(dir2).filter((f) => f.includes('.bak-')).length, 1, 'and the junk is still kept, not deleted');
});

// ── making copies ────────────────────────────────────────────────────────────

test('the first change of a run is announced at once, the copy follows when it is due', async (t) => {
  const kv = await mock(t);
  const clock = clockAt();
  const a = await start(t, kv, { clock });
  await changeAndTick(a, clock, 'x', '1');
  await a.storage.flush();
  const before = manifestOf(kv);

  const b = await start(t, kv, { clock });
  const writes = kv.stats.writes;
  setMeta(b.db, 'y', '2');
  clock.advance(1_000); // before a copy is due
  await b.storage.tick();
  assert.equal(kv.stats.writes, writes + 1, 'one write: the claim');
  const claimed = manifestOf(kv);
  assert.equal(claimed.clean, false);
  assert.notEqual(claimed.instance, before.instance);
  assert.equal(claimed.current.gen, before.current.gen, 'no new copy yet');
  assert.equal(claimed.seq, before.seq);
  clock.advance(10_000);
  await b.storage.tick();
  assert.notEqual(manifestOf(kv).current.gen, before.current.gen);
});

test('copies are paced: not more often than the minimum, not at all when nothing changed', async (t) => {
  const kv = await mock(t);
  const clock = clockAt();
  const a = await start(t, kv, { clock });
  await a.storage.tick();
  assert.equal(kv.stats.writes, 1, 'only the probe of the start: no change, no copy');
  await changeAndTick(a, clock, 'x', '1');
  assert.equal(manifestOf(kv).seq, 1);
  const writes = kv.stats.writes;

  setMeta(a.db, 'x', '2');
  clock.advance(1_000);
  await a.storage.tick();
  assert.equal(kv.stats.writes, writes, 'too soon');
  assert.equal(a.storage.status().pending, true);
  assert.ok(Date.parse(a.storage.status().nextSnapshotAt as string) > clock.now(), 'the panel says when');
  clock.advance(5_000);
  await a.storage.tick();
  assert.equal(manifestOf(kv).seq, 2);
  const writes2 = kv.stats.writes;
  clock.advance(60_000);
  await a.storage.tick();
  assert.equal(kv.stats.writes, writes2, 'nothing changed since: nothing is written');
});

test('the daily budget of writes is kept, shown, remembered by the next run, and starts again the next day', async (t) => {
  const kv = await mock(t);
  const clock = clockAt('2026-12-20T20:00:00Z');
  const env = { STORAGE_KV_DAILY_WRITES: '10' };
  const a = await start(t, kv, { clock, env });
  await changeAndTick(a, clock, 'n', '1');
  let made = 1;
  for (;;) {
    setMeta(a.db, 'n', String(++made));
    try {
      await a.storage.snapshotNow({ verify: false });
    } catch (e) {
      assert.match((e as Error).message, /лимит записей/);
      assert.match((e as Error).message, /00:00 UTC/);
      break;
    }
    assert.ok(made < 20, 'the budget ends the loop');
  }
  assert.ok(kv.stats.writes <= 10, `writes: ${kv.stats.writes}`);
  const s = a.storage.status();
  assert.equal(s.writeBudget, 10);
  assert.equal(s.writesToday, kv.stats.writes);
  assert.ok(Date.parse(s.nextSnapshotAt as string) >= Date.parse('2026-12-21T00:00:00Z'), 'the next copy is due after midnight UTC, not today');
  const stuck = kv.stats.writes;
  clock.advance(3_600_000);
  await a.storage.tick();
  assert.equal(kv.stats.writes, stuck, 'a round of the timer respects it too');
  await a.storage.flush(); // a stop may use a little more than the budget: it is the last chance to save
  assert.ok(kv.stats.writes > stuck && kv.stats.writes <= 10 + 200);

  const b = await start(t, kv, { clock, env });
  assert.equal(b.storage.status().writesToday, manifestOf(kv).writes.n, 'the count is in the manifest, so a restart does not forget it');

  clock.advance(4 * 3_600_000 + 60_000); // 00:01 UTC
  setMeta(b.db, 'n', 'next-day');
  await b.storage.snapshotNow({ verify: false });
  assert.equal(b.storage.status().writesToday, 2);
});

test('a copy that would not fit in the rest of the day\'s budget is not started at all: no half-written copy', async (t) => {
  const kv = await mock(t);
  const clock = clockAt('2026-12-20T20:00:00Z');
  const a = await start(t, kv, { clock, env: { STORAGE_KV_DAILY_WRITES: '10' } });
  for (let i = 0; i < 3; i++) {
    setMeta(a.db, 'n', String(i));
    await a.storage.snapshotNow({ verify: false });
  }
  assert.equal(kv.stats.writes, 7, 'the probe of the start and three small copies of two writes each');
  for (let i = 0; i < 5; i++) setMeta(a.db, `big${i}`, randomBytes(1_000_000).toString('base64')); // three parts and the manifest: four writes
  const before = gensOf(kv);
  await assert.rejects(a.storage.snapshotNow({ verify: false }), /лимит записей/);
  assert.equal(kv.stats.writes, 7, 'not one part was written');
  assert.deepEqual(gensOf(kv), before);
  assert.equal(a.storage.blocked(), false, 'running out of writes for today is not a reason to stop accepting people');
});

test('a flush hands over only when there is something to hand over', async (t) => {
  const kv = await mock(t);
  const clock = clockAt();
  const a = await start(t, kv, { clock });
  await changeAndTick(a, clock, 'x', '1');
  await a.storage.flush();
  const clean = manifestOf(kv);
  assert.equal(clean.clean, true);

  const b = await start(t, kv, { clock });
  const writes = kv.stats.writes;
  await b.storage.flush();
  assert.equal(kv.stats.writes, writes, 'nothing changed and the copy already says "handed over": no writes at all');
  assert.equal(manifestOf(kv).instance, clean.instance);

  // a start after a crash found "not handed over" and used the last copy: its own stop marks it, so that nobody waits again
  const c = await start(t, kv, { clock });
  await changeAndTick(c, clock, 'y', '2'); // claims, copies: the manifest says clean:false
  c.stop();
  const d = await start(t, kv, { clock });
  assert.equal(manifestOf(kv).clean, false);
  await d.storage.flush();
  assert.equal(manifestOf(kv).clean, true);
  assert.equal(manifestOf(kv).instance !== clean.instance, true);
});

test('Cloudflare allows one write a second to the same key: the manifest is never written faster (real clock)', async (t) => {
  const kv = await mock(t);
  kv.sameKeyRule = true;
  const a = await start(t, kv, { real: true });
  setMeta(a.db, 'x', '1');
  await a.storage.snapshotNow({ verify: false });
  setMeta(a.db, 'x', '2');
  await a.storage.snapshotNow({ verify: false });
  setMeta(a.db, 'x', '3');
  await a.storage.flush();
  assert.equal(kv.stats.failed, 0, 'no request was refused for coming too fast');
  assert.equal(manifestOf(kv).seq, 3);
});

test('a hiccup of the storage is retried; a failure leaves the old copy valid and is retried later', async (t) => {
  const kv = await mock(t);
  const clock = clockAt();
  const a = await start(t, kv, { clock });
  await changeAndTick(a, clock, 'x', '1');
  const good = manifestOf(kv).current.gen;

  kv.failNext(2, 503, 'PUT');
  setMeta(a.db, 'x', '2');
  const r = await a.storage.snapshotNow({ verify: false });
  assert.equal(kv.stats.failed, 2);
  assert.equal(a.storage.status().lastError, null, 'two failed tries and a third that worked: no error to show');
  assert.notEqual(manifestOf(kv).current.gen, good);
  assert.equal(r.chunks, 1);

  const good2 = manifestOf(kv).current.gen;
  kv.failNext(3, 503, 'PUT');
  setMeta(a.db, 'x', '3');
  clock.advance(10_000);
  await a.storage.tick();
  assert.equal(manifestOf(kv).current.gen, good2, 'the copy that was valid stays the current one');
  const s = a.storage.status();
  assert.match(s.lastError ?? '', /503/);
  assert.equal(s.state, 'warn');
  assert.equal(s.pending, true);
  assert.equal(s.blocked, false);

  const writes = kv.stats.writes;
  clock.advance(10_000);
  await a.storage.tick();
  assert.equal(kv.stats.writes, writes, 'after a failure the timer waits a minute');
  clock.advance(61_000);
  await a.storage.tick();
  assert.notEqual(manifestOf(kv).current.gen, good2);
  assert.equal(a.storage.status().lastError, null);
  assert.equal(a.storage.status().state, 'ok');
});

test('the limit of Cloudflare itself (429) stops a copy before the manifest, so the old copy stays whole', async (t) => {
  const kv = await mock(t);
  const clock = clockAt();
  const a = await start(t, kv, { clock });
  await changeAndTick(a, clock, 'x', '1');
  const good = manifestOf(kv);
  kv.writeLimit = kv.stats.writes; // Cloudflare says "enough for today"
  setMeta(a.db, 'x', '2');
  await assert.rejects(a.storage.snapshotNow({ verify: false }), /429/);
  assert.deepEqual(manifestOf(kv), good);
  assert.equal(gensOf(kv).length, 1, 'no half-made copy is visible');
});

test('the owner\'s "save now" makes a copy, reads it back, and says so; a damaged read-back is an error', async (t) => {
  const kv = await mock(t);
  const a = await start(t, kv, { clock: clockAt() });
  setMeta(a.db, 'x', '1');
  const r = await a.storage.snapshotNow();
  assert.equal(r.verified, true);
  assert.equal(r.chunks, 1);
  assert.equal(r.writes, 2);
  assert.equal(manifestOf(kv).current.gen, r.generation);
  assert.equal(a.storage.status().generation, r.generation);

  kv.corrupt(/:g:/, (v) => `${v.slice(0, -8)}AAAAAAAA`);
  await assert.rejects(a.storage.snapshotNow(), /контрольной|incorrect|invalid|unexpected/i);
  assert.ok(a.storage.status().lastError);
  assert.equal(a.storage.status().pending, true, 'a copy that could not be read back is replaced at the next round');
});

test('the status says what is going on, in the shape the panel draws', async (t) => {
  const kv = await mock(t);
  const clock = clockAt();
  const a = await start(t, kv, { clock });
  const s0 = a.storage.status();
  assert.deepEqual({ mode: s0.mode, kind: s0.kind, state: s0.state, blocked: s0.blocked, pending: s0.pending, restored: s0.restored, generation: s0.generation }, { mode: 'durable', kind: 'cloudflare-kv', state: 'ok', blocked: false, pending: false, restored: 'fresh', generation: null });
  assert.equal(s0.writeBudget, 100000);
  await changeAndTick(a, clock, 'x', '1');
  const s1 = a.storage.status();
  assert.equal(s1.snapshots, 1);
  assert.equal(s1.generation, manifestOf(kv).current.gen);
  assert.ok(s1.lastSnapshotAt && s1.lastSnapshotBytes && s1.lastSnapshotBytes > 1000);
  assert.deepEqual(Object.keys(s1).sort(), ['blocked', 'generation', 'kind', 'lastError', 'lastSnapshotAt', 'lastSnapshotBytes', 'mode', 'nextSnapshotAt', 'note', 'pending', 'restored', 'snapshots', 'state', 'writeBudget', 'writesToday']);
});
