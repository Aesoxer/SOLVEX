/**
 * The owner: who can become one, how they sign in, what a wrong guess costs, and that nobody else gets in.
 * (What the owner can do once inside is in owner-admin.test.ts.)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/server/config.ts';
import { createLogger, registerSecret } from '../src/server/logger.ts';
import { createOwnerService, generateAccessKey, generateOwnerKey, hashAccessKey, normalizeAccessKey, ownerKeyProblem } from '../src/server/owner.ts';
import { OWNER_KEY, PASSWORD, Client, addUser, boot, count, dumpDatabase, ownerIn, signIn } from './helpers.ts';

const OTHER_KEY = 'violet-anchor-92-meadow-frost';

/** A concrete address for a route: its pattern with every `:param` filled in. */
const concrete = (re: RegExp): string => re.source.slice(1, -1).replace(/\(\[\^\/\]\+\)/g, 'x').replace(/\\(.)/g, '$1');

test('the keys: shape, uniqueness, forgiving normalization, and the rules for the owner key', () => {
  const a = generateAccessKey();
  assert.match(a, /^SVX(-[0-9A-HJKMNP-TV-Z]{4}){5}$/);
  const seen = new Set<string>();
  for (let i = 0; i < 2000; i++) seen.add(generateAccessKey());
  assert.equal(seen.size, 2000, 'no repeats');

  const n = normalizeAccessKey(a) as string;
  assert.equal(n.length, 20);
  for (const typed of [a, a.toLowerCase(), a.replaceAll('-', ''), a.replaceAll('-', ' '), `  ${a}  `, a.slice(4), a.slice(4).toLowerCase().replaceAll('-', '')]) {
    assert.equal(normalizeAccessKey(typed), n, typed);
  }
  // look-alikes: O is 0, I and L are 1
  assert.equal(normalizeAccessKey('SVX-OOOO-IIII-LLLL-0000-1111'), normalizeAccessKey('SVX-0000-1111-1111-0000-1111'));
  for (const bad of ['', 'SVX-1234', `${a}X`, 'U'.repeat(20), '!'.repeat(20), 'x']) assert.equal(normalizeAccessKey(bad), null, bad);

  const hash = hashAccessKey(n);
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.ok(!hash.includes(n));
  assert.notEqual(hash, hashAccessKey(normalizeAccessKey(generateAccessKey()) as string));

  assert.match(generateOwnerKey(), /^OWN(-[0-9A-HJKMNP-TV-Z]{8}){4}$/);
  assert.equal(ownerKeyProblem(generateOwnerKey()), null);
  assert.equal(ownerKeyProblem(OWNER_KEY), null);
  assert.ok(ownerKeyProblem('short'));
  assert.ok(ownerKeyProblem('a'.repeat(40)), 'one repeated character is not a key');
  assert.ok(ownerKeyProblem('abababababababababab'), 'two characters are not enough either');
  assert.ok(ownerKeyProblem(`${OWNER_KEY}${'z'.repeat(200)}`), 'too long');
});

test('without OWNER_KEY there is no owner: the sign-in does not exist and everything else says "sign in"', async () => {
  const h = await boot();
  const c = new Client(h.base);
  assert.deepEqual((await c.get('/api/owner/state')).json, { enabled: false, loggedIn: false, expiresAt: null, account: 'ok' });
  assert.equal((await c.post('/api/owner/login', { key: OWNER_KEY })).status, 404);
  assert.equal((await c.get('/api/owner/stats')).status, 401);
  assert.equal(h.ctx.repos.owner.get(), undefined);
  assert.equal((await c.get('/api/config')).json.features.owner, false);
});

test('a weak OWNER_KEY makes no owner; a good one makes exactly one, stored only as a hash', async () => {
  for (const weak of ['short', 'a'.repeat(30), 'abababababababababab']) {
    const h = await boot({ env: { OWNER_KEY: weak } });
    assert.equal(h.ctx.repos.owner.get(), undefined, weak);
    assert.equal((await new Client(h.base).get('/api/owner/state')).json.enabled, false);
  }

  const h = await boot({ env: { OWNER_KEY } });
  const row = h.ctx.repos.owner.get();
  assert.ok(row);
  assert.equal(row.key_source, 'env');
  assert.equal((await new Client(h.base).get('/api/config')).json.features.owner, true);
  assert.ok(!dumpDatabase(h).includes(OWNER_KEY), 'the key is nowhere in the database');
  // the table cannot hold a second owner
  assert.throws(() => h.ctx.db.prepare("INSERT INTO owner (id, key_salt, key_hash, key_params, key_source, created_at, rotated_at) VALUES (2, x'00', x'00', 'p', 'env', 0, 0)").run());
  assert.equal(count(h, 'SELECT COUNT(*) AS n FROM owner'), 1);
});

test('owner sign-in: a wrong key is refused; the right one sets an HttpOnly, Strict cookie for /api/owner only; sign-out kills the session', async () => {
  const h = await boot({ env: { OWNER_KEY, COOKIE_SECURE: 'true' } });
  const c = new Client(h.base);
  assert.deepEqual((await c.get('/api/owner/state')).json, { enabled: true, loggedIn: false, expiresAt: null, account: 'ok' });

  const bad = await c.post('/api/owner/login', { key: 'quartz-lantern-47-harbor-mosz' });
  assert.equal(bad.status, 401);
  assert.equal(bad.setCookies.length, 0);
  for (const body of [{ key: '' }, {}, { key: 7 }, { key: 'x'.repeat(201) }]) assert.equal((await c.post('/api/owner/login', body)).status, 400, JSON.stringify(body));
  assert.equal((await c.call('POST', '/api/owner/login', '{broken')).status, 400);

  const ok = await c.post('/api/owner/login', { key: `  ${OWNER_KEY} ` });
  assert.equal(ok.status, 200, 'spaces around the key are forgiven');
  const line = ok.setCookies.find((l) => l.startsWith('sx_owner=')) as string;
  assert.match(line, /^sx_owner=[A-Za-z0-9_-]{30,};/);
  assert.match(line, /; Path=\/api\/owner(;|$)/);
  assert.match(line, /; HttpOnly/);
  assert.match(line, /; SameSite=Strict/);
  assert.match(line, /; Secure/);
  assert.match(line, /; Max-Age=43200$/);
  assert.ok(!ok.setCookies.some((l) => l.startsWith('sx_session=')), 'no user session is created');

  // the cookie goes to the owner's addresses and nowhere else
  assert.equal(c.cookieFor('/api/me'), '');
  assert.equal(c.cookieFor('/api/owners-club'), '');
  assert.match(c.cookieFor('/api/owner/stats'), /^sx_owner=/);
  assert.equal((await c.get('/api/owner/state')).json.loggedIn, true);
  assert.equal((await c.get('/api/owner/stats')).status, 200);

  // the cookie holds a random token; the database holds a hash of it, and nothing that resembles the key
  const token = c.value('sx_owner') as string;
  assert.ok(!token.includes(OWNER_KEY));
  const stored = h.ctx.db.prepare('SELECT id FROM owner_sessions').all() as Array<{ id: string }>;
  assert.equal(stored.length, 1);
  assert.notEqual(stored[0]?.id, token);

  const out = await c.post('/api/owner/logout');
  assert.equal(out.status, 200);
  const cleared = out.setCookies.find((l) => l.startsWith('sx_owner=')) as string;
  assert.match(cleared, /; Path=\/api\/owner(;|$)/, 'a cookie is deleted only with the same Path');
  assert.match(cleared, /Max-Age=0/);
  assert.equal(count(h, 'SELECT COUNT(*) AS n FROM owner_sessions'), 0);
  // the old cookie, replayed, is worthless
  const replay = new Client(h.base);
  replay.plant('sx_owner', token, '/api/owner');
  assert.equal((await replay.get('/api/owner/stats')).status, 401);
  assert.equal((await replay.get('/api/owner/state')).json.loggedIn, false);
});

test('owner sign-in: five wrong keys lock the address out, even for the right key', async () => {
  const h = await boot({ env: { OWNER_KEY } });
  const c = new Client(h.base);
  for (let i = 0; i < 5; i++) assert.equal((await c.post('/api/owner/login', { key: `wrong-key-number-${i}-xxxxxxxx` })).status, 401);
  const locked = await c.post('/api/owner/login', { key: OWNER_KEY });
  assert.equal(locked.status, 429);
  assert.ok(locked.json.error.retryAfterSec > 0);
  assert.ok(Number(locked.headers.get('retry-after')) > 0);
  assert.equal(c.has('sx_owner'), false);
  assert.equal(h.ctx.repos.admin.countSince('owner.login.fail', 0), 5, 'every failure is in the journal');
});

test('owner sign-in: a guessing run spread over many addresses stops at the limit for the whole server', async () => {
  const h = await boot({ env: { OWNER_KEY }, over: { trustProxy: 1 } });
  const from = (n: number): Record<string, string> => ({ 'x-forwarded-for': `203.0.113.${n}` });
  const c = new Client(h.base);
  for (let start = 1; start <= 60; start += 15) {
    const batch = await Promise.all(Array.from({ length: 15 }, (_, i) => c.post('/api/owner/login', { key: `guess-${start + i}-aaaaaaaaaaaaaaaa` }, from(start + i))));
    for (const r of batch) assert.equal(r.status, 401);
  }
  // a fresh address that has never failed, with the right key: still refused
  const r = await c.post('/api/owner/login', { key: OWNER_KEY }, from(200));
  assert.equal(r.status, 429);
  assert.equal(c.has('sx_owner'), false);
});

test('every owner address refuses everyone but the owner: nobody, a user, a forged cookie, a user token in the owner cookie, the key in a header', async () => {
  const h = await boot({ env: { OWNER_KEY } });
  addUser(h, 'anna');
  const user = await signIn(h, 'anna');

  const routes = h.ctx.app.router.routes.map((r) => ({ method: r.method, path: concrete(r.re), auth: r.opts.auth }));
  const ownerRoutes = routes.filter((r) => r.path.startsWith('/api/owner/'));
  assert.ok(ownerRoutes.length >= 15, `found ${ownerRoutes.length} owner routes`);
  assert.deepEqual(routes.filter((r) => r.auth === 'owner' && !r.path.startsWith('/api/owner/')), [], 'owner-only routes live under /api/owner only');
  const open = ownerRoutes.filter((r) => r.auth !== 'owner').map((r) => `${r.method} ${r.path}`).sort();
  assert.deepEqual(open, ['GET /api/owner/state', 'POST /api/owner/login', 'POST /api/owner/logout'], 'only these three need no sign-in');

  const forged = new Client(h.base);
  forged.plant('sx_owner', 'f'.repeat(43), '/api/owner');
  const stolen = new Client(h.base);
  stolen.plant('sx_session', user.value('sx_session') as string, '/');
  stolen.plant('sx_owner', user.value('sx_session') as string, '/api/owner');
  const people: Array<[string, Client]> = [['nobody', new Client(h.base)], ['a signed-in user', user], ['a forged cookie', forged], ['a user token as owner cookie', stolen]];

  for (const r of ownerRoutes.filter((x) => x.auth === 'owner')) {
    for (const [who, c] of people) {
      const res = await c.call(r.method, r.path, r.method === 'GET' ? undefined : {});
      assert.equal(res.status, 401, `${who}: ${r.method} ${r.path} → ${res.status}`);
    }
    // the key itself, offered in every other place a server might look
    const res = await new Client(h.base).call(r.method, `${r.path}?key=${encodeURIComponent(OWNER_KEY)}`, r.method === 'GET' ? undefined : { key: OWNER_KEY }, {
      authorization: `Bearer ${OWNER_KEY}`,
      'x-owner-key': OWNER_KEY,
      'x-owner': '1',
    });
    assert.equal(res.status, 401, `key in headers: ${r.method} ${r.path}`);
  }

  // and the other way round: the owner is not a user, and the user cookie is not sent along with the owner's
  const o = await ownerIn(h);
  assert.equal((await o.get('/api/me')).json.user, null);
  assert.equal((await o.get('/api/history')).status, 401);
});

test('an account cannot become the owner: extra fields are dropped and the users table has no such column', async () => {
  const h = await boot({ env: { OWNER_KEY } });
  const c = new Client(h.base);
  const r = await c.post('/api/auth/register', { login: 'mallory', password: PASSWORD, role: 'owner', isOwner: true, owner: true, admin: true, status: 'active' });
  assert.equal(r.status, 201);
  assert.equal(r.json.user.role, undefined);
  await c.patch('/api/me', { displayName: 'Boss', role: 'owner', isOwner: true, status: 'active' });
  await c.put('/api/settings', { role: 'owner' });
  assert.equal((await c.get('/api/owner/stats')).status, 401);
  assert.equal((await c.get('/api/owner/users')).status, 401);
  const columns = (h.ctx.db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>).map((x) => x.name);
  assert.deepEqual(columns.filter((n) => /role|owner|admin|^is_/.test(n)), [], columns.join(', '));
  assert.equal(h.ctx.repos.owner.sessions.count(), 0);
});

test('owner session: ends after being idle and after its absolute lifetime; activity keeps it alive', async () => {
  const h = await boot({ env: { OWNER_KEY } });
  const set = (col: string, v: number): void => void h.ctx.db.prepare(`UPDATE owner_sessions SET ${col} = ?`).run(v);
  const minutesAgo = (m: number): number => Date.now() - m * 60_000;

  const c = await ownerIn(h);
  set('last_seen_at', minutesAgo(59));
  assert.equal((await c.get('/api/owner/stats')).status, 200, 'just inside the idle limit');
  const seen = (h.ctx.db.prepare('SELECT last_seen_at AS t FROM owner_sessions').get() as { t: number }).t;
  assert.ok(Date.now() - seen < 5000, 'the request counted as activity');

  set('last_seen_at', minutesAgo(61));
  assert.equal((await c.get('/api/owner/stats')).status, 401, 'idle for too long');
  assert.equal(count(h, 'SELECT COUNT(*) AS n FROM owner_sessions'), 0, 'the dead session is removed');
  assert.equal((await c.get('/api/owner/state')).json.loggedIn, false);

  const d = await ownerIn(h);
  set('expires_at', Date.now() - 1000);
  assert.equal((await d.get('/api/owner/stats')).status, 401, 'absolute lifetime is over');
  assert.equal(count(h, 'SELECT COUNT(*) AS n FROM owner_sessions'), 0);
});

test('the key from the environment: set once; a new one replaces it until the owner rotates in the panel; OWNER_KEY_FORCE takes it back', async () => {
  const h = await boot({ env: { OWNER_KEY } });
  const { repos } = h.ctx;
  const log = createLogger('silent');
  const service = (env: Record<string, string>) => createOwnerService({ config: loadConfig(env, { dbPath: ':memory:', logLevel: 'silent' }), repos, log });
  const c = await ownerIn(h);
  assert.equal(repos.owner.sessions.count(), 1);

  // a restart with the same key: nothing changes, the session lives
  let s = service({ OWNER_KEY });
  assert.equal(await s.verifyKey(OWNER_KEY), true);
  assert.equal(repos.owner.sessions.count(), 1);
  assert.equal((await c.get('/api/owner/stats')).status, 200);

  // another key in the environment while the key still comes from the environment: replaced, every session ends
  s = service({ OWNER_KEY: OTHER_KEY });
  assert.equal(await s.verifyKey(OTHER_KEY), true);
  assert.equal(await s.verifyKey(OWNER_KEY), false);
  assert.equal(repos.owner.sessions.count(), 0);
  assert.equal((await c.get('/api/owner/stats')).status, 401);
  assert.equal(repos.owner.get()?.key_source, 'env');

  // the owner chooses a key in the panel: from now on the environment is only a fallback that changes nothing
  const PANEL_KEY = 'tangerine-rocket-18-valley-pine';
  await s.rotate(PANEL_KEY, null);
  assert.equal(repos.owner.get()?.key_source, 'panel');
  s = service({ OWNER_KEY });
  assert.equal(await s.verifyKey(PANEL_KEY), true);
  assert.equal(await s.verifyKey(OWNER_KEY), false);
  s = service({});
  assert.equal(s.enabled(), true, 'taking the variable away does not switch the panel off');
  assert.equal(await s.verifyKey(PANEL_KEY), true);
  s = service({ OWNER_KEY: 'short', OWNER_KEY_FORCE: 'true' });
  assert.equal(await s.verifyKey(PANEL_KEY), true, 'a weak key never replaces anything, forced or not');

  // OWNER_KEY_FORCE: the way back when the key from the panel is lost
  s = service({ OWNER_KEY, OWNER_KEY_FORCE: 'true' });
  assert.equal(await s.verifyKey(OWNER_KEY), true);
  assert.equal(await s.verifyKey(PANEL_KEY), false);
  assert.equal(repos.owner.get()?.key_source, 'env');
  assert.equal(count(h, 'SELECT COUNT(*) AS n FROM owner'), 1, 'still exactly one owner');
  const actions = repos.admin.list(50, 0).items.map((i) => i.action);
  assert.ok(actions.includes('owner.create'));
  assert.ok(actions.filter((a) => a === 'owner.key.env').length >= 2);
});

test('key rotation: needs the current key, ends other sessions, shows a generated key once, never keeps or repeats a key', async () => {
  const h = await boot({ env: { OWNER_KEY } });
  const a = await ownerIn(h);
  const b = await ownerIn(h);
  assert.equal(h.ctx.repos.owner.sessions.count(), 2);

  assert.equal((await a.post('/api/owner/key/rotate', { current: 'wrong-wrong-wrong-wrong' })).status, 401);
  assert.equal((await a.post('/api/owner/key/rotate', {})).status, 400);
  assert.equal((await a.post('/api/owner/key/rotate', { current: OWNER_KEY, next: 'short' })).status, 400);
  assert.equal((await a.post('/api/owner/key/rotate', { current: OWNER_KEY, next: 'z'.repeat(30) })).status, 400);
  assert.equal(await h.ctx.owner.verifyKey(OWNER_KEY), true, 'refused rotations changed nothing');
  assert.equal(h.ctx.repos.owner.sessions.count(), 2);

  const r = await a.post('/api/owner/key/rotate', { current: OWNER_KEY });
  assert.equal(r.status, 200);
  const generated = r.json.key as string;
  assert.match(generated, /^OWN(-[0-9A-HJKMNP-TV-Z]{8}){4}$/);
  assert.equal(r.json.otherSessionsClosed, 1);
  assert.equal((await a.get('/api/owner/stats')).status, 200, 'the session that rotated goes on');
  assert.equal((await b.get('/api/owner/stats')).status, 401, 'the other one is closed');
  assert.equal((await new Client(h.base).post('/api/owner/login', { key: OWNER_KEY })).status, 401, 'the old key is dead');
  assert.equal((await new Client(h.base).post('/api/owner/login', { key: generated })).status, 200);
  assert.ok(!dumpDatabase(h).includes(generated), 'the new key is not stored either');
  assert.equal(h.ctx.repos.owner.get()?.key_source, 'panel');

  // a key the owner chose is never sent back
  const chosen = 'plum-orbit-33-canyon-ember-x';
  const r2 = await a.post('/api/owner/key/rotate', { current: generated, next: `  ${chosen}  ` });
  assert.equal(r2.status, 200);
  assert.equal(r2.json.key, undefined);
  assert.ok(!JSON.stringify(r2.json).includes(chosen));
  assert.equal((await new Client(h.base).post('/api/owner/login', { key: chosen })).status, 200);
  assert.equal((await new Client(h.base).post('/api/owner/login', { key: generated })).status, 401);
  assert.ok(!dumpDatabase(h).includes(chosen));
  const journal = JSON.stringify(h.ctx.repos.admin.list(100, 0));
  for (const secret of [OWNER_KEY, generated, chosen]) assert.ok(!journal.includes(secret), 'no key in the journal');
  assert.ok(journal.includes('owner.key.rotate'));
});

test('key rotation: guessing the current key is limited like signing in', async () => {
  const h = await boot({ env: { OWNER_KEY } });
  const a = await ownerIn(h);
  for (let i = 0; i < 5; i++) assert.equal((await a.post('/api/owner/key/rotate', { current: `wrong-key-number-${i}-xxxxxxxx` })).status, 401);
  assert.equal((await a.post('/api/owner/key/rotate', { current: OWNER_KEY })).status, 429);
  assert.equal(await h.ctx.owner.verifyKey(OWNER_KEY), true, 'nothing was rotated');
});

test('requests that change anything are refused without the CSRF header or from another origin, signed in or not', async () => {
  const h = await boot({ env: { OWNER_KEY } });
  const o = await ownerIn(h);
  const anon = new Client(h.base);
  for (const [who, c] of [['anonymous', anon], ['owner', o]] as const) {
    assert.equal((await c.call('POST', '/api/owner/login', { key: OWNER_KEY }, { 'x-requested-with': '' })).status, 403, `${who}: no header`);
    assert.equal((await c.call('POST', '/api/owner/login', { key: OWNER_KEY }, { origin: 'https://evil.example' })).status, 403, `${who}: foreign origin`);
  }
  assert.equal((await o.call('POST', '/api/owner/keys', { preset: '1d', maxActivations: 1 }, { 'x-requested-with': '' })).status, 403);
  assert.equal((await o.call('POST', '/api/owner/keys', { preset: '1d', maxActivations: 1 }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await o.call('POST', '/api/owner/logout', {}, { origin: 'https://evil.example' })).status, 403);
  assert.equal(count(h, 'SELECT COUNT(*) AS n FROM access_keys'), 0);
  assert.equal((await o.get('/api/owner/stats')).status, 200, 'the session survived the refused requests');
});

test('the log never holds a key: not the owner key, an access key, a session or an owner cookie', async () => {
  const lines: string[] = [];
  const log = createLogger('debug', (l) => lines.push(l));
  registerSecret(OWNER_KEY);
  const h = await boot({ env: { OWNER_KEY, REGISTRATION_REQUIRES_KEY: 'true' }, log });
  const o = await ownerIn(h);
  await new Client(h.base).post('/api/owner/login', { key: 'a-wrong-key-that-is-long-enough' });
  const made = (await o.post('/api/owner/keys', { preset: '7d', maxActivations: 3 })).json;
  const key = made.key as string;
  const reg = new Client(h.base);
  assert.equal((await reg.post('/api/auth/register', { login: 'newbie', password: PASSWORD, accessKey: key })).status, 201);
  const rotated = (await o.post('/api/owner/key/rotate', { current: OWNER_KEY })).json.key as string;
  await o.get(`/api/owner/stats?key=${encodeURIComponent(key)}`);
  h.ctx.log.info('a line with secrets', { owner: `sx_owner=${o.value('sx_owner')}`, key, note: `Bearer ${'t'.repeat(30)}` });

  const text = lines.join('\n');
  assert.ok(lines.length > 0, 'the server did log something');
  const secrets = [OWNER_KEY, key, normalizeAccessKey(key) as string, rotated, o.value('sx_owner') as string, reg.value('sx_session') as string];
  for (const s of secrets) assert.ok(!text.includes(s), `a secret leaked into the log: ${s.slice(0, 6)}…`);
});
