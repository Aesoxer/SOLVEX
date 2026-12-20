/**
 * The owner's panel tied to one account (OWNER_LOGIN): the account has no password of its own — the owner's key is the password —
 * and the same sign-in opens the panel. Nobody else can use or register that login, and the entry is shown to that account alone.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig, ownerLogin } from '../src/server/config.ts';
import { newSessionToken } from '../src/server/auth.ts';
import { OWNER_KEY, PASSWORD, Client, addUser, boot, dumpDatabase, ownerIn, signIn } from './helpers.ts';
import type { Harness } from './helpers.ts';

const LOGIN = 'aesox';
const bound = { OWNER_KEY, OWNER_LOGIN: LOGIN };

const register = (c: Client, login: string, accessKey?: string) => c.post('/api/auth/register', { login, password: PASSWORD, displayName: null, ...(accessKey !== undefined ? { accessKey } : {}) });
/** the owner's sign-in: the login and the key instead of a password */
const keyLogin = (c: Client, key: string = OWNER_KEY) => c.post('/api/auth/login', { login: LOGIN, password: key });
/** a browser that holds a session of the given account without going through the sign-in (for accounts that exist from before) */
function holdSession(h: Harness, userId: string): Client {
  const { token, idHash } = newSessionToken();
  h.ctx.repos.sessions.create(idHash, userId, Date.now() + 86400_000, 'test', 'iphash');
  const c = new Client(h.base);
  c.plant('sx_session', token, '/');
  return c;
}

test('OWNER_LOGIN is read like a login: "@Aesox " is aesox, nonsense is ignored (and said so), empty means no account is required', () => {
  assert.deepEqual(ownerLogin('@Aesox '), { login: 'aesox', invalid: false });
  assert.deepEqual(ownerLogin('aesox'), { login: 'aesox', invalid: false });
  assert.deepEqual(ownerLogin(undefined), { login: '', invalid: false });
  assert.deepEqual(ownerLogin('   '), { login: '', invalid: false });
  assert.deepEqual(ownerLogin('a b'), { login: '', invalid: true });
  assert.deepEqual(ownerLogin('ab'), { login: '', invalid: true });
  assert.deepEqual(ownerLogin('имя'), { login: '', invalid: true });
  assert.equal(loadConfig({ OWNER_LOGIN: '@Aesox' }).owner.login, 'aesox');
  assert.equal(loadConfig({ OWNER_LOGIN: 'no way' }).owner.loginInvalid, true);
});

test('tied panel: the public config says that an account is required but never which one', async () => {
  const h = await boot({ env: bound });
  const cfg = await new Client(h.base).get('/api/config');
  assert.equal(cfg.json.features.owner, true);
  assert.equal(cfg.json.features.ownerBound, true);
  assert.ok(!JSON.stringify(cfg.json).toLowerCase().includes(LOGIN), 'the owner login is not in the public config');
  const free = await boot({ env: { OWNER_KEY } });
  assert.equal((await new Client(free.base).get('/api/config')).json.features.ownerBound, false);
});

test('tied panel: the key alone at the panel does not open it — a guest and another account get 403 before the key is even looked at', async () => {
  const h = await boot({ env: bound });
  addUser(h, 'anna');
  const guest = new Client(h.base);
  let st = (await guest.get('/api/owner/state')).json;
  assert.deepEqual({ enabled: st.enabled, loggedIn: st.loggedIn, account: st.account }, { enabled: true, loggedIn: false, account: 'none' });

  // ten times the RIGHT key, and always 403 (never 429): this door does not spend the counters of wrong keys
  for (let i = 0; i < 10; i++) {
    const r = await guest.post('/api/owner/login', { key: OWNER_KEY });
    assert.equal(r.status, 403);
    assert.equal(r.json.error.code, 'forbidden');
    assert.ok(!JSON.stringify(r.json).toLowerCase().includes(LOGIN), 'the message does not name the account');
  }
  assert.equal(guest.has('sx_owner'), false, 'no owner cookie was given');

  const anna = await signIn(h, 'anna');
  st = (await anna.get('/api/owner/state')).json;
  assert.equal(st.account, 'wrong');
  assert.equal((await anna.post('/api/owner/login', { key: OWNER_KEY })).status, 403);
  assert.equal(anna.has('sx_owner'), false);
});

test('owner account: the login and the key open the account AND the panel at once; the account is made on the first sign-in', async () => {
  const h = await boot({ env: bound });
  assert.equal(h.ctx.repos.users.byLogin(LOGIN), undefined, 'nothing exists before the owner comes');
  const c = new Client(h.base);

  const wrong = await keyLogin(c, 'a-wrong-key-of-enough-length');
  assert.equal(wrong.status, 401);
  assert.equal(wrong.json.error.message, 'Неверный логин или пароль', 'the same words as for any wrong password');
  assert.equal(h.ctx.repos.users.byLogin(LOGIN), undefined, 'a wrong key makes no account');
  assert.equal(c.has('sx_session'), false);

  const ok = await keyLogin(c);
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(ok.json.user.login, LOGIN);
  assert.equal(ok.json.ownerPanel, 'ready');
  assert.equal(ok.json.access.active, false, 'the owner key is a proof, not an access key: no extra requests');
  assert.ok(c.has('sx_session') && c.has('sx_owner'), 'both sessions are given: the account and the panel');
  assert.equal((await c.get('/api/owner/stats')).status, 200, 'the panel is open without a second key');
  const st = (await c.get('/api/owner/state')).json;
  assert.deepEqual({ loggedIn: st.loggedIn, account: st.account }, { loggedIn: true, account: 'ok' });
  assert.equal((await c.get('/api/me')).json.ownerPanel, 'ready');

  // nothing in the database could open the account without the key: the stored password is random, and the key itself is nowhere
  const row = h.ctx.repos.users.byLogin(LOGIN);
  assert.ok(row);
  assert.ok(!dumpDatabase(h).includes(OWNER_KEY));
  for (const guess of [PASSWORD, LOGIN]) assert.equal((await keyLogin(new Client(h.base), guess)).status, 401); // (three wrong keys so far: below the limit of five)

  // a second device signs in with the same key and does not sign the first one out
  const second = new Client(h.base);
  assert.equal((await keyLogin(second)).status, 200);
  assert.equal(h.ctx.repos.users.byLogin(LOGIN)?.id, row.id, 'the same account');
  assert.equal((await c.get('/api/owner/stats')).status, 200);
  assert.equal((await second.get('/api/owner/stats')).status, 200);
  const journal = (await c.get('/api/owner/log')).json.items as Array<{ action: string }>;
  assert.ok(journal.some((x) => x.action === 'owner.login'), 'the sign-in is in the journal');
});

test('owner account: signing out of the account (or switching to another) shuts the panel at once, the owner cookie alone opens nothing', async () => {
  const h = await boot({ env: bound });
  const anna = addUser(h, 'anna');
  const c = new Client(h.base);
  assert.equal((await keyLogin(c)).status, 200);
  const ownerCookie = c.value('sx_owner') as string;

  const other = new Client(h.base);
  assert.equal((await keyLogin(other)).status, 200);
  other.plant('sx_owner', ownerCookie, '/api/owner');
  assert.equal((await other.get('/api/owner/stats')).status, 200);
  await other.post('/api/auth/logout');
  const losing = await other.get('/api/owner/stats');
  assert.equal(losing.status, 401);
  assert.equal(losing.json.error.code, 'owner_required');
  const st = (await other.get('/api/owner/state')).json;
  assert.deepEqual({ loggedIn: st.loggedIn, account: st.account }, { loggedIn: false, account: 'none' });

  // the owner cookie in a browser where somebody else is signed in
  const swap = holdSession(h, anna.id);
  swap.plant('sx_owner', ownerCookie, '/api/owner');
  assert.equal((await swap.get('/api/owner/stats')).status, 401, 'another account with the owner cookie is not the owner');
  assert.equal((await swap.get('/api/owner/state')).json.account, 'wrong');

  // and the original browser is untouched
  assert.equal((await c.get('/api/owner/stats')).status, 200);
});

test('owner account: the login cannot be registered, and wrong keys at sign-in spend the same allowance as wrong keys at the panel', async () => {
  const h = await boot({ env: bound });
  const stranger = new Client(h.base);
  for (const key of [undefined, 'whatever', OWNER_KEY, 'SVX-AAAA-AAAA-AAAA-AAAA-AAAA']) {
    const r = await register(stranger, LOGIN, key);
    assert.equal(r.status, 403, `registration of the reserved login, key ${key ?? '(none)'}`);
    assert.match(r.json.error.message, /принадлежит владельцу/);
  }
  assert.equal(h.ctx.repos.users.byLogin(LOGIN), undefined, 'a registration never makes it, not even with the right key');
  assert.equal((await register(new Client(h.base), 'boris')).status, 201, 'ordinary logins are not asked for anything');

  const owner = new Client(h.base);
  assert.equal((await keyLogin(owner)).status, 200);
  for (let i = 0; i < 5; i++) assert.equal((await keyLogin(stranger, `wrong-key-number-${i}-xxxxxx`)).status, 401);
  const refused = await keyLogin(stranger);
  assert.equal(refused.status, 429, 'the sixth try is turned away even with the right key');
  assert.equal(refused.json.error.code, 'rate_limited');
  assert.equal((await owner.post('/api/owner/login', { key: OWNER_KEY })).status, 429, 'the panel door shares the counters');
});

test('owner account: nobody else is told anything about the panel', async () => {
  const h = await boot({ env: bound });
  addUser(h, 'boris');
  const boris = await signIn(h, 'boris');
  assert.equal((await boris.get('/api/me')).json.ownerPanel, null);
  assert.equal((await new Client(h.base).get('/api/me')).json.ownerPanel, null);
});

test('owner account: it has no password to change; deleting it takes the key; it comes back at the next sign-in', async () => {
  const h = await boot({ env: bound });
  const c = new Client(h.base);
  assert.equal((await keyLogin(c)).status, 200);
  const first = h.ctx.repos.users.byLogin(LOGIN)?.id;

  const pw = await c.post('/api/me/password', { current: OWNER_KEY, next: 'a brand new password 777' });
  assert.equal(pw.status, 409);
  assert.match(pw.json.error.message, /ключом владельца/);
  assert.equal((await keyLogin(new Client(h.base))).status, 200, 'the key still opens the account');

  const wrong = await c.del('/api/me', { password: 'not the key at all, but long' });
  assert.equal(wrong.status, 401);
  assert.ok(h.ctx.repos.users.byLogin(LOGIN), 'a wrong key deletes nothing');
  const gone = await c.del('/api/me', { password: OWNER_KEY });
  assert.equal(gone.status, 200, JSON.stringify(gone.json));
  assert.equal(h.ctx.repos.users.byLogin(LOGIN), undefined);

  const back = new Client(h.base);
  assert.equal((await keyLogin(back)).status, 200);
  const again = h.ctx.repos.users.byLogin(LOGIN);
  assert.ok(again && again.id !== first, 'a fresh account is made');
});

test("owner account: an account with this login that was made BEFORE the login was reserved becomes the owner's — its old password stops working and its sessions end", async () => {
  const h = await boot({ env: bound });
  const squatter = addUser(h, LOGIN); // made by "somebody", with the password PASSWORD
  const theirs = holdSession(h, squatter.id);
  assert.equal((await theirs.get('/api/me')).json.user.login, LOGIN, 'they are signed in');
  assert.equal((await keyLogin(new Client(h.base), PASSWORD)).status, 401, 'their password is not the key');

  const owner = new Client(h.base);
  assert.equal((await keyLogin(owner)).status, 200);
  assert.equal(h.ctx.repos.users.byLogin(LOGIN)?.id, squatter.id, 'the same row');
  assert.equal((await theirs.get('/api/me')).json.user, null, 'the squatter is signed out');
  assert.equal((await new Client(h.base).post('/api/auth/login', { login: LOGIN, password: PASSWORD })).status, 401, 'and their password no longer works');
  assert.equal((await owner.get('/api/me')).json.user.login, LOGIN);

  // a second owner sign-in is not a new takeover: the first device stays signed in
  assert.equal((await keyLogin(new Client(h.base))).status, 200);
  assert.equal((await owner.get('/api/me')).json.user.login, LOGIN);
});

test('owner account: the panel list marks it and neither blocks nor deletes it; everyone else can be', async () => {
  const h = await boot({ env: bound });
  const anna = addUser(h, 'anna');
  const c = new Client(h.base);
  assert.equal((await keyLogin(c)).status, 200);
  const me = h.ctx.repos.users.byLogin(LOGIN);
  assert.ok(me);
  const listed = (await c.get('/api/owner/users')).json.items as Array<{ login: string; isOwner: boolean }>;
  assert.deepEqual(listed.map((u) => [u.login, u.isOwner]).sort(), [[LOGIN, true], ['anna', false]], 'the list marks the owner account, so the page can say why it has no block button');
  const blocked = await c.post(`/api/owner/users/${me.id}/block`, { confirm: true });
  assert.equal(blocked.status, 409);
  assert.equal(h.ctx.repos.users.byId(me.id)?.status, 'active');
  const del = await c.del(`/api/owner/users/${me.id}`, { confirm: LOGIN });
  assert.equal(del.status, 409);
  assert.ok(h.ctx.repos.users.byId(me.id));
  assert.equal((await c.post(`/api/owner/users/${anna.id}/block`, { confirm: true })).status, 200);
  assert.equal((await c.del(`/api/owner/users/${anna.id}`, { confirm: 'anna' })).status, 200);
});

test('tied panel without a key: nobody signs in as the owner, and the message says what is missing', async () => {
  const h = await boot({ env: { OWNER_LOGIN: LOGIN } });
  assert.equal((await new Client(h.base).get('/api/config')).json.features.owner, false);
  assert.equal((await register(new Client(h.base), LOGIN)).status, 403);
  const login = await keyLogin(new Client(h.base), OWNER_KEY);
  assert.equal(login.status, 403);
  assert.match(login.json.error.message, /OWNER_KEY/);
  assert.equal(h.ctx.repos.users.byLogin(LOGIN), undefined);
  const st = (await new Client(h.base).get('/api/owner/state')).json;
  assert.deepEqual({ enabled: st.enabled, loggedIn: st.loggedIn }, { enabled: false, loggedIn: false });
  // an old session of the account (made before the key was taken away) is told how it stands
  const old = addUser(h, LOGIN);
  assert.equal((await holdSession(h, old.id).get('/api/me')).json.ownerPanel, 'no_key');
});

test('panel not tied to an account: as before — the key alone opens it, any login can be registered, nobody is told anything', async () => {
  const h = await boot({ env: { OWNER_KEY } });
  const c = new Client(h.base);
  const r = await register(c, LOGIN);
  assert.equal(r.status, 201);
  assert.equal(r.json.ownerPanel, null);
  assert.equal((await c.get('/api/me')).json.ownerPanel, null);
  assert.equal((await new Client(h.base).get('/api/owner/state')).json.account, 'ok');
  const o = await ownerIn(h);
  assert.equal((await o.get('/api/owner/stats')).status, 200);
  // and the key used as a password does nothing special there
  assert.equal((await keyLogin(new Client(h.base))).status, 401);
});
