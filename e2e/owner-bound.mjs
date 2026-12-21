/**
 * The owner's panel tied to ONE account (OWNER_LOGIN), in a real browser: a guest and another account do not see the entry and are told to
 * sign in as the owner; the reserved login cannot be registered; the owner signs in to the ordinary «Вход» form with that login and the OWNER KEY
 * instead of a password (the account is made by that first sign-in), and the same sign-in opens the panel — the entry is in the settings and at the
 * top of the profile; the owner's own row cannot be blocked or deleted; signing out shuts the panel again.
 * Needs a second server started with OWNER_KEY=$E2E_OWNER_KEY and OWNER_LOGIN=$E2E_OWNER_LOGIN (e2e/run.sh does it) on BASE_BOUND:
 *   BASE_BOUND=http://127.0.0.1:3101 E2E_OWNER_KEY=... E2E_OWNER_LOGIN=aesox SHOTS=/tmp/shots node e2e/owner-bound.mjs
 */
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = (process.env.BASE_BOUND ?? 'http://127.0.0.1:3101').replace(/\/+$/, '');
const OUT = process.env.SHOTS ?? join(root, 'e2e', 'shots');
const KEY = process.env.E2E_OWNER_KEY ?? 'e2e-owner-key-Qm4x9Zt7Lp2c';
const LOGIN = process.env.E2E_OWNER_LOGIN ?? 'aesox';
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
  if (/Failed to load resource/.test(m.text())) return; // the 401/403 answers these checks provoke on purpose
  if (m.type() === 'error' || m.type() === 'warning') problems.push(`console.${m.type()}: ${m.text()} @ ${page.url()}`);
});
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message} @ ${page.url()}`));

const shot = async (name) => {
  await page.waitForTimeout(450);
  await page.screenshot({ path: join(OUT, `${name}.png`) });
};
const stamp = Date.now().toString(36);
const PWD = 'correct horse battery 42';
const ownerRow = () => page.locator('a.row', { hasText: 'Панель владельца' });
/** the router keeps the outgoing page on screen while the new one slides in: look only after it left */
const settle = () => page.waitForTimeout(900);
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
      return { status: r.status, body: j };
    },
    [method, path, body],
  );
/** the sign-up form: fills it in and sends it; returns after the answer (the page leaves for /settings on success) */
async function signUp(login, key) {
  await page.goto(BASE + '/account', { waitUntil: 'networkidle' });
  await page.click('.seg button:has-text("Регистрация")');
  await page.fill('input[name="username"]', login);
  await page.fill('input[name="password"]', PWD);
  if (key) await page.fill('input[name="access-key"]', key);
  await page.click('button:has-text("Создать аккаунт")');
}
/** the sign-in form: fills it in and sends it */
async function signIn(login, password) {
  await page.goto(BASE + '/account', { waitUntil: 'networkidle' });
  await page.fill('input[name="username"]', login);
  await page.fill('input[name="password"]', password);
  await page.click('button:has-text("Войти")');
}
async function signOutByRow() {
  await page.goto(BASE + '/account', { waitUntil: 'networkidle' });
  await page.locator('.row', { hasText: 'Выйти' }).first().click();
  await page.waitForURL(/\/settings$/);
}

try {
  // ── a guest ─────────────────────────────────────────────────────────────
  await page.goto(BASE + '/settings', { waitUntil: 'networkidle' });
  ok('guest: the settings have no owner row (the panel is tied to an account)', (await ownerRow().count()) === 0);
  await page.goto(BASE + '/owner', { waitUntil: 'networkidle' });
  await page.waitForSelector('.empty');
  const guestText = await page.locator('.empty').innerText();
  ok('guest: /owner asks to sign in as the owner and has no key field', /Войдите в аккаунт владельца/.test(guestText) && (await page.locator('input[type="password"]').count()) === 0, guestText);
  ok('guest: the page does not name the owner account', !(await page.content()).toLowerCase().includes(LOGIN));
  await shot('70-bound-guest');
  const guestApi = await call('POST', '/api/owner/login', { key: KEY });
  ok('guest: the API refuses even the right key (403)', guestApi.status === 403, JSON.stringify(guestApi));

  // ── an ordinary account ─────────────────────────────────────────────────
  const kid = `kid${stamp}`;
  await signUp(kid);
  await page.waitForURL(/\/settings$/);
  ok('another account: no owner row in the settings', (await ownerRow().count()) === 0);
  await page.goto(BASE + '/account', { waitUntil: 'networkidle' });
  await page.waitForSelector(`text=@${kid}`);
  ok('another account: no owner row in the profile', (await ownerRow().count()) === 0);
  ok('another account: the profile has the usual «Сменить пароль» row', (await page.locator('.row', { hasText: 'Сменить пароль' }).count()) === 1);
  await page.goto(BASE + '/owner', { waitUntil: 'networkidle' });
  await page.waitForSelector('.empty');
  ok('another account: /owner says that it is not the owner account', /Это не аккаунт владельца/.test(await page.locator('.empty').innerText()));
  await signOutByRow();

  // ── the reserved login: no registration, the key is the password ───────────
  await signUp(LOGIN);
  await page.waitForSelector('.notice-error');
  const refusal = await page.locator('.notice-error').innerText();
  ok('reserved login: the sign-up form refuses it and says whose it is', /принадлежит владельцу/.test(refusal) && /\/account$/.test(new URL(page.url()).pathname), refusal);
  await shot('71-bound-reserved');
  await signIn(LOGIN, 'not-the-owner-key-at-all-123');
  await page.waitForSelector('.notice-error');
  const wrongText = await page.locator('.notice-error').innerText();
  ok('owner sign-in: a wrong key is refused in the words of any wrong password', /Неверный логин или пароль/.test(wrongText) && /\/account$/.test(new URL(page.url()).pathname), wrongText);
  ok('owner sign-in: the sign-in form tells where the owner signs in', /ключ владельца/.test(await page.locator('.hint').allInnerTexts().then((l) => l.join(' '))));

  // ── with the owner's key ────────────────────────────────────────────────
  await page.fill('input[name="password"]', KEY);
  await page.click('button:has-text("Войти")');
  await page.waitForURL(/\/settings$/);
  ok('owner sign-in: the login and the key open the account (it is made by the sign-in)', true);
  await page.waitForSelector('a.row:has-text("Панель владельца")');
  await settle();
  const nRow = await ownerRow().count();
  ok('owner account: the settings show the entry', nRow === 1, `rows: ${nRow}; url ${page.url()}`);
  await shot('72-bound-settings');
  await page.goto(BASE + '/account', { waitUntil: 'networkidle' });
  await page.waitForSelector(`text=@${LOGIN}`);
  ok('owner account: the profile shows the entry at the top, right after the login', (await ownerRow().count()) === 1);
  await shot('73-bound-profile');
  ok('owner account: no «Сменить пароль» row (the key is the password, the server would refuse it)', (await page.locator('.row', { hasText: 'Сменить пароль' }).count()) === 0);
  await page.locator('.row', { hasText: 'Удалить аккаунт' }).click();
  await page.waitForSelector('.sheet-root input[name="owner-key"]');
  ok('owner account: the delete sheet asks for the owner key, not for a password', /ключ владельца/i.test(await page.locator('.sheet-root').last().innerText()) && (await page.locator('.sheet-root input[name="password"]').count()) === 0);
  await shot('77-bound-delete-sheet');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.sheet-root', { state: 'detached', timeout: 4000 }).catch(() => undefined);
  const wrongDelete = await call('DELETE', '/api/me', { password: 'definitely-not-the-owner-key-1' });
  ok('owner account: a wrong key does not delete the account', wrongDelete.status === 401 && /Ключ владельца указан неверно/.test(JSON.stringify(wrongDelete.body)), JSON.stringify(wrongDelete));
  const stored = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage].map((s) => Object.entries(s))));
  ok('owner account: the key typed at sign-in is kept nowhere in the page', !stored.includes(KEY) && !(await page.content()).includes(KEY));

  await ownerRow().click();
  await page.waitForURL(/\/owner$/);
  await page.waitForSelector('.o-stat');
  ok('owner account: the same sign-in opened the panel, no second key', (await page.locator('.seg button').allInnerTexts()).join('|') === 'Обзор|Пользователи|Ключи|Журнал' && (await page.locator('.o-login-card').count()) === 0);
  await shot('74-bound-panel');

  // ── the copy of the data: this server keeps one in a folder (run.sh: STORAGE_PROVIDER=file), registration is REGISTRATION_ENABLED=auto ──
  await page.waitForSelector('.row:has-text("Копия данных")');
  await page.waitForTimeout(1100);
  const ovBody = await page.locator('.o-body').innerText();
  ok('copy: with a store the page does not warn that data is lost on restart', !/пропадут при перезапуске/.test(ovBody) && /файл/.test(ovBody), ovBody.slice(0, 300));
  ok('copy: the «Копия данных» row and the «Сохранить копию сейчас» row are there', (await page.locator('.row', { hasText: 'Копия данных' }).count()) === 1 && (await page.locator('.row', { hasText: 'Сохранить копию сейчас' }).count()) === 1);
  const cfg = await call('GET', '/api/config');
  ok('copy: REGISTRATION_ENABLED=auto is open while the data is kept (and the sign-up above worked)', cfg.body?.features?.registration === true, JSON.stringify(cfg.body?.features));
  const rowText = () => page.locator('.row', { hasText: 'Копия данных' }).first().innerText();
  const beforeSave = await rowText();
  await shot('78-bound-copy-before');
  await page.locator('.row', { hasText: 'Сохранить копию сейчас' }).click();
  await page.waitForSelector('.toast-ok');
  const saved = await page.locator('.toast-ok').first().innerText();
  ok('copy: «Сохранить копию сейчас» makes a copy, reads it back and says so in a toast', /Копия сохранена и проверена/.test(saved), saved);
  await page.waitForFunction(() => /последняя/.test(document.querySelector('.o-body')?.innerText ?? ''), undefined, { timeout: 8000 }).catch(() => undefined);
  const afterSave = await rowText();
  ok('copy: the row now shows the time, the size and the code of the copy', /последняя/.test(afterSave) && /код копии/.test(afterSave) && afterSave !== beforeSave, afterSave.replace(/\n/g, ' | '));
  const stNow = await call('GET', '/api/owner/status');
  ok('copy: the server agrees (a copy exists, not blocked, nothing broken)', !!stNow.body?.storage?.lastSnapshotAt && !!stNow.body?.storage?.generation && stNow.body.storage.blocked === false && stNow.body.storage.state !== 'error', JSON.stringify(stNow.body?.storage));
  await shot('78-bound-copy-after');
  const own = await call('POST', `/api/owner/users/${'x'}/block`, { confirm: true });
  ok('owner account: owner calls work while the account is open', own.status === 404, JSON.stringify(own)); // no such user = the guard let it through

  // ── the key screen comes back when the panel session ends, the account stays ──
  await call('POST', '/api/owner/logout');
  await page.goto(BASE + '/owner', { waitUntil: 'networkidle' });
  await page.waitForSelector('.o-login-card');
  ok('panel sign-out: the key screen (the account is still the right one)', (await page.locator('input[name="owner-key"]').count()) === 1);
  await page.fill('input[name="owner-key"]', KEY);
  await page.click('button:has-text("Войти")');
  await page.waitForSelector('.o-stat');
  ok('panel sign-in again: the key opens the panel', true);

  // the panel hides the owner's own account from block / delete
  await page.getByRole('button', { name: 'Пользователи' }).first().click().catch(() => undefined);
  await page.locator('.seg button', { hasText: 'Пользователи' }).click();
  await page.waitForSelector('.dt');
  const mine = page.locator('.dt-open', { hasText: LOGIN }).first();
  await mine.click();
  await page.waitForSelector('.sheet-root');
  const sheetText = (await page.locator('.sheet-root').last().innerText()).toLowerCase();
  ok('owner account: its own row is open in the list (it can be looked at)', sheetText.includes(LOGIN));
  const sheetNow = page.locator('.sheet-root').last();
  ok('owner account: its own sheet says it cannot be blocked or deleted and offers neither button', /заблокировать или удалить его здесь нельзя/.test(await sheetNow.innerText()) && (await sheetNow.getByRole('button', { name: /Заблокировать|Удалить аккаунт/ }).count()) === 0);
  await shot('76-bound-own-row');
  await page.keyboard.press('Escape');

  // ── signing out shuts the panel ─────────────────────────────────────────
  await signOutByRow();
  await page.goto(BASE + '/owner', { waitUntil: 'networkidle' });
  await page.waitForSelector('.empty');
  ok('after sign-out: /owner asks for the owner account again, the owner cookie alone opens nothing', /Войдите в аккаунт владельца/.test(await page.locator('.empty').innerText()) && (await call('GET', '/api/owner/stats')).status === 401);
  ok('after sign-out: the settings row is gone', (await (async () => { await page.goto(BASE + '/settings', { waitUntil: 'networkidle' }); return ownerRow().count(); })()) === 0);

  // signing in to the owner account again brings the entry back, and the panel opens with it
  await signIn(LOGIN, KEY);
  await page.waitForURL(/\/settings$/);
  await settle();
  const nBack = await ownerRow().count();
  ok('sign-in again: the entry is back for the owner account', nBack === 1, `rows: ${nBack}; url ${page.url()}`);

  // ── the "how to switch it on" page (a server without a key): the state is replaced for the check of the layout ──
  await page.route('**/api/owner/state', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ enabled: false, loggedIn: false, expiresAt: null, account: 'ok' }) }));
  await page.goto(BASE + '/owner', { waitUntil: 'networkidle' });
  await page.waitForSelector('.o-howto');
  const how = await page.locator('.o-howto').innerText();
  ok('no key on the server: the page lists the steps (Render → Environment → OWNER_KEY)', /Environment/.test(how) && /OWNER_KEY/.test(how) && (await page.locator('.o-howto li').count()) === 4, how.slice(0, 200));
  ok('no key on the server (phone): no horizontal overflow', (await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 0);
  await shot('75-bound-howto');
  await page.unroute('**/api/owner/state');
} catch (e) {
  failed++;
  console.log(`FAIL  the run stopped: ${e.message}`);
  await page.screenshot({ path: join(OUT, '79-bound-failure.png') }).catch(() => undefined);
}

ok('no console errors or page errors during the run', problems.length === 0, problems.slice(0, 3).join(' ; '));
await browser.close();
console.log(failed ? `owner-bound: ${failed} check(s) FAILED` : 'owner-bound: all checks passed');
process.exit(failed ? 1 : 0);
