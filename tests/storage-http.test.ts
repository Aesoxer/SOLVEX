/**
 * What the copy outside the server (storage.ts) changes for people and for the owner, over HTTP: the stop that protects the data, the
 * registration that follows the storage, the owner's "save a copy now", and the Cloudflare token that must be nowhere in what is said.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { StorageStatus } from '../src/shared/owner.ts';
import { loadConfig } from '../src/server/config.ts';
import { createLogger } from '../src/server/logger.ts';
import { createStorage } from '../src/server/storage.ts';
import type { Storage } from '../src/server/storage.ts';
import { kvEnv, startKvMock } from './kvMock.ts';
import { OWNER_KEY, PASSWORD, Client, addUser, boot, ownerIn, signIn } from './helpers.ts';

const solve = (over: Record<string, unknown> = {}) => ({
  text: 'Решите уравнение 2x + 6 = 14', subject: 'algebra', grade: 7, textbookId: null, exerciseNumber: null, origin: 'manual', taskType: 'auto', contribute: false,
  prefs: { provider: 'local', externalSearch: false }, ...over,
});

/** A copy outside the server that the test can break and mend. */
function fake(o: { blocked?: boolean; durable?: boolean } = {}) {
  const s = { blocked: o.blocked ?? false, durable: o.durable ?? true };
  const status = (): StorageStatus => ({
    mode: 'durable', kind: 'cloudflare-kv', state: s.blocked ? 'error' : 'ok', restored: 'none', lastSnapshotAt: null, lastSnapshotBytes: null,
    lastError: s.blocked ? 'проверка: хранилище недоступно' : null, pending: false, snapshots: 0, blocked: s.blocked, generation: null, writesToday: 0, writeBudget: 700, nextSnapshotAt: null, note: null,
  });
  const storage: Storage = {
    wanted: true,
    prepare: async () => undefined,
    attach: () => undefined,
    status,
    blocked: () => s.blocked,
    durable: () => s.durable && !s.blocked,
    snapshotNow: async () => {
      throw new Error('not in this test');
    },
    flush: async () => undefined,
    close: () => undefined,
    tick: async () => undefined,
  };
  return { storage, s };
}

/** The real thing over a folder: what a volume would be. */
async function folderCopy(dir: string): Promise<Storage> {
  const config = loadConfig({ STORAGE_PROVIDER: 'file', STORAGE_DIR: dir }, { dbPath: ':memory:', logLevel: 'silent' });
  const storage = createStorage(config, { log: createLogger('silent'), autoStart: false });
  await storage.prepare();
  return storage;
}

test('while the copy cannot be reached nothing that people write is accepted; what needs no saving still works', async () => {
  const { storage, s } = fake();
  const h = await boot({ env: { OWNER_KEY }, storage });
  addUser(h, 'anna');
  addUser(h, 'boris');
  const anna = await signIn(h, 'anna');
  const guest = new Client(h.base);
  assert.equal((await anna.post('/api/solve', solve({ save: true }))).json.saved, true, 'saved while the storage works');

  s.blocked = true;
  const refused = [
    await anna.post('/api/history', {}),
    await anna.patch('/api/me', { displayName: 'Анна' }),
    await guest.post('/api/auth/register', { login: 'newbie', password: PASSWORD }),
    await guest.post('/api/auth/login', { login: 'boris', password: PASSWORD }),
  ];
  for (const r of refused) {
    assert.equal(r.status, 503, JSON.stringify(r.json));
    assert.equal(r.json.error.code, 'storage_unavailable');
    assert.equal(r.headers.get('retry-after'), '60');
  }
  assert.ok(!h.ctx.repos.users.byLogin('newbie'), 'nothing was created');

  // reading and answering go on
  assert.equal((await anna.get('/api/history')).status, 200);
  assert.equal((await anna.get('/api/me')).json.user.login, 'anna');
  assert.equal((await guest.get('/api/config')).json.durableStorage, false);
  assert.equal((await guest.post('/api/solve', solve())).status, 200);
  assert.notEqual((await guest.post('/api/exercises/lookup', {})).status, 503, 'the lookup is open (it fails on its own empty body, not on the gate)');
  const unsaved = await anna.post('/api/solve', solve({ save: true }));
  assert.equal(unsaved.status, 200);
  assert.equal(unsaved.json.saved, false, 'an answer is given, but it is not claimed to be saved when it could not be kept');
  assert.equal((await anna.get('/api/history')).json.total, 1, 'and no entry was made');
  assert.equal((await anna.post('/api/auth/logout')).status, 200, 'leaving is always possible');

  s.blocked = false;
  assert.equal((await guest.post('/api/auth/login', { login: 'boris', password: PASSWORD })).status, 200, 'and everything is back when the storage is');
});

test('the owner can still sign in while the copy cannot be reached, and the panel says what is wrong', async () => {
  const { storage } = fake({ blocked: true });
  const h = await boot({ env: { OWNER_KEY }, storage });
  const o = await ownerIn(h);
  const st = (await o.get('/api/owner/status')).json.storage;
  assert.equal(st.blocked, true);
  assert.equal(st.state, 'error');
  assert.match(st.lastError, /недоступно/);
  const write = await o.post('/api/owner/keys', { preset: '7d', maxActivations: 1, label: 'x' });
  assert.equal(write.status, 503, 'a key made now would be lost at the next restart');
  assert.equal(write.json.error.code, 'storage_unavailable');
  assert.equal((await o.post('/api/owner/logout')).status, 200);

  const bound = await boot({ env: { OWNER_KEY, OWNER_LOGIN: 'aesox' }, storage });
  const r = await new Client(bound.base).post('/api/auth/login', { login: 'aesox', password: OWNER_KEY });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.user.login, 'aesox', 'the owner account signs in with the key, storage or not');
});

test('REGISTRATION_ENABLED=auto: open only while the accounts would be kept', async () => {
  const reg = (h: { base: string }, login: string) => new Client(h.base).post('/api/auth/register', { login, password: PASSWORD });
  const config = async (h: { base: string }) => (await new Client(h.base).get('/api/config')).json;

  const none = await boot({ env: { REGISTRATION_ENABLED: 'auto' } });
  assert.equal((await config(none)).features.registration, false);
  assert.equal((await config(none)).durableStorage, false);
  const closed = await reg(none, 'early');
  assert.equal(closed.status, 403);
  assert.match(closed.json.error.message, /постоянное хранилище/);

  const { storage, s } = fake({ durable: true });
  const copy = await boot({ env: { REGISTRATION_ENABLED: 'auto' }, storage });
  assert.equal((await config(copy)).features.registration, true, 'a copy outside the server is in working order');
  assert.equal((await config(copy)).durableStorage, true);
  assert.equal((await reg(copy, 'kept')).status, 201);
  s.durable = false;
  assert.equal((await config(copy)).features.registration, false, 'it stops being so: closed again');
  assert.equal((await reg(copy, 'late')).status, 403);

  const disk = await boot({ env: { REGISTRATION_ENABLED: 'auto', DATA_PERSISTENT: 'true' } });
  assert.equal((await reg(disk, 'disked')).status, 201, 'a persistent disk counts too');

  assert.equal((await reg(await boot({ env: { REGISTRATION_ENABLED: 'true' } }), 'plain')).status, 201, 'true and false are what they were');
  assert.equal((await reg(await boot({ env: { REGISTRATION_ENABLED: 'false' } }), 'nope')).status, 403);
});

test('"save a copy now": made, read back, shown in the panel and written to the journal; refused to anyone but the owner', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'solvex-copy-'));
  const storage = await folderCopy(dir);
  const h = await boot({ env: { OWNER_KEY }, storage });
  addUser(h, 'anna');
  const o = await ownerIn(h);
  assert.equal((await new Client(h.base).post('/api/owner/storage/snapshot')).status, 401);
  assert.equal((await (await signIn(h, 'anna')).post('/api/owner/storage/snapshot')).status, 401, 'an ordinary account is not the owner');
  assert.equal((await new Client(h.base).get('/api/config')).json.durableStorage, true);

  const before = (await o.get('/api/owner/status')).json.storage;
  assert.deepEqual({ mode: before.mode, kind: before.kind, state: before.state, snapshots: before.snapshots, generation: before.generation }, { mode: 'durable', kind: 'file', state: 'ok', snapshots: 0, generation: null });

  const r = await o.post('/api/owner/storage/snapshot');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.ok, true);
  assert.equal(r.json.snapshot.verified, true);
  assert.equal(r.json.storage.snapshots, 1);
  assert.equal(r.json.storage.generation, r.json.snapshot.generation);
  const files = readdirSync(dir);
  assert.ok(files.includes('solvex%3Amanifest'), files.join(', '));
  assert.ok(files.includes(`solvex%3Ag%3A${r.json.snapshot.generation}%3A0`));

  const after = (await o.get('/api/owner/status')).json.storage;
  assert.equal(after.generation, r.json.snapshot.generation);
  assert.ok(after.lastSnapshotAt && after.lastSnapshotBytes > 1000);

  const entry = (await o.get('/api/owner/log')).json.items[0];
  assert.equal(entry.action, 'storage.snapshot');
  assert.equal(entry.target, r.json.snapshot.generation);
  assert.match(entry.detail, /проверена/);

  for (let i = 0; i < 5; i++) assert.equal((await o.post('/api/owner/storage/snapshot')).status, 200);
  assert.equal((await o.post('/api/owner/storage/snapshot')).status, 429, 'six a minute, so that nobody can burn the day\'s writes with a button');
});

test('"save a copy now" that fails says so, is journaled, and leaves the server running; with no copy configured it says that', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'solvex-copy-'));
  const storage = await folderCopy(dir);
  const h = await boot({ env: { OWNER_KEY }, storage });
  const o = await ownerIn(h);
  rmSync(dir, { recursive: true, force: true });
  writeFileSync(dir, 'this used to be the folder of the copy');
  const bad = await o.post('/api/owner/storage/snapshot');
  assert.equal(bad.status, 502, JSON.stringify(bad.json));
  assert.equal(bad.json.error.code, 'storage_unavailable');
  assert.match(bad.json.error.message, /Копию сохранить не удалось/);
  assert.equal((await o.get('/api/owner/log')).json.items[0].action, 'storage.snapshot_failed');
  const st = (await o.get('/api/owner/status')).json.storage;
  assert.equal(st.state, 'warn');
  assert.ok(st.lastError);
  assert.equal((await new Client(h.base).get('/api/health')).status, 200);

  const plain = await boot({ env: { OWNER_KEY } });
  const none = await (await ownerIn(plain)).post('/api/owner/storage/snapshot');
  assert.equal(none.status, 409);
  assert.match(none.json.error.message, /не настроена/);
});

test('the Cloudflare token is nowhere in what the server says: not to the owner, not to people, not in the log', async (t) => {
  const kv = await startKvMock();
  t.after(() => kv.close());
  const lines: string[] = [];
  const log = createLogger('debug', (l) => lines.push(l));

  const run = async (env: Record<string, string>) => {
    const storage = createStorage(loadConfig(env, { dbPath: ':memory:', logLevel: 'silent' }), { log, autoStart: false });
    await storage.prepare();
    const h = await boot({ env: { ...env, OWNER_KEY }, storage, log });
    const o = await ownerIn(h);
    const said: string[] = [];
    const take = (r: { status: number; json: unknown }): void => void said.push(`${r.status} ${JSON.stringify(r.json)}`);
    take(await o.get('/api/owner/status'));
    take(await o.get('/api/owner/log'));
    take(await o.post('/api/owner/storage/snapshot'));
    take(await new Client(h.base).get('/api/config'));
    take(await new Client(h.base).post('/api/auth/register', { login: 'someone', password: PASSWORD }));
    take(await o.get('/api/owner/status'));
    return said.join('\n');
  };

  const good = await run(kvEnv(kv));
  assert.match(good, /"kind":"cloudflare-kv"/);
  assert.match(good, /"verified":true/, 'the copy was really made over the (mock) Cloudflare API');

  const wrong = 'cfut_test_zzzzzzzzzzzzzzzzzzzzzzzzzz';
  const bad = await run(kvEnv(kv, { STORAGE_KV_API_TOKEN: wrong }));
  assert.match(bad, /Workers KV Storage: Edit/, 'the owner is told what to fix');
  assert.match(bad, /storage_unavailable/);

  const everything = `${good}\n${bad}\n${lines.join('\n')}`;
  for (const secret of [kv.token, wrong]) assert.ok(!everything.includes(secret), 'the token appears nowhere');
  assert.ok(!everything.includes(kv.token.slice(5)) && !everything.includes(wrong.slice(5)), 'nor most of it');
});
