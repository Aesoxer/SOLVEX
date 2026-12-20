/**
 * What the owner does once inside: people, access keys, the numbers, the journal; and what a person sees of a key.
 * (Who can get in at all is in owner.test.ts.)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/server/config.ts';
import { createLocalProvider } from '../src/server/ai/providers/local.ts';
import { ProviderError } from '../src/server/ai/types.ts';
import type { AiProvider } from '../src/server/ai/types.ts';
import { newSessionToken } from '../src/server/auth.ts';
import { hashAccessKey, normalizeAccessKey } from '../src/server/owner.ts';
import { KEY_PRESETS } from '../src/shared/owner.ts';
import type { ProviderInfo } from '../src/shared/types.ts';
import { OWNER_KEY, PASSWORD, Client, addUser, boot, count, dumpDatabase, ownerIn, signIn } from './helpers.ts';

const DAY = 86_400_000;

const solveBody = (over: Record<string, unknown> = {}, prefs: Record<string, unknown> = {}) => ({
  text: 'Решите уравнение 2x + 6 = 14', subject: 'algebra', grade: 7, textbookId: null, exerciseNumber: null, origin: 'manual', taskType: 'auto', contribute: false,
  prefs: { provider: 'local', externalSearch: true, ...prefs }, ...over,
});

/** A provider that answers at once and can be told to fail, in the answer and in the check. */
function fake(id: 'anthropic' | 'openai' | 'gemini', o: { available?: boolean; ping?: boolean } = {}) {
  const st = { solves: 0, fail: null as ProviderError | null, pingFail: null as ProviderError | null };
  const available = o.available ?? true;
  const info: ProviderInfo = { id, name: `Fake ${id}`, available, reason: available ? null : 'не задан ключ', models: ['m'], defaultModel: 'm', capabilities: { vision: false, json: true, maxVariants: 4, offline: false, general: true } };
  const provider: AiProvider = {
    id,
    name: info.name,
    info: () => info,
    async solve(i) {
      if (st.fail) throw st.fail;
      st.solves++;
      return { answer: 'Москва', variants: i.plan.map((s, n) => ({ kind: s.kind, title: null, body: `Ответ ${n}: Москва, вариант ${n * 31}` })), selfCheck: null, warnings: [], model: 'm' };
    },
    ...(o.ping === false
      ? {}
      : {
          async ping() {
            if (st.pingFail) throw st.pingFail;
            return { model: 'm' };
          },
        }),
  };
  return { provider, st };
}

test('owner: people — list, search, paging; block (the open session dies, only the right password is told why), unblock, delete with the typed login', async () => {
  const h = await boot({ env: { OWNER_KEY } });
  const { repos, db } = h.ctx;
  const people = ['anna', 'boris', 'clara'].map((l) => addUser(h, l));
  const [anna, boris, clara] = people as [(typeof people)[number], (typeof people)[number], (typeof people)[number]];
  people.forEach((p, i) => db.prepare('UPDATE users SET created_at = ? WHERE id = ?').run(Date.now() - (3 - i) * 1000, p.id));
  repos.users.setDisplayName(boris.id, 'Борис Петров');
  const o = await ownerIn(h);
  const logins = async (query: string): Promise<string[]> => ((await o.get(`/api/owner/users${query}`)).json.items as Array<{ login: string }>).map((u) => u.login);

  const list = (await o.get('/api/owner/users')).json;
  assert.equal(list.total, 3);
  assert.deepEqual(await logins(''), ['clara', 'boris', 'anna'], 'newest first');
  assert.deepEqual(Object.keys(list.items[0]).sort(), ['blockedAt', 'createdAt', 'displayName', 'hasAccess', 'historyCount', 'id', 'isOwner', 'lastSeenAt', 'login', 'sessions', 'status']);
  assert.ok(!/pass|hash|salt|settings/i.test(JSON.stringify(list)), 'nothing of the password or the settings is sent');
  assert.deepEqual(await logins('?q=bor'), ['boris']);
  assert.deepEqual(await logins(`?q=${encodeURIComponent('петров')}`), ['boris'], 'by the display name, any case');
  assert.deepEqual(await logins(`?q=${encodeURIComponent('ПЕТРОВ')}`), ['boris']);
  assert.deepEqual(await logins('?q=zzz'), []);
  assert.deepEqual(await logins('?limit=2&offset=2'), ['anna']);
  assert.equal((await o.get('/api/owner/users?limit=2&offset=2')).json.total, 3, 'the total is of everything found, not of the page');
  assert.equal((await o.get('/api/owner/users?limit=101')).status, 400);
  assert.equal((await o.get('/api/owner/users?status=bogus')).status, 400);

  // something to lose
  repos.history.insert(boris.id, { id: 'h-1', createdAt: new Date().toISOString(), task: { text: 'x', subject: 'algebra', textbookId: null } } as never, false);
  const session = await signIn(h, 'boris');
  assert.equal((await session.get('/api/me')).json.user.login, 'boris');
  const row = ((await o.get('/api/owner/users?q=boris')).json.items as Array<{ historyCount: number; sessions: number; lastSeenAt: string | null }>)[0];
  assert.equal(row?.historyCount, 1);
  assert.equal(row?.sessions, 1);
  assert.ok(row?.lastSeenAt, 'signing in counts as being seen');

  // block
  assert.equal((await o.post(`/api/owner/users/${boris.id}/block`, {})).status, 400, 'asks for confirmation');
  assert.equal((await o.post(`/api/owner/users/${boris.id}/block`, { confirm: false })).status, 400);
  assert.equal((await o.post(`/api/owner/users/${boris.id}/block`, { confirm: true })).status, 200);
  assert.equal((await session.get('/api/me')).json.user, null, 'the open session is dead at once');
  assert.equal((await session.get('/api/history')).status, 401);
  const fresh = new Client(h.base);
  const refused = await fresh.post('/api/auth/login', { login: 'boris', password: PASSWORD });
  assert.equal(refused.status, 403);
  assert.match(refused.json.error.message, /заблокирован/);
  assert.equal(fresh.has('sx_session'), false);
  const wrong = await fresh.post('/api/auth/login', { login: 'boris', password: 'not-the-password-1' });
  const nobody = await fresh.post('/api/auth/login', { login: 'nobody-here', password: 'not-the-password-1' });
  assert.equal(wrong.status, 401, 'a wrong password does not learn that the account is blocked');
  assert.equal(wrong.json.error.message, nobody.json.error.message);
  // a session that somehow survived is not accepted either (planted by hand: blocking removes them)
  const ghost = newSessionToken();
  repos.sessions.create(ghost.idHash, boris.id, Date.now() + DAY, 'test', 'ip');
  const intruder = new Client(h.base);
  intruder.plant('sx_session', ghost.token);
  assert.equal((await intruder.get('/api/me')).json.user, null);
  assert.equal((await intruder.get('/api/history')).status, 401);
  // nothing was deleted by blocking
  assert.ok(repos.users.byId(boris.id));
  assert.equal(count(h, 'SELECT COUNT(*) AS n FROM history WHERE user_id = ?', boris.id), 1);
  assert.deepEqual(await logins('?status=blocked'), ['boris']);
  assert.equal((await o.get('/api/owner/stats')).json.users.blocked, 1);
  const blocked = ((await o.get('/api/owner/users?status=blocked')).json.items as Array<{ status: string; blockedAt: string | null }>)[0];
  assert.equal(blocked?.status, 'blocked');
  assert.ok(blocked?.blockedAt);

  // unblock
  assert.equal((await o.post(`/api/owner/users/${boris.id}/unblock`, {})).status, 200);
  const back = await signIn(h, 'boris');
  assert.equal((await back.get('/api/me')).json.user.login, 'boris');
  assert.equal((await back.get('/api/history')).json.total, 1, 'the history is still there');
  assert.equal((await o.get('/api/owner/stats')).json.users.blocked, 0);

  // delete: the login has to be typed
  assert.equal((await o.del(`/api/owner/users/${boris.id}`, {})).status, 400);
  assert.equal((await o.del(`/api/owner/users/${boris.id}`, { confirm: 'anna' })).status, 400);
  assert.ok(repos.users.byId(boris.id), 'a wrong confirmation deletes nothing');
  assert.equal((await o.del(`/api/owner/users/${boris.id}`, { confirm: '  BORIS ' })).status, 200);
  assert.equal(repos.users.byId(boris.id), undefined);
  for (const table of ['sessions', 'history', 'favorites', 'key_activations']) assert.equal(count(h, `SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?`, boris.id), 0, table);
  assert.equal((await back.get('/api/me')).json.user, null, 'the deleted person is signed out');
  assert.equal((await o.del(`/api/owner/users/${boris.id}`, { confirm: 'boris' })).status, 404);
  assert.equal((await o.post('/api/owner/users/no-such-id/block', { confirm: true })).status, 404);
  assert.equal((await o.post('/api/owner/users/no-such-id/unblock', {})).status, 404);
  assert.deepEqual(await logins(''), ['clara', 'anna'], 'the others are untouched');
  assert.ok(repos.users.byId(anna.id) && repos.users.byId(clara.id));
});

test('keys: made by preset or exact date, validated, shown once, stored only as a hash', async () => {
  const h = await boot({ env: { OWNER_KEY } });
  const o = await ownerIn(h);
  const make = (body: Record<string, unknown>) => o.post('/api/owner/keys', { maxActivations: 1, ...body });

  const first = await make({ preset: '7d', label: '  Класс 7Б  ' });
  assert.equal(first.status, 201);
  const plain = first.json.key as string;
  assert.match(plain, /^SVX(-[0-9A-HJKMNP-TV-Z]{4}){5}$/);
  const item = first.json.item;
  assert.deepEqual(Object.keys(item).sort(), ['activations', 'createdAt', 'expiresAt', 'hint', 'id', 'label', 'maxActivations', 'revokedAt', 'status']);
  assert.equal(item.label, 'Класс 7Б');
  assert.equal(item.status, 'active');
  assert.equal(item.maxActivations, 1);
  assert.equal(item.activations, 0);
  assert.equal(Date.parse(item.expiresAt) - Date.parse(item.createdAt), 7 * DAY);

  // after this answer the key exists nowhere in readable form
  const normalized = normalizeAccessKey(plain) as string;
  assert.equal(item.hint, normalized.slice(0, 4));
  const dump = dumpDatabase(h);
  for (const readable of [plain, normalized, normalized.toLowerCase(), plain.toLowerCase()]) assert.ok(!dump.includes(readable), 'not in the database');
  assert.ok(dump.includes(hashAccessKey(normalized)), 'its hash is');
  const listed = JSON.stringify((await o.get('/api/owner/keys')).json);
  assert.ok(!listed.includes(plain) && !listed.includes(normalized), 'not in the list');
  assert.notEqual((await make({ preset: '7d' })).json.key, plain, 'every key is new');

  // every ready-made lifetime, an exact date, no end
  for (const p of KEY_PRESETS) {
    if (p.id === 'custom' || p.id === 'never') continue;
    const r = await make({ preset: p.id });
    assert.equal(r.status, 201, p.id);
    assert.equal(Date.parse(r.json.item.expiresAt) - Date.parse(r.json.item.createdAt), p.days * DAY, p.id);
  }
  const date = new Date(Date.now() + 2 * DAY).toISOString();
  const custom = await make({ preset: 'custom', expiresAt: date });
  assert.equal(custom.status, 201);
  assert.equal(custom.json.item.expiresAt, date);
  const forever = await make({ preset: 'never', maxActivations: 50 });
  assert.equal(forever.status, 201);
  assert.equal(forever.json.item.expiresAt, null);
  assert.equal(forever.json.item.maxActivations, 50);

  // what is refused
  const refused: Array<Record<string, unknown>> = [
    { preset: 'custom' },
    { preset: 'custom', expiresAt: 'tomorrow' },
    { preset: 'custom', expiresAt: new Date(Date.now() - 1000).toISOString() },
    { preset: 'custom', expiresAt: new Date(Date.now() + 30_000).toISOString() },
    { preset: 'custom', expiresAt: new Date(Date.now() + 11 * 365 * DAY).toISOString() },
    { preset: '2d' },
    {},
    { preset: '7d', maxActivations: 0 },
    { preset: '7d', maxActivations: 10_001 },
    { preset: '7d', maxActivations: 1.5 },
    { preset: '7d', label: 'x'.repeat(61) },
  ];
  const before = count(h, 'SELECT COUNT(*) AS n FROM access_keys');
  for (const body of refused) assert.equal((await make(body)).status, 400, JSON.stringify(body));
  assert.equal(count(h, 'SELECT COUNT(*) AS n FROM access_keys'), before, 'a refused request makes no key');
});

test('keys: the list by status, the owner\'s numbers, who activated what; every key unique', async () => {
  const h = await boot({ env: { OWNER_KEY } });
  const o = await ownerIn(h);
  addUser(h, 'anna');
  const anna = await signIn(h, 'anna');
  const make = async (body: Record<string, unknown>) => (await o.post('/api/owner/keys', { maxActivations: 1, ...body })).json as { key: string; item: { id: string } };

  const active = await make({ preset: '7d', label: 'жив' });
  const used = await make({ preset: '30d', label: 'использован' });
  const expired = await make({ preset: '1d', label: 'истёк' });
  const revoked = await make({ preset: '90d', label: 'отозван' });
  assert.equal((await anna.post('/api/me/key', { key: used.key })).status, 200);
  h.ctx.db.prepare('UPDATE access_keys SET expires_at = ? WHERE id = ?').run(Date.now() - 1000, expired.item.id);
  assert.equal((await o.post(`/api/owner/keys/${revoked.item.id}/revoke`, { confirm: true })).status, 200);

  const ids = async (status: string): Promise<string[]> => ((await o.get(`/api/owner/keys${status}`)).json.items as Array<{ id: string }>).map((k) => k.id);
  assert.deepEqual(await ids('?status=active'), [active.item.id]);
  assert.deepEqual(await ids('?status=used'), [used.item.id]);
  assert.deepEqual(await ids('?status=expired'), [expired.item.id]);
  assert.deepEqual(await ids('?status=revoked'), [revoked.item.id]);
  assert.deepEqual(await ids(''), [revoked.item.id, expired.item.id, used.item.id, active.item.id], 'newest first');
  assert.equal((await o.get('/api/owner/keys')).json.total, 4);
  assert.equal((await o.get('/api/owner/keys?status=nope')).status, 400);
  assert.deepEqual((await o.get('/api/owner/keys?limit=1&offset=1')).json.items.map((k: { id: string }) => k.id), [expired.item.id]);
  const byStatus = Object.fromEntries(((await o.get('/api/owner/keys')).json.items as Array<{ status: string; label: string }>).map((k) => [k.label, k.status]));
  assert.deepEqual(byStatus, { жив: 'active', использован: 'used', истёк: 'expired', отозван: 'revoked' });
  assert.deepEqual((await o.get('/api/owner/stats')).json.keys, { created: 4, used: 1, active: 1, revoked: 1, expired: 1 });

  // who activated a key: logins and times, nothing else
  const acts = (await o.get(`/api/owner/keys/${used.item.id}/activations`)).json.items as Array<Record<string, string>>;
  assert.equal(acts.length, 1);
  assert.deepEqual(Object.keys(acts[0] as object).sort(), ['activatedAt', 'login']);
  assert.equal(acts[0]?.login, 'anna');
  assert.equal((await o.get(`/api/owner/keys/${active.item.id}/activations`)).json.items.length, 0);
  assert.equal((await o.get('/api/owner/keys/no-such-key/activations')).status, 404);
  assert.equal(((await o.get('/api/owner/users?q=anna')).json.items as Array<{ hasAccess: boolean }>)[0]?.hasAccess, true);

  const seen = new Set<string>();
  for (let i = 0; i < 40; i++) seen.add((await make({ preset: '1d' })).key);
  assert.equal(seen.size, 40);
});

test('access keys: a live key raises the daily limit; revoking, expiry and use-up take it away at once', async () => {
  const h = await boot({ env: { OWNER_KEY } });
  const o = await ownerIn(h);
  const L = h.ctx.config.limits;
  assert.ok(L.dailySolveKey > L.dailySolveUser);
  addUser(h, 'anna');
  addUser(h, 'boris');
  addUser(h, 'clara');
  const [anna, boris, clara] = await Promise.all([signIn(h, 'anna'), signIn(h, 'boris'), signIn(h, 'clara')]);
  const guest = new Client(h.base);
  const limit = async (c: Client): Promise<number> => (await c.get('/api/usage')).json.limit as number;
  assert.equal(await limit(anna), L.dailySolveUser);

  const one = (await o.post('/api/owner/keys', { preset: '30d', maxActivations: 1 })).json as { key: string; item: { id: string } };
  assert.equal((await guest.post('/api/me/key', { key: one.key })).status, 401, 'a guest has no account to give it to');
  assert.equal((await anna.post('/api/me/key', { key: 'SVX-AAAA-AAAA-AAAA-AAAA-AAAA' })).status, 404);
  assert.equal((await anna.post('/api/me/key', { key: 'junk' })).status, 404);
  assert.equal((await anna.post('/api/me/key', { key: '' })).status, 400);
  assert.equal((await anna.post('/api/me/key', {})).status, 400);
  assert.equal(await limit(anna), L.dailySolveUser, 'wrong keys change nothing');

  // typed any way a person would
  const ok = await anna.post('/api/me/key', { key: one.key.slice(4).toLowerCase().replaceAll('-', ' ') });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.access.active, true);
  assert.equal(ok.json.access.dailyLimit, L.dailySolveKey);
  assert.equal(ok.json.access.keys, 1);
  assert.ok(Date.parse(ok.json.access.until) > Date.now() + 29 * DAY);
  assert.equal(await limit(anna), L.dailySolveKey);
  assert.equal((await anna.get('/api/me')).json.access.active, true);
  assert.equal(await limit(boris), L.dailySolveUser, 'other accounts are not touched');
  assert.equal(await limit(guest), L.dailySolveGuest);

  // the one activation is spent; the person who used it is told so too
  const again = await anna.post('/api/me/key', { key: one.key });
  assert.equal(again.status, 409);
  assert.match(again.json.error.message, /уже активировали/);
  const spent = await boris.post('/api/me/key', { key: one.key });
  assert.equal(spent.status, 409);
  assert.match(spent.json.error.message, /активаци/);
  assert.equal(await limit(boris), L.dailySolveUser);

  // revoked: gone at once, for the person who had it
  assert.equal((await o.post(`/api/owner/keys/${one.item.id}/revoke`, {})).status, 400, 'asks for confirmation');
  const rv = await o.post(`/api/owner/keys/${one.item.id}/revoke`, { confirm: true });
  assert.equal(rv.status, 200);
  assert.equal(rv.json.item.status, 'revoked');
  assert.equal(await limit(anna), L.dailySolveUser);
  assert.equal((await anna.get('/api/me')).json.access.active, false);
  assert.equal((await o.post(`/api/owner/keys/${one.item.id}/revoke`, { confirm: true })).status, 409, 'already revoked');
  assert.equal((await o.post('/api/owner/keys/no-such-key/revoke', { confirm: true })).status, 404);
  assert.match((await boris.post('/api/me/key', { key: one.key })).json.error.message, /отозван/);

  // expired: gone at once too
  const dated = (await o.post('/api/owner/keys', { preset: '1d', maxActivations: 5 })).json as { key: string; item: { id: string } };
  assert.equal((await boris.post('/api/me/key', { key: dated.key })).status, 200);
  assert.equal(await limit(boris), L.dailySolveKey);
  h.ctx.db.prepare('UPDATE access_keys SET expires_at = ? WHERE id = ?').run(Date.now() - 1000, dated.item.id);
  assert.equal(await limit(boris), L.dailySolveUser);
  assert.equal((await boris.get('/api/me')).json.access.active, false);
  const late = await clara.post('/api/me/key', { key: dated.key });
  assert.equal(late.status, 409);
  assert.match(late.json.error.message, /истёк/);

  // a key without an end, and two keys at once: the longer one counts
  const forever = (await o.post('/api/owner/keys', { preset: 'never', maxActivations: 5 })).json as { key: string };
  const month = (await o.post('/api/owner/keys', { preset: '30d', maxActivations: 5 })).json as { key: string };
  assert.equal((await clara.post('/api/me/key', { key: month.key })).json.access.keys, 1);
  const both = await clara.post('/api/me/key', { key: forever.key });
  assert.equal(both.json.access.keys, 2);
  assert.equal(both.json.access.until, null, 'one of them never ends');
  assert.equal(both.json.access.active, true);
  assert.equal(await limit(clara), L.dailySolveKey);
});

test('access keys: several people at once cannot use more activations than the key has', async () => {
  const h = await boot({ env: { OWNER_KEY } });
  const o = await ownerIn(h);
  const names = ['u1', 'u2', 'u3', 'u4', 'u5', 'u6'];
  names.forEach((n) => addUser(h, n));
  const clients = await Promise.all(names.map((n) => signIn(h, n)));
  const one = (await o.post('/api/owner/keys', { preset: '7d', maxActivations: 1 })).json as { key: string; item: { id: string } };
  const three = (await o.post('/api/owner/keys', { preset: '7d', maxActivations: 3 })).json as { key: string; item: { id: string } };

  const r1 = await Promise.all(clients.map((c) => c.post('/api/me/key', { key: one.key })));
  assert.deepEqual(r1.map((r) => r.status).sort(), [200, 409, 409, 409, 409, 409]);
  const r3 = await Promise.all(clients.map((c) => c.post('/api/me/key', { key: three.key })));
  assert.equal(r3.filter((r) => r.status === 200).length, 3);
  assert.equal(count(h, 'SELECT COUNT(*) AS n FROM key_activations WHERE key_id = ?', one.item.id), 1);
  assert.equal(count(h, 'SELECT COUNT(*) AS n FROM key_activations WHERE key_id = ?', three.item.id), 3);
  assert.equal(count(h, 'SELECT activations AS n FROM access_keys WHERE id = ?', three.item.id), 3);
  // the same person pressing twice at once
  const five = (await o.post('/api/owner/keys', { preset: '7d', maxActivations: 5 })).json as { key: string; item: { id: string } };
  const twice = await Promise.all([1, 2].map(() => (clients[0] as Client).post('/api/me/key', { key: five.key })));
  assert.deepEqual(twice.map((r) => r.status).sort(), [200, 409]);
  assert.equal(count(h, 'SELECT COUNT(*) AS n FROM key_activations WHERE key_id = ?', five.item.id), 1);
});

test('access keys: ten wrong keys an hour for one person; others behind the same address are not locked out', async () => {
  const h = await boot({ env: { OWNER_KEY } });
  const o = await ownerIn(h);
  addUser(h, 'anna');
  addUser(h, 'boris');
  const anna = await signIn(h, 'anna');
  const boris = await signIn(h, 'boris');
  const good = (await o.post('/api/owner/keys', { preset: '7d', maxActivations: 5 })).json as { key: string };
  for (let i = 0; i < 10; i++) assert.equal((await anna.post('/api/me/key', { key: `SVX-AAAA-AAAA-AAAA-AAAA-${1000 + i}` })).status, 404);
  const locked = await anna.post('/api/me/key', { key: good.key });
  assert.equal(locked.status, 429, 'even the right key waits');
  assert.ok(locked.json.error.retryAfterSec > 0);
  assert.equal((await boris.post('/api/me/key', { key: good.key })).status, 200, 'a school behind one address is not locked out by one person');
});

test('registration with a key: required on a server that is closed without one, optional otherwise; a key that does not fit leaves no account', async () => {
  // closed without an invitation
  const closed = await boot({ env: { OWNER_KEY, REGISTRATION_REQUIRES_KEY: 'true' } });
  const o = await ownerIn(closed);
  assert.equal((await new Client(closed.base).get('/api/config')).json.features.registrationKey, true);
  const single = (await o.post('/api/owner/keys', { preset: '7d', maxActivations: 1 })).json as { key: string; item: { id: string } };
  const reg = (login: string, accessKey?: string) => new Client(closed.base).post('/api/auth/register', { login, password: PASSWORD, ...(accessKey !== undefined ? { accessKey } : {}) });
  assert.equal((await reg('nokey')).status, 400);
  assert.equal((await reg('nokey2', '   ')).status, 400);
  assert.equal((await reg('badshape', '!!!')).status, 400);
  const wrong = await reg('wrongkey', 'SVX-AAAA-AAAA-AAAA-AAAA-AAAA');
  assert.equal(wrong.status, 404);
  const made = await reg('invited', single.key);
  assert.equal(made.status, 201);
  assert.equal(made.json.access.active, true);
  assert.equal(made.json.access.dailyLimit, closed.ctx.config.limits.dailySolveKey);
  const used = await reg('latecomer', single.key);
  assert.equal(used.status, 409);
  for (const login of ['nokey', 'nokey2', 'badshape', 'wrongkey', 'latecomer']) assert.equal(closed.ctx.repos.users.byLogin(login), undefined, `${login}: no account was left behind`);
  assert.ok(closed.ctx.repos.users.byLogin('invited'));
  assert.equal(count(closed, 'SELECT activations AS n FROM access_keys WHERE id = ?', single.item.id), 1);

  // open to everyone: a key is a gift, not a ticket
  const open = await boot({ env: { OWNER_KEY } });
  const o2 = await ownerIn(open);
  assert.equal((await new Client(open.base).get('/api/config')).json.features.registrationKey, false);
  const gift = (await o2.post('/api/owner/keys', { preset: '30d', maxActivations: 1 })).json as { key: string };
  const plainReg = await new Client(open.base).post('/api/auth/register', { login: 'plain', password: PASSWORD });
  assert.equal(plainReg.status, 201);
  assert.equal(plainReg.json.access.active, false);
  assert.equal((await new Client(open.base).post('/api/auth/register', { login: 'typo', password: PASSWORD, accessKey: 'SVX-AAAA-AAAA-AAAA-AAAA-AAAA' })).status, 404);
  assert.equal(open.ctx.repos.users.byLogin('typo'), undefined, 'a wrong optional key stops the registration too, it is not silently ignored');
  const withKey = await new Client(open.base).post('/api/auth/register', { login: 'gifted', password: PASSWORD, accessKey: gift.key });
  assert.equal(withKey.status, 201);
  assert.equal(withKey.json.access.active, true);
});

/** The numbers of the panel */
test('the owner sees real numbers: people, keys, AI calls, request times, errors, and a live check of a provider', async () => {
  const cfg = loadConfig({});
  const main = fake('anthropic');
  const off = fake('openai', { available: false });
  const bare = fake('gemini', { ping: false });
  const h = await boot({ env: { OWNER_KEY }, over: { ai: { ...cfg.ai, defaultProvider: 'anthropic' } }, providers: [createLocalProvider(), main.provider, off.provider, bare.provider] });
  // a route that fails on purpose: a server error has to show up in the numbers, without its text
  h.ctx.app.router.get('/api/test/boom', () => {
    throw new Error('boom: sk-abcdefghijklmnop12345 and the secret words');
  });
  const o = await ownerIn(h);
  const stats = async () => (await o.get('/api/owner/stats')).json;
  const status = async () => (await o.get('/api/owner/status')).json;
  const aiOf = (s: { ai: Array<{ id: string }> }, id: string) => s.ai.find((x) => x.id === id) as Record<string, unknown>;

  addUser(h, 'anna');
  addUser(h, 'boris');
  addUser(h, 'clara');
  assert.deepEqual((await stats()).users, { total: 3, active: 0, blocked: 0, newToday: 3, activeDays: 7 });
  assert.deepEqual((await stats()).keys, { created: 0, used: 0, active: 0, revoked: 0, expired: 0 });
  assert.deepEqual((await stats()).ai, { total: 0, today: 0, solveTotal: 0, ocrTotal: 0 });
  assert.equal((await stats()).errors24h, 0);

  const anna = await signIn(h, 'anna');
  const q = (n: number) => solveBody({ text: `Назовите столицу государства номер ${n}`, subject: 'geography', grade: 5 }, { provider: 'anthropic' });
  assert.equal((await anna.post('/api/solve', q(1))).status, 200);
  assert.equal((await anna.post('/api/solve', q(1))).status, 200, 'served from the cache');
  assert.equal((await anna.post('/api/solve', q(2))).status, 200);
  assert.equal((await anna.post('/api/solve', solveBody())).status, 200, 'the built-in solver');
  assert.equal(main.st.solves, 2);
  const s1 = await stats();
  assert.equal(s1.users.active, 1, 'signing in counts as being active');
  assert.deepEqual(s1.ai, { total: 2, today: 2, solveTotal: 2, ocrTotal: 0 }, 'only calls to a paid provider are counted, not the cache and not the built-in solver');

  let st = await status();
  assert.equal(st.server.state, 'ok');
  assert.ok(st.server.uptimeSec >= 0);
  assert.equal(st.server.node, process.version);
  assert.equal(st.database.state, 'ok');
  assert.equal(st.database.users, 3);
  assert.equal(st.database.journal, 'memory');
  assert.equal(st.database.sizeBytes, null);
  assert.equal(st.storage.mode, 'ephemeral', 'nothing was set up to keep the data');
  assert.equal(st.storage.state, 'warn');
  assert.ok(st.api.requests >= 6);
  assert.equal(typeof st.api.p50Ms, 'number');
  assert.equal(st.api.errors, 0);
  assert.deepEqual(st.ai.map((x: { id: string }) => x.id).sort(), ['anthropic', 'gemini', 'openai'], 'the built-in solver is not an AI provider');
  assert.equal(aiOf(st, 'anthropic').state, 'ok');
  assert.equal(aiOf(st, 'anthropic').ok, 2);
  assert.equal(aiOf(st, 'anthropic').fail, 0);
  assert.equal(typeof aiOf(st, 'anthropic').avgMs, 'number');
  assert.equal(aiOf(st, 'openai').state, 'off');
  assert.equal(aiOf(st, 'openai').reason, 'не задан ключ');
  assert.equal(aiOf(st, 'gemini').state, 'unknown', 'no call yet: nothing is claimed');

  // a server error
  assert.equal((await new Client(h.base).get('/api/test/boom')).status, 500);
  st = await status();
  assert.equal(st.api.errors, 1);
  assert.ok(st.api.lastErrorAt);
  assert.equal(st.errors[0].area, 'api');
  assert.equal(st.errors[0].code, 'internal');
  assert.equal(st.errors[0].detail, 'GET /api/test/boom');
  assert.ok(!JSON.stringify(st).includes('secret words') && !JSON.stringify(st).includes('sk-abcdef'), 'the text of an exception never reaches the panel');
  assert.equal((await stats()).errors24h, 1);

  // a provider that fails: the built-in solver steps in for the person, the panel learns the kind of failure but not the task
  main.st.fail = new ProviderError('auth', 'bad key sk-should-never-be-shown', 401);
  const fell = await anna.post('/api/solve', solveBody({ text: 'Решите уравнение 3x + 5 = 20' }, { provider: 'anthropic' }));
  assert.equal(fell.status, 200);
  assert.ok(fell.json.result.warnings.some((w: string) => w.includes('не ответил')), JSON.stringify(fell.json.result.warnings));
  st = await status();
  assert.equal(aiOf(st, 'anthropic').state, 'error');
  assert.equal(aiOf(st, 'anthropic').lastKind, 'auth');
  assert.equal(aiOf(st, 'anthropic').fail, 1);
  assert.equal(st.errors[0].area, 'ai');
  assert.equal(st.errors[0].code, 'auth');
  assert.match(st.errors[0].message, /Fake anthropic.*auth/);
  const text = JSON.stringify(st);
  assert.ok(!text.includes('3x + 5') && !text.includes('should-never-be-shown'), 'neither the task nor the provider\'s own message');
  assert.equal((await stats()).ai.solveTotal, 2, 'a failed call is not billed');

  // the live check: a real tiny request to the provider, and the answer is shown at once
  main.st.fail = null;
  const check = (provider: string) => o.post('/api/owner/status/ai-check', { provider });
  assert.equal((await check('anthropic')).json.state, 'ok');
  main.st.pingFail = new ProviderError('rate', 'slow down', 429);
  assert.equal((await check('anthropic')).json.state, 'warn', 'a busy provider is a warning, not a fault');
  main.st.pingFail = new ProviderError('auth', 'no', 401);
  const bad = (await check('anthropic')).json;
  assert.equal(bad.state, 'error');
  assert.equal(bad.lastKind, 'auth');
  main.st.pingFail = null;
  assert.equal((await check('anthropic')).json.state, 'ok');
});

test('the live check of a provider: only real, configured ones that can be checked; and not more than six a minute', async () => {
  const h = await boot({ env: { OWNER_KEY }, providers: [createLocalProvider(), fake('anthropic').provider, fake('openai', { available: false }).provider, fake('gemini', { ping: false }).provider] });
  const o = await ownerIn(h);
  const check = (provider: unknown) => o.post('/api/owner/status/ai-check', { provider });
  assert.equal((await check('nope')).status, 404);
  assert.equal((await check('local')).status, 404, 'the built-in solver is not a provider to check');
  const off = await check('openai');
  assert.equal(off.status, 409);
  assert.match(off.json.error.message, /не задан ключ/);
  assert.equal((await check('gemini')).status, 409, 'cannot be checked');
  assert.equal((await check(7)).status, 400, 'a malformed request is refused before it costs anything');
  assert.equal((await check('anthropic')).status, 200);
  assert.equal((await check('anthropic')).status, 200, 'the sixth request of the minute is the last one');
  assert.equal((await check('anthropic')).status, 429, 'the seventh waits');
  assert.equal((await new Client(h.base).post('/api/owner/status/ai-check', { provider: 'anthropic' })).status, 401);
});

test('the storage line tells the truth about whether the data survives a restart', async () => {
  const volatile = await boot({ env: { OWNER_KEY } });
  const s1 = (await (await ownerIn(volatile)).get('/api/owner/status')).json.storage;
  assert.equal(s1.mode, 'ephemeral');
  assert.equal((await new Client(volatile.base).get('/api/config')).json.durableStorage, false);
  const kept = await boot({ env: { OWNER_KEY, DATA_PERSISTENT: 'true' } });
  const s2 = (await (await ownerIn(kept)).get('/api/owner/status')).json.storage;
  assert.equal(s2.mode, 'durable');
  assert.equal(s2.kind, 'disk');
  assert.equal(s2.state, 'ok');
  assert.equal((await new Client(kept.base).get('/api/config')).json.durableStorage, true);
});

test('the journal: every owner action, newest first, who-what-when without any secret, in pages', async () => {
  const h = await boot({ env: { OWNER_KEY } });
  const anna = addUser(h, 'anna');
  await new Client(h.base).post('/api/owner/login', { key: 'wrongly-typed-key-ABC123xyz' });
  const o = await ownerIn(h);
  const made = (await o.post('/api/owner/keys', { preset: '7d', maxActivations: 2, label: 'Класс 7Б' })).json as { key: string; item: { id: string; hint: string } };
  await o.post(`/api/owner/users/${anna.id}/block`, { confirm: true });
  await o.post(`/api/owner/users/${anna.id}/unblock`, {});
  await o.post(`/api/owner/keys/${made.item.id}/revoke`, { confirm: true });
  const NEXT = 'amber-falcon-58-river-stone-q';
  await o.post('/api/owner/key/rotate', { current: OWNER_KEY, next: NEXT });
  await o.post('/api/owner/logout');
  const fresh = await ownerIn(h, NEXT);

  const log = (await fresh.get('/api/owner/log')).json as { items: Array<{ id: number; at: string; action: string; target: string | null; detail: string | null }>; total: number };
  assert.deepEqual(
    log.items.map((i) => i.action).reverse(),
    ['owner.create', 'owner.login.fail', 'owner.login', 'key.create', 'user.block', 'user.unblock', 'key.revoke', 'owner.key.rotate', 'owner.logout', 'owner.login'],
  );
  assert.equal(log.total, 10);
  assert.deepEqual(Object.keys(log.items[0] as object).sort(), ['action', 'at', 'detail', 'id', 'target']);
  assert.ok(log.items.every((it, i) => i === 0 || (log.items[i - 1] as { id: number }).id > it.id), 'newest first');
  const byAction = (a: string) => log.items.find((i) => i.action === a);
  assert.equal(byAction('user.block')?.target, '@anna');
  // the journal names a key by the first group the list shows too (never more of it), and says the lifetime in words
  assert.equal(byAction('key.create')?.target, `SVX-${made.item.hint}`);
  assert.match(byAction('key.create')?.target ?? '', /^SVX-[0-9A-HJKMNP-TV-Z]{4}$/);
  assert.match(byAction('key.create')?.detail ?? '', /7 дней/);
  assert.equal(byAction('key.revoke')?.target, `SVX-${made.item.hint}`);
  assert.ok(Date.parse(byAction('owner.login')?.at ?? '') > Date.now() - 60_000);

  const page = (await fresh.get('/api/owner/log?limit=3&offset=3')).json;
  assert.equal(page.items.length, 3);
  assert.equal(page.total, 10);
  assert.deepEqual(page.items.map((i: { id: number }) => i.id), log.items.slice(3, 6).map((i) => i.id));
  assert.equal((await fresh.get('/api/owner/log?limit=1000')).status, 400);

  const text = JSON.stringify(log);
  for (const secret of [OWNER_KEY, NEXT, made.key, normalizeAccessKey(made.key) as string, 'wrongly-typed-key-ABC123xyz', fresh.value('sx_owner') as string]) assert.ok(!text.includes(secret), 'no secret in the journal');
  assert.ok(!dumpDatabase(h).includes('wrongly-typed-key-ABC123xyz'), 'a mistyped key is not kept either');
});
