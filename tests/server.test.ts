import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../src/server/config.ts';
import type { Config } from '../src/server/config.ts';
import { createLogger } from '../src/server/logger.ts';
import { buildContext } from '../src/server/main.ts';
import type { Context } from '../src/server/main.ts';
import { createLocalProvider } from '../src/server/ai/providers/local.ts';
import type { AiProvider, RawSolution, SolveInput } from '../src/server/ai/types.ts';
import type { ProviderInfo } from '../src/shared/types.ts';

const web = mkdtempSync(join(tmpdir(), 'solvex-web-'));
mkdirSync(join(web, 'assets'));
writeFileSync(join(web, 'index.html'), '<!doctype html><title>SOLVEX</title><div id="root"></div>');
writeFileSync(join(web, 'assets', 'app.js'), 'console.log(1)');
const fixture = readFileSync(new URL('./fixtures/ocr-task.png', import.meta.url));

interface Harness { ctx: Context; base: string; close(): Promise<void> }
async function boot(over: Partial<Config> = {}, providers?: AiProvider[]): Promise<Harness> {
  const config = loadConfig({}, { dbPath: ':memory:', logLevel: 'silent', webDir: web, ...over });
  const ctx = buildContext(config, { log: createLogger('silent'), ...(providers ? { providers } : {}) });
  const server = createServer((rq, rs) => ctx.app.handle(rq, rs));
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const h: Harness = { ctx, base, close: async () => { server.closeAllConnections(); await new Promise<void>((ok) => server.close(() => ok())); ctx.close(); } };
  after(() => h.close().catch(() => undefined));
  return h;
}

class Client {
  cookie = '';
  base: string;
  constructor(base: string) { this.base = base; }
  async call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; json: any; headers: Headers }> {
    const h: Record<string, string> = { 'x-requested-with': 'solvex', ...headers };
    if (this.cookie) h.cookie = this.cookie;
    let payload: string | undefined;
    if (body !== undefined) {
      h['content-type'] ??= 'application/json';
      payload = typeof body === 'string' ? body : JSON.stringify(body);
    }
    const res = await fetch(this.base + path, { method, headers: h, ...(payload !== undefined ? { body: payload } : {}) });
    const set = res.headers.getSetCookie();
    for (const c of set) {
      const [pair] = c.split(';');
      if (/Max-Age=0/i.test(c)) this.cookie = '';
      else if (pair) this.cookie = pair;
    }
    const text = await res.text();
    let json: any = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = text; }
    return { status: res.status, json, headers: res.headers };
  }
  get = (p: string) => this.call('GET', p);
  post = (p: string, b?: unknown) => this.call('POST', p, b ?? {});
}

const solveBody = (over: Record<string, unknown> = {}, prefs: Record<string, unknown> = {}) => ({
  text: 'Решите уравнение 2x + 6 = 14', subject: 'algebra', grade: 7, textbookId: null, exerciseNumber: null, origin: 'manual', taskType: 'auto', contribute: false,
  prefs: { provider: 'local', externalSearch: true, ...prefs }, ...over,
});

test('service endpoints, security headers, CSRF, routing errors', async () => {
  const { base } = await boot();
  const c = new Client(base);
  const health = await c.get('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.json.ok, true);
  assert.match(health.headers.get('content-security-policy') ?? '', /default-src 'self'/);
  assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(health.headers.get('cache-control'), 'no-store');

  const cfg = (await c.get('/api/config')).json;
  assert.equal(cfg.providers.find((p: ProviderInfo) => p.id === 'local').available, true);
  assert.equal(cfg.providers.find((p: ProviderInfo) => p.id === 'anthropic').available, false);
  assert.equal(cfg.defaultProvider, 'local');
  assert.equal(typeof cfg.ocrEngines.tesseract, 'boolean');
  assert.ok(!JSON.stringify(cfg).includes('sk-'), 'no keys in the public config');

  assert.equal((await c.call('POST', '/api/solve', solveBody(), { 'x-requested-with': '' })).status, 403, 'missing CSRF header');
  assert.equal((await c.call('POST', '/api/solve', solveBody(), { origin: 'https://evil.example' })).status, 403, 'foreign origin');
  assert.equal((await c.call('POST', '/api/solve', 'text', { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await c.call('POST', '/api/solve', '{broken')).status, 400);
  assert.equal((await c.get('/api/nope')).status, 404);
  assert.equal((await c.call('DELETE', '/api/health')).status, 405);

  // static files: SPA fallback, immutable assets, no path traversal
  const index = await fetch(`${base}/catalog/some-route`);
  assert.equal(index.status, 200);
  assert.match(await index.text(), /SOLVEX/);
  const asset = await fetch(`${base}/assets/app.js`);
  assert.match(asset.headers.get('cache-control') ?? '', /immutable/);
  assert.equal((await fetch(`${base}/assets/missing.js`)).status, 404);
  assert.equal((await fetch(`${base}/..%2f..%2fetc%2fpasswd`)).status, 200 /* SPA fallback, not the file */);
  assert.doesNotMatch(await (await fetch(`${base}/..%2f..%2fetc%2fpasswd`)).text(), /root:/);
});

test('catalog API: search, filters, details, validation', async () => {
  const { base } = await boot();
  const c = new Client(base);
  const shipped = (JSON.parse(readFileSync(new URL('../data/textbooks.json', import.meta.url), 'utf8')) as unknown[]).length;
  const all = (await c.get('/api/catalog?pageSize=60')).json;
  assert.equal(all.total, shipped);
  assert.equal(all.items.length, 60);
  const mak = (await c.get(`/api/catalog?q=${encodeURIComponent('макарычев')}`)).json;
  assert.ok(mak.total >= 2 && mak.items.every((b: any) => b.authors.some((a: string) => /Макарычев/.test(a))));
  const typo = (await c.get(`/api/catalog?q=${encodeURIComponent('makarychev')}`)).json;
  assert.ok(typo.total >= 2, 'transliterated query still finds the books');
  const f = (await c.get('/api/catalog?subject=algebra,geometry&grade=8')).json;
  assert.ok(f.total >= 2 && f.items.every((b: any) => b.grades.includes(8) && ['algebra', 'geometry'].includes(b.subject)));
  assert.equal(typeof f.exerciseCounts[f.items[0].id], 'number');
  assert.equal((await c.get('/api/catalog?grade=99')).status, 400);
  assert.equal((await c.get('/api/catalog?pageSize=1000')).status, 400);
  const one = await c.get(`/api/catalog/${encodeURIComponent(all.items[0].id)}`);
  assert.equal(one.status, 200);
  assert.equal(one.json.textbook.id, all.items[0].id);
  assert.equal((await c.get('/api/catalog/no-such-book')).status, 404);
  assert.equal((await c.get('/api/textbooks/no-such-book/exercises')).status, 404);
  const none = await c.post('/api/exercises/lookup', { textbookId: 'no-such-book', number: '1' });
  assert.equal(none.status, 400);
});

test('solve API: built-in solver, validation, contribution and lookup by textbook + number', async () => {
  const { base } = await boot();
  const c = new Client(base);
  const algebra = (await c.get('/api/catalog?subject=algebra&grade=7')).json.items[0];
  const r = await c.post('/api/solve', solveBody());
  assert.equal(r.status, 200);
  assert.equal(r.json.result.answer, 'x = 4');
  assert.equal(r.json.result.provenance.origin, 'local');
  assert.equal(r.json.saved, false, 'guests keep history on the device');
  assert.equal(r.json.usage.limit > 0, true);
  assert.equal((await c.post('/api/solve', { text: 'x', subject: 'nope' })).status, 400);
  const bad = await c.post('/api/solve', solveBody({ text: 'a'.repeat(7000) }));
  assert.equal(bad.status, 400);
  assert.ok(Array.isArray(bad.json.error.details));

  // nothing is stored unless the person agrees
  await c.post('/api/solve', solveBody({ textbookId: algebra.id, exerciseNumber: '№ 12', contribute: false }));
  assert.equal((await c.post('/api/exercises/lookup', { textbookId: algebra.id, number: '12' })).json.matches.length, 0);
  await c.post('/api/solve', solveBody({ textbookId: algebra.id, exerciseNumber: '№ 12', contribute: true }));
  const look = (await c.post('/api/exercises/lookup', { textbookId: algebra.id, number: '12' })).json;
  assert.equal(look.matches.length, 1);
  assert.equal(look.matches[0].source, 'user');
  const again = (await c.post('/api/solve', solveBody({ textbookId: algebra.id, exerciseNumber: '12' }))).json.result;
  assert.equal(again.exactMatch.match, 'exact');
  assert.equal((await c.get(`/api/textbooks/${encodeURIComponent(algebra.id)}/exercises`)).json.total, 1);
  assert.equal((await c.get('/api/catalog?subject=algebra&grade=7')).json.exerciseCounts[algebra.id], 1);
});

test('accounts: register, session cookie, history, favorites, settings, sessions, password, export, delete', async () => {
  const { base } = await boot();
  const c = new Client(base);
  assert.equal((await c.get('/api/me')).json.user, null);
  assert.equal((await c.get('/api/history')).status, 401);

  assert.equal((await c.post('/api/auth/register', { login: 'ab', password: 'longenough1' })).status, 400);
  assert.equal((await c.post('/api/auth/register', { login: 'anna', password: '12345678' })).status, 400, 'common password');
  const reg = await c.post('/api/auth/register', { login: 'Anna', password: 'tr0ub4dor-horse', displayName: ' Анна ' });
  assert.equal(reg.status, 201);
  assert.equal(reg.json.user.login, 'anna');
  assert.equal(reg.json.user.displayName, 'Анна');
  assert.ok(c.cookie.startsWith('sx_session='));
  assert.ok(!JSON.stringify(reg.json).includes('hash'));
  assert.equal((await new Client(base).post('/api/auth/register', { login: 'anna', password: 'another-pass-1' })).status, 409);
  assert.equal((await c.get('/api/me')).json.user.login, 'anna');

  // solve + save, list, search, favorite, delete
  const s = await c.post('/api/solve', solveBody({}, {}));
  const saved = await c.post('/api/solve', { ...solveBody(), save: true });
  assert.equal(saved.json.saved, true);
  assert.equal((await c.post('/api/history', { resultId: s.json.result.id })).status, 201, 'a recent result can be saved later');
  assert.equal((await c.post('/api/history', { resultId: crypto.randomUUID() })).status, 404, 'only results the server produced');
  const list = (await c.get('/api/history')).json;
  assert.equal(list.total, 2);
  const id = list.items[0].id;
  assert.equal((await c.call('PATCH', `/api/history/${id}`, { favorite: true })).status, 200);
  assert.equal((await c.get('/api/history?favorite=1')).json.total, 1);
  assert.equal((await c.get(`/api/history/${id}`)).json.result.answer, 'x = 4');
  assert.equal((await c.get('/api/history?q=' + encodeURIComponent('уравнение'))).json.total, 2);
  assert.equal((await c.call('DELETE', '/api/history?keepFavorites=1')).json.deleted, 1);
  assert.equal((await c.call('DELETE', `/api/history/${id}`)).status, 200);
  assert.equal((await c.call('DELETE', `/api/history/${id}`)).status, 404);

  const book = (await c.get('/api/catalog?pageSize=1')).json.items[0];
  assert.equal((await c.call('PUT', '/api/favorites', { kind: 'textbook', refId: book.id })).status, 200);
  assert.equal((await c.call('PUT', '/api/favorites', { kind: 'textbook', refId: 'nope' })).status, 400);
  assert.equal((await c.get('/api/favorites?kind=textbook')).json.items.length, 1);
  assert.equal((await c.call('DELETE', `/api/favorites?kind=textbook&refId=${encodeURIComponent(book.id)}`)).status, 200);

  // settings sync: last write wins by updatedAt, older writes are not applied
  const blob = { v: 1, updatedAt: 2000, values: { 'appearance.theme': 'midnight', 'ai.variants': 3, 'home.blocks': ['search', 'recent'] } };
  assert.equal((await c.call('PUT', '/api/settings', blob)).json.applied, true);
  const older = await c.call('PUT', '/api/settings', { ...blob, updatedAt: 1000, values: { 'appearance.theme': 'arctic' } });
  assert.equal(older.json.applied, false);
  assert.equal(older.json.settings.values['appearance.theme'], 'midnight');
  assert.equal((await c.get('/api/settings')).json.settings.updatedAt, 2000);
  assert.equal((await c.call('PUT', '/api/settings', { v: 1, updatedAt: 3000, values: { x: { nested: true } } })).status, 400);

  // second device: both visible, the other can be closed
  const phone = new Client(base);
  assert.equal((await phone.post('/api/auth/login', { login: 'anna', password: 'wrong-password' })).status, 401);
  assert.equal((await phone.post('/api/auth/login', { login: 'nobody', password: 'wrong-password' })).status, 401);
  assert.equal((await phone.post('/api/auth/login', { login: 'ANNA', password: 'tr0ub4dor-horse' })).status, 200);
  const sessions = (await c.get('/api/me/sessions')).json.sessions;
  assert.equal(sessions.length, 2);
  assert.equal(sessions.filter((x: any) => x.current).length, 1);
  const other = sessions.find((x: any) => !x.current);
  assert.equal((await c.call('DELETE', `/api/me/sessions/${other.id}`)).status, 200);
  assert.equal((await phone.get('/api/me')).json.user, null, 'the closed session no longer works');
  assert.equal((await phone.post('/api/auth/login', { login: 'anna', password: 'tr0ub4dor-horse' })).status, 200);

  // password change closes other sessions
  assert.equal((await c.post('/api/me/password', { current: 'nope-nope-1', next: 'brand-new-pass-9' })).status, 401);
  assert.equal((await c.post('/api/me/password', { current: 'tr0ub4dor-horse', next: 'brand-new-pass-9' })).json.otherSessionsClosed, 1);
  assert.equal((await phone.get('/api/me')).json.user, null);
  assert.equal((await new Client(base).post('/api/auth/login', { login: 'anna', password: 'tr0ub4dor-horse' })).status, 401);

  const exp = await c.get('/api/me/export');
  assert.match(exp.headers.get('content-disposition') ?? '', /attachment/);
  assert.equal(exp.json.user.login, 'anna');
  assert.equal(exp.json.settings.updatedAt, 2000);
  assert.ok(!JSON.stringify(exp.json).includes('pass'));
  assert.equal((await c.get('/api/me/storage')).json.history.count, 0);

  assert.equal((await c.call('PATCH', '/api/me', { displayName: '' })).json.user.displayName, null);
  assert.equal((await c.call('DELETE', '/api/me', { password: 'wrong' })).status, 401);
  assert.equal((await c.call('DELETE', '/api/me', { password: 'brand-new-pass-9' })).status, 200);
  assert.equal((await c.get('/api/me')).json.user, null);
  assert.equal((await new Client(base).post('/api/auth/login', { login: 'anna', password: 'brand-new-pass-9' })).status, 401);
});

test('failed sign-ins are limited (per login and per IP), successful ones are not', async () => {
  const { base } = await boot();
  const c = new Client(base);
  await c.post('/api/auth/register', { login: 'vera', password: 'tr0ub4dor-horse' });
  const other = new Client(base);
  for (let i = 0; i < 12; i++) assert.equal((await other.post('/api/auth/login', { login: 'vera', password: 'tr0ub4dor-horse' })).status, 200, 'good logins never count');
  for (let i = 0; i < 10; i++) assert.equal((await other.post('/api/auth/login', { login: 'vera', password: `wrong-pass-${i}` })).status, 401);
  const blocked = await other.post('/api/auth/login', { login: 'vera', password: 'tr0ub4dor-horse' });
  assert.equal(blocked.status, 429, 'ten failures lock this login for a while');
  assert.ok(Number(blocked.headers.get('retry-after')) > 0);
  assert.equal((await other.post('/api/auth/login', { login: 'someone-else', password: 'x1234567' })).status, 401, 'other logins are unaffected');
});

test('registration can be switched off; logout ends the session', async () => {
  const { base } = await boot({ registrationEnabled: false });
  const c = new Client(base);
  assert.equal((await c.post('/api/auth/register', { login: 'anna', password: 'tr0ub4dor-horse' })).status, 403);
  const { base: b2 } = await boot();
  const d = new Client(b2);
  await d.post('/api/auth/register', { login: 'boris', password: 'tr0ub4dor-horse' });
  const cookie = d.cookie;
  assert.equal((await d.post('/api/auth/logout')).status, 200);
  const stale = new Client(b2);
  stale.cookie = cookie;
  assert.equal((await stale.get('/api/me')).json.user, null, 'the old cookie is dead after logout');
});

test('rate limits answer 429 with Retry-After', async () => {
  const cfg = loadConfig({});
  const { base } = await boot({ limits: { ...cfg.limits, solvePerMin: 3 } });
  const c = new Client(base);
  for (let i = 0; i < 3; i++) assert.equal((await c.post('/api/solve', solveBody())).status, 200);
  const limited = await c.post('/api/solve', solveBody());
  assert.equal(limited.status, 429);
  assert.equal(limited.json.error.code, 'rate_limited');
  assert.ok(Number(limited.headers.get('retry-after')) >= 1);
});

test('behind a proxy the limits follow the address the proxy appended, so a forged X-Forwarded-For does not help', async () => {
  const cfg = loadConfig({});
  const { base } = await boot({ trustProxy: 1, limits: { ...cfg.limits, solvePerMin: 2 } });
  const c = new Client(base);
  const asClient = (real: string, forged?: string) => ({ 'x-forwarded-for': forged ? `${forged}, ${real}` : real });
  for (let i = 0; i < 2; i++) assert.equal((await c.call('POST', '/api/solve', solveBody(), asClient('198.51.100.10', `203.0.113.${i + 1}`))).status, 200);
  const blocked = await c.call('POST', '/api/solve', solveBody(), asClient('198.51.100.10', '203.0.113.77'));
  assert.equal(blocked.status, 429, 'a new made-up address on the left must not give a new allowance');
  const other = await c.call('POST', '/api/solve', solveBody(), asClient('198.51.100.11'));
  assert.equal(other.status, 200, 'a different real client (what the proxy appended) has its own allowance');
});

test('without a trusted proxy X-Forwarded-For is ignored altogether', async () => {
  const cfg = loadConfig({});
  const { base } = await boot({ trustProxy: 0, limits: { ...cfg.limits, solvePerMin: 2 } });
  const c = new Client(base);
  for (let i = 0; i < 2; i++) assert.equal((await c.call('POST', '/api/solve', solveBody(), { 'x-forwarded-for': `203.0.113.${i + 1}` })).status, 200);
  assert.equal((await c.call('POST', '/api/solve', solveBody(), { 'x-forwarded-for': '203.0.113.99' })).status, 429);
});

function paid(fn: (i: SolveInput) => RawSolution): AiProvider {
  const info: ProviderInfo = { id: 'anthropic', name: 'Paid stub', available: true, reason: null, models: ['m'], defaultModel: 'm', capabilities: { vision: false, json: true, maxVariants: 4, offline: false, general: true } };
  return { id: 'anthropic', name: info.name, info: () => info, async solve(i) { return fn(i); } };
}

test('daily quota: paid calls are counted, then only built-in/cached answers remain', async () => {
  const cfg = loadConfig({});
  let calls = 0;
  const stub = paid((i) => { calls++; return { answer: 'Москва', variants: i.plan.map((s, n) => ({ kind: s.kind, title: null, body: `Ответ ${n}: Москва, вариант ${n * 31}` })), selfCheck: null, warnings: [], model: 'm' }; });
  const { base } = await boot({ limits: { ...cfg.limits, dailySolveGuest: 2 }, ai: { ...cfg.ai, defaultProvider: 'anthropic' } }, [createLocalProvider(), stub]);
  const c = new Client(base);
  const q = (n: number) => solveBody({ text: `Назовите столицу государства номер ${n}`, subject: 'geography', grade: 5 }, { provider: 'anthropic' });
  const a = await c.post('/api/solve', q(1));
  assert.equal(a.json.usage.used, 1);
  assert.equal((await c.post('/api/solve', q(1))).json.usage.used, 1, 'repeat is served from the cache for free');
  assert.equal((await c.post('/api/solve', q(2))).json.usage.used, 2);
  const over = await c.post('/api/solve', q(3));
  assert.equal(over.status, 429);
  assert.equal(over.json.error.code, 'quota_exceeded');
  assert.equal(calls, 2);
  const math = await c.post('/api/solve', solveBody({}, { provider: 'anthropic' }));
  assert.equal(math.status, 200);
  assert.equal(math.json.result.provenance.origin, 'local');
  assert.ok(math.json.result.warnings.some((w: string) => w.includes('лимит')));
  assert.equal(calls, 2);
  assert.equal((await c.get('/api/usage')).json.used, 2);
});

test('OCR API: Tesseract reads a photo; junk and oversize are refused', async (t) => {
  const { base, ctx } = await boot();
  const c = new Client(base);
  const body = { image: fixture.toString('base64'), mime: 'image/png' };
  if (!ctx.ocr.tesseract().available) return t.skip('tesseract is not installed');
  const r = await c.post('/api/ocr', body);
  assert.equal(r.status, 200);
  assert.equal(r.json.exerciseNumber, '123');
  assert.match(r.json.text, /Решите уравнение/);
  assert.equal(r.json.provider, 'tesseract');
  assert.equal((await c.post('/api/ocr', { image: Buffer.from('<?php echo 1; ?>'.repeat(10)).toString('base64'), mime: 'image/png' })).status, 415);
  assert.equal((await c.post('/api/ocr', { image: 'AAAA', mime: 'image/png' })).status, 400);
  assert.equal((await c.post('/api/ocr', { image: fixture.toString('base64'), mime: 'image/gif' })).status, 400);
});
