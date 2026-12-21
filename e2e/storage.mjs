/**
 * A server whose copy of the data cannot be read, in a real browser. run.sh starts it on BASE_BLOCKED with STORAGE_PROVIDER=file and a junk file
 * where the manifest of the copy should be, REGISTRATION_ENABLED=auto and the owner key alone (no OWNER_LOGIN).
 * What must happen: the server does NOT start "fresh" over a copy it cannot read; accounts, sign-ins and saves are switched off with a clear message;
 * the new-account switch is replaced by a notice; solving still works; the owner can still sign in with the key and sees what is wrong.
 *   BASE_BLOCKED=http://127.0.0.1:3102 E2E_OWNER_KEY=... SHOTS=/tmp/shots node e2e/storage.mjs
 */
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = (process.env.BASE_BLOCKED ?? 'http://127.0.0.1:3102').replace(/\/+$/, '');
const OUT = process.env.SHOTS ?? join(root, 'e2e', 'shots');
const KEY = process.env.E2E_OWNER_KEY ?? 'e2e-owner-key-Qm4x9Zt7Lp2c';
mkdirSync(OUT, { recursive: true });

let failed = 0;
const problems = [];
const ok = (name, cond, detail = '') => {
  if (!cond) failed++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail ? `  — ${detail}` : ''}`);
};

const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 440, height: 956 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'ru-RU', userAgent: UA });
const page = await ctx.newPage();
page.on('console', (m) => {
  if (/Failed to load resource/.test(m.text())) return; // the 403 / 503 answers these checks provoke on purpose
  if (m.type() === 'error' || m.type() === 'warning') problems.push(`console.${m.type()}: ${m.text()} @ ${page.url()}`);
});
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message} @ ${page.url()}`));

const shot = async (name) => {
  await page.waitForTimeout(450);
  await page.screenshot({ path: join(OUT, `${name}.png`) });
};
const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const call = (method, path, body) =>
  page.evaluate(
    async ([m, p, b]) => {
      const r = await fetch(p, { method: m, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'solvex' }, body: b === undefined ? undefined : JSON.stringify(b) });
      let j = null;
      try {
        j = await r.json();
      } catch {
        /* no body */
      }
      return { status: r.status, retryAfter: r.headers.get('retry-after'), body: j };
    },
    [method, path, body],
  );

try {
  // ── a guest ───────────────────────────────────────────────────────────────
  await page.goto(BASE + '/account', { waitUntil: 'networkidle' });
  await page.waitForSelector('input[name="username"]');
  const cfg = await call('GET', '/api/config');
  ok('config: registration is closed (REGISTRATION_ENABLED=auto and the data is not kept)', cfg.status === 200 && cfg.body?.features?.registration === false, JSON.stringify(cfg.body?.features));
  const accountText = await page.locator('body').innerText();
  ok('account: the switch «Вход / Регистрация» is replaced by a notice that says registration is closed', /Регистрация новых аккаунтов сейчас закрыта/.test(accountText) && (await page.locator('.seg button:has-text("Регистрация")').count()) === 0, accountText.slice(0, 300));
  ok('account: signing in is still offered', (await page.locator('button:has-text("Войти")').count()) >= 1 && (await page.locator('input[name="password"]').count()) === 1);
  ok('account (phone): no horizontal overflow', (await overflow()) <= 0, `${await overflow()}px`);
  await shot('80-blocked-account');

  const reg = await call('POST', '/api/auth/register', { login: 'someone', password: 'correct horse battery 42' });
  ok('API: a registration is refused (503 storage_unavailable): nothing may be written while the copy is unreadable', reg.status === 503 && reg.body?.error?.code === 'storage_unavailable', JSON.stringify(reg));

  // a sign-in is refused with a plain message, not with a wrong-password message (the account may be perfectly fine)
  await page.fill('input[name="username"]', 'someone');
  await page.fill('input[name="password"]', 'correct horse battery 42');
  await page.click('button:has-text("Войти")');
  await page.waitForSelector('.notice-error');
  const refused = await page.locator('.notice-error').first().innerText();
  ok('sign-in: refused with «Хранилище данных сейчас недоступно…», not with «неверный пароль»', /Хранилище данных сейчас недоступно/.test(refused) && !/Неверный логин/.test(refused), refused);
  await shot('81-blocked-signin');
  const login = await call('POST', '/api/auth/login', { login: 'someone', password: 'correct horse battery 42' });
  ok('API: 503 storage_unavailable with Retry-After', login.status === 503 && login.body?.error?.code === 'storage_unavailable' && login.retryAfter === '60', JSON.stringify(login));

  // ── what still works ────────────────────────────────────────────────────────
  const solved = await call('POST', '/api/solve', { text: 'Решите уравнение 2x + 6 = 14', subject: 'algebra', grade: 7, textbookId: null, exerciseNumber: null, origin: 'manual', taskType: 'auto', contribute: false, prefs: { provider: 'local', externalSearch: false } });
  ok('solving a task still works (nothing is written for it)', solved.status === 200, JSON.stringify(solved).slice(0, 200));
  await page.goto(BASE + '/settings', { waitUntil: 'networkidle' });
  ok('the app itself opens (settings)', (await page.locator('.row').count()) > 3);

  // ── the owner ─────────────────────────────────────────────────────────────
  await page.goto(BASE + '/owner', { waitUntil: 'networkidle' });
  await page.waitForSelector('input[name="owner-key"]');
  await page.fill('input[name="owner-key"]', KEY);
  await page.click('button:has-text("Войти")');
  await page.waitForSelector('.o-stat');
  ok('owner: the key still opens the panel (the owner must be able to see what is wrong)', (await page.locator('.seg button').allInnerTexts()).join('|') === 'Обзор|Пользователи|Ключи|Журнал');
  await page.waitForSelector('.o-body .notice-error');
  await page.waitForTimeout(1100);
  const body = await page.locator('.o-body').innerText();
  ok('overview: a red notice says that writing is paused and that solving works', /Запись приостановлена/.test(body) && /Решения задач работают/.test(body), body.slice(0, 300));
  ok('overview: no «пропадут при перезапуске» text (the store exists, it is the copy that is unreadable)', !/пропадут при перезапуске/.test(body));
  ok('overview: «Постоянное хранилище» shows the reason (the manifest cannot be understood)', /Постоянное хранилище/.test(body) && /манифест/.test(body), body.slice(0, 600));
  ok('overview: no «Сохранить копию сейчас» and no «Копия данных» while it is blocked (nothing can be written, nothing is "all in the copy")', !/Сохранить копию сейчас/.test(body) && !/Копия данных/.test(body));
  ok('overview (phone): no horizontal overflow', (await overflow()) <= 0, `${await overflow()}px`);
  await shot('82-blocked-owner-overview');
  await page.locator('.row', { hasText: 'Постоянное хранилище' }).first().scrollIntoViewIfNeeded();
  await shot('83-blocked-owner-storage');

  const st = await call('GET', '/api/owner/status');
  ok('owner API: the status says blocked, state error', st.status === 200 && st.body?.storage?.blocked === true && st.body?.storage?.state === 'error', JSON.stringify(st.body?.storage));
  const snap = await call('POST', '/api/owner/storage/snapshot');
  ok('owner API: «save a copy now» is refused while blocked (nothing is overwritten)', snap.status >= 400 && snap.status < 600, JSON.stringify(snap));
  const keyMade = await call('POST', '/api/owner/keys', { label: 'blocked-check', preset: 'never', maxActivations: 1 });
  ok('owner API: changes are refused too (503 storage_unavailable), the panel does not pretend to save', keyMade.status === 503 && keyMade.body?.error?.code === 'storage_unavailable', JSON.stringify(keyMade));
  const stored = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage].map((s) => Object.entries(s))));
  ok('the key is kept nowhere in the page', !stored.includes(KEY) && !(await page.content()).includes(KEY));
} catch (e) {
  failed++;
  console.log(`FAIL  the run stopped: ${e.message}`);
  await page.screenshot({ path: join(OUT, '89-blocked-failure.png') }).catch(() => undefined);
}

ok('no console errors or page errors during the run', problems.length === 0, problems.slice(0, 3).join(' ; '));
await browser.close();
console.log(failed ? `storage: ${failed} check(s) FAILED` : 'storage: all checks passed');
process.exit(failed ? 1 : 0);
