/**
 * The real server, as a process, against the stand-in for Cloudflare KV: these are the properties the whole copy exists for.
 *  - told to stop, it hands everything over, and the next run on an EMPTY disk starts from the copy;
 *  - after a crash the next start waits a little for the run before it, then goes on with the last copy;
 *  - Render starts the new run while the old one is still going: the new one waits, and gets what the old one saves when it is told to stop;
 *  - when the storage cannot be reached at start, the server comes up, refuses to write, and does not pretend that the data was never there.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Manifest } from '../src/server/storage.ts';
import { kvEnv, startKvMock } from './kvMock.ts';
import type { KvMock } from './kvMock.ts';
import { OWNER_KEY, PASSWORD, Client } from './helpers.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const sleep = (ms: number): Promise<void> => new Promise((ok) => setTimeout(ok, ms));

const solve = (over: Record<string, unknown> = {}) => ({
  text: 'Решите уравнение 2x + 6 = 14', subject: 'algebra', grade: 7, textbookId: null, exerciseNumber: null, origin: 'manual', taskType: 'auto', contribute: false,
  prefs: { provider: 'local', externalSearch: false }, ...over,
});

interface Proc {
  child: ChildProcess;
  base: string;
  out: string[];
  exit: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
}

async function freePort(): Promise<number> {
  return new Promise((ok, fail) => {
    const s = createServer();
    s.once('error', fail);
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as AddressInfo).port;
      s.close(() => ok(port));
    });
  });
}

/** `node src/server/index.ts` with the environment a person would set in Render, on its own empty disk. */
async function launch(t: TestContext, kv: KvMock, extra: Record<string, string> = {}): Promise<Proc> {
  const port = await freePort();
  const disk = mkdtempSync(join(tmpdir(), 'solvex-run-'));
  const env: Record<string, string> = {
    PATH: process.env['PATH'] ?? '',
    NODE_ENV: 'production',
    HOST: '127.0.0.1',
    PORT: String(port),
    DATABASE_PATH: join(disk, 'solvex.sqlite'),
    COOKIE_SECURE: 'false',
    LOG_LEVEL: 'info',
    COVERS_ENABLED: 'false',
    REGISTRATION_ENABLED: 'auto',
    OWNER_KEY,
    ...kvEnv(kv),
    ...extra,
  };
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server/index.ts'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const out: string[] = [];
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (b: Buffer) => void out.push(b.toString()));
  const exit = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((ok) => child.once('exit', (code, signal) => ok({ code, signal })));
  t.after(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  });
  return { child, base: `http://127.0.0.1:${port}`, out, exit };
}

async function health(base: string): Promise<{ ok: boolean; starting?: boolean } | null> {
  try {
    const r = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(2000) });
    return (await r.json()) as { ok: boolean; starting?: boolean };
  } catch {
    return null;
  }
}

async function until<T>(what: string, p: Proc, fn: () => Promise<T | null | undefined | false>, ms = 40_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`gave up waiting for ${what}\n--- the server said:\n${p.out.join('').slice(-3500)}`);
    await sleep(100);
  }
}
const listening = (p: Proc) => until('the port to open', p, async () => health(p.base));
const ready = (p: Proc) => until('the server to be ready', p, async () => {
  const h = await health(p.base);
  return h && !h.starting ? h : false;
});

const manifestOf = (kv: KvMock): Manifest | null => {
  const raw = kv.get('solvex:manifest');
  return raw ? (JSON.parse(raw) as Manifest) : null;
};

async function register(p: Proc, login: string): Promise<Client> {
  const c = new Client(p.base);
  const r = await c.post('/api/auth/register', { login, password: PASSWORD });
  assert.equal(r.status, 201, `${JSON.stringify(r.json)}\n${p.out.join('').slice(-1500)}`);
  return c;
}
const logIn = async (p: Proc, login: string): Promise<{ c: Client; status: number }> => {
  const c = new Client(p.base);
  return { c, status: (await c.post('/api/auth/login', { login, password: PASSWORD })).status };
};

/** the first copy of a run: it is made a few seconds after the first change (STORAGE_SNAPSHOT_MIN_SEC=5 in kvEnv) */
const firstCopy = (kv: KvMock, p: Proc) => until('the first copy', p, async () => {
  const m = manifestOf(kv);
  return m && m.seq >= 1 && !m.clean ? m : false;
});

test('told to stop, the server hands everything over; the next run starts from the copy on an empty disk', { timeout: 120_000 }, async (t) => {
  const kv = await startKvMock();
  t.after(() => kv.close());
  const a = await launch(t, kv);
  await ready(a);
  const sveta = await register(a, 'sveta');
  assert.equal((await sveta.post('/api/solve', solve({ save: true }))).json.saved, true);

  a.child.kill('SIGTERM');
  const ended = await a.exit;
  assert.equal(ended.code, 0, a.out.join('').slice(-3000));
  assert.match(a.out.join(''), /handed over/);
  const m = manifestOf(kv);
  assert.ok(m, 'a copy exists');
  assert.equal(m.clean, true, 'and it says "handed over"');

  const b = await launch(t, kv); // another disk: empty
  await ready(b);
  assert.match(b.out.join(''), /restored from the copy/);
  const back = await logIn(b, 'sveta');
  assert.equal(back.status, 200, 'the account is there');
  assert.equal((await back.c.get('/api/history')).json.total, 1, 'and so is its history');
  assert.equal((await new Client(b.base).post('/api/auth/login', { login: 'sveta', password: 'not-the-password-1' })).status, 401, 'with its own password, not any password');
  assert.equal((await register(b, 'ivan').then((c) => c.get('/api/me'))).json.user.login, 'ivan', 'and registration works on the restored data');

  b.child.kill('SIGTERM');
  assert.equal((await b.exit).code, 0);
  assert.equal(manifestOf(kv)?.clean, true);
});

test('after a crash the next start waits a little for the run before it, then goes on with the last copy', { timeout: 120_000 }, async (t) => {
  const kv = await startKvMock();
  t.after(() => kv.close());
  const a = await launch(t, kv);
  await ready(a);
  await register(a, 'sveta');
  await firstCopy(kv, a);
  a.child.kill('SIGKILL'); // no chance to say anything
  await a.exit;
  assert.equal(manifestOf(kv)?.clean, false, 'the copy still says that the run was going');

  const t0 = Date.now();
  const b = await launch(t, kv, { STORAGE_BOOT_WAIT_SEC: '4' });
  const seen = await listening(b);
  assert.equal(seen.starting, true, 'the port is open at once, the data is not there yet');
  const early = await fetch(`${b.base}/api/me`);
  assert.equal(early.status, 503);
  assert.equal(((await early.json()) as { error: { code: string } }).error.code, 'starting');

  await ready(b);
  assert.ok(Date.now() - t0 >= 3500, 'it waited for the previous run');
  assert.match(b.out.join(''), /did not hand the data over in time/);
  assert.equal((await logIn(b, 'sveta')).status, 200, 'and went on with the last copy');
});

test('a new run started while the old one is still going waits for it, and gets what the old one saves when it is told to stop', { timeout: 120_000 }, async (t) => {
  const kv = await startKvMock();
  t.after(() => kv.close());
  const a = await launch(t, kv);
  await ready(a);
  await register(a, 'first');
  await firstCopy(kv, a);

  const b = await launch(t, kv, { STORAGE_BOOT_WAIT_SEC: '25' }); // what Render does on a deploy: the new run first, the old one only when the new one is healthy
  assert.equal((await listening(b)).starting, true);

  await register(a, 'second'); // after the last copy of the old run
  assert.equal((await health(b.base))?.starting, true, 'the new run is still waiting while the old one works');
  a.child.kill('SIGTERM');
  assert.equal((await a.exit).code, 0, a.out.join('').slice(-3000));

  await ready(b);
  assert.doesNotMatch(b.out.join(''), /did not hand the data over in time/, 'it did not have to give up waiting');
  for (const login of ['first', 'second']) assert.equal((await logIn(b, login)).status, 200, `${login} is there`);

  b.child.kill('SIGTERM');
  assert.equal((await b.exit).code, 0);
});

test('when the storage cannot be reached at start the server comes up, writes nothing, and does not pretend that the data was never there', { timeout: 120_000 }, async (t) => {
  const kv = await startKvMock();
  t.after(() => kv.close());
  const first = await launch(t, kv);
  await ready(first);
  await register(first, 'sveta');
  first.child.kill('SIGTERM');
  await first.exit;
  const copy = manifestOf(kv);
  assert.ok(copy);

  kv.down = true; // Cloudflare is down at the moment of a deploy
  const b = await launch(t, kv);
  await ready(b);
  const guest = new Client(b.base);
  assert.equal((await guest.get('/api/config')).json.durableStorage, false);
  const refused = await guest.post('/api/auth/register', { login: 'newbie', password: PASSWORD });
  assert.equal(refused.status, 503, 'nothing new is accepted: it could not be kept');
  assert.equal(refused.json.error.code, 'storage_unavailable');
  assert.equal((await logIn(b, 'sveta')).status, 503, 'and nobody is told "no such account": the account may well exist in the copy');
  assert.equal((await guest.post('/api/solve', solve())).status, 200, 'an answer to a task needs no storage');

  b.child.kill('SIGTERM');
  assert.equal((await b.exit).code, 0, 'a stop with nothing to hand over is still a clean stop');
  assert.deepEqual(manifestOf(kv), copy, 'the copy is exactly what it was: nothing was written over it');
});
