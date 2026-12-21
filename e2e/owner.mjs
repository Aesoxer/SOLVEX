/**
 * The owner's panel in a real browser: the entry from the settings, the key screen, sign-in, the overview with the server's own
 * numbers, people (search, block, unblock, delete with the login typed), access keys (create, copy, the key shown once, redeemed by a
 * real account in another browser, revoked), the journal, changing the owner's key, an ended session, and a wide screen.
 * Needs a server started with OWNER_KEY=$E2E_OWNER_KEY (e2e/run.sh does it):
 *   E2E_OWNER_KEY=... BASE=http://127.0.0.1:3100 SHOTS=/tmp/shots node e2e/owner.mjs
 * It changes the owner's key at the end, so it runs once per server (run.sh starts a fresh one every time).
 */
import { mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = (process.env.BASE ?? 'http://127.0.0.1:3000').replace(/\/+$/, '');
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
const mobile = (extra = {}) => browser.newContext({ viewport: { width: 440, height: 956 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'ru-RU', userAgent: UA, ...extra });
const watch = (page) => {
  page.on('console', (m) => {
    if (/Failed to load resource/.test(m.text())) return; // 401/403/429 answers that these checks provoke on purpose
    if (m.type() === 'error' || m.type() === 'warning') problems.push(`console.${m.type()}: ${m.text()} @ ${page.url()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message} @ ${page.url()}`));
};
const shot = async (page, name) => {
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(OUT, `${name}.png`) });
};
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const sheet = (page) => page.locator('.sheet-root').last();
const toastText = (page) => page.locator('.toast span').allInnerTexts().then((l) => l.join(' | '));
const stamp = Date.now().toString(36);
const walk = (dir) => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)]));

/** a call from inside a page (same origin, with the header the server requires for changes) */
const call = (page, method, path, body) =>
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

try {
  // ── no secret in what the browser downloads ───────────────────────────────
  const files = walk(join(root, 'dist', 'web')).filter((f) => /\.(js|css|html|json|webmanifest)$/.test(f));
  ok('no secret: the owner key is not in any file of the web build', files.length > 5 && files.every((f) => !readFileSync(f, 'utf8').includes(KEY)), `${files.length} files`);

  const ctx = await mobile({ permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await ctx.newPage();
  watch(page);

  // ── the entry and the key screen ──────────────────────────────────────────
  await page.goto(BASE + '/settings', { waitUntil: 'networkidle' });
  const entry = page.locator('a.row', { hasText: 'Панель владельца' });
  ok('settings: the owner row is there when the server has an owner', (await entry.count()) === 1);
  await entry.click();
  await page.waitForURL(/\/owner$/);
  await page.waitForSelector('.o-login-card');
  ok('owner: a visitor sees only the key screen', (await page.locator('.o-stat').count()) === 0 && (await page.locator('.seg').count()) === 0 && (await page.locator('.o-login-card input[type="password"]').count()) === 1);
  const anon = await call(page, 'GET', '/api/owner/stats');
  ok('owner: the API answers 401 owner_required without the owner session', anon.status === 401 && anon.body?.error?.code === 'owner_required', JSON.stringify(anon));
  await shot(page, '60-owner-key-screen');

  // ── a wrong key, then the right one ───────────────────────────────────────
  await page.fill('input[name="owner-key"]', 'definitely-not-the-key-000');
  await page.click('button:has-text("Войти")');
  await page.waitForSelector('.o-login-card .notice-error');
  ok('owner: a wrong key is refused with a message and the key screen stays', (await page.locator('.o-login-card').count()) === 1 && (await page.locator('.o-stat').count()) === 0);
  await shot(page, '61-owner-wrong-key');
  await page.fill('input[name="owner-key"]', KEY);
  await page.click('button:has-text("Войти")');
  await page.waitForSelector('.o-stat');
  ok('owner: the right key opens the panel', (await page.locator('.seg button').allInnerTexts()).join('|') === 'Обзор|Пользователи|Ключи|Журнал');
  const oc = (await ctx.cookies()).find((c) => c.name === 'sx_owner');
  ok('owner: the session cookie is HttpOnly, SameSite=Strict and only for /api/owner', !!oc && oc.httpOnly && oc.sameSite === 'Strict' && oc.path === '/api/owner', JSON.stringify(oc));
  const stored = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage].map((s) => Object.entries(s))));
  ok('owner: the key is kept nowhere in the page (storage, document)', !stored.includes(KEY) && !(await page.content()).includes(KEY));

  // ── overview ──────────────────────────────────────────────────────────────
  await page.waitForTimeout(1100); // the numbers finish counting up
  ok('overview: eight number cards', (await page.locator('.o-stat').count()) === 8);
  const body = await page.locator('.o-body').innerText();
  const low = body.toLowerCase(); // section captions are drawn in capitals by CSS, innerText returns them so
  ok('overview: server, API, database, storage, AI, errors and security blocks are there', ['Сервер', 'API', 'База данных', 'Постоянное хранилище', 'ИИ-провайдеры', 'Последние ошибки', 'Безопасность'].every((t) => low.includes(t.toLowerCase())), low.slice(0, 300));
  ok('overview: the real server facts are shown (uptime, Node, memory)', /работает/.test(body) && /Node \d+/.test(body) && /память \d+ МБ/.test(body), body.slice(0, 400));
  ok('overview: without a durable store the page says plainly that data is lost on restart', /пропадут при перезапуске/.test(body));
  ok('overview: ...and tells how to switch the copy on (Cloudflare KV), with no «Сохранить копию сейчас» button that would do nothing', /CLOUDFLARE_ACCOUNT_ID/.test(body) && /STORAGE_KV_API_TOKEN/.test(body) && !/Сохранить копию сейчас/.test(body) && !/Копия данных/.test(body), body.slice(0, 400));
  ok('overview: AI providers that are not set up are shown as off, not as fine', (await page.locator('.o-dot[data-s="off"]').count()) >= 1);
  const apiStats = await call(page, 'GET', '/api/owner/stats');
  const shownUsers = Number((await page.locator('[data-stat="o-users"] .o-stat-n').innerText()).replace(/\s/g, ''));
  ok('overview: the users card shows the number the server counts', shownUsers === apiStats.body.users.total, `${shownUsers} vs ${apiStats.body.users.total}`);
  ok('overview (phone): no horizontal overflow', (await overflow(page)) <= 0, `${await overflow(page)}px`);
  await shot(page, '62-owner-overview');
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await shot(page, '63-owner-overview-bottom');
  await page.evaluate(() => window.scrollTo(0, 0));

  // ── two people to work with: one registers in the app, one through the API ─
  const kidCtx = await mobile();
  const kid = await kidCtx.newPage();
  watch(kid);
  const kidLogin = `kid${stamp}`;
  const pwd = 'correct horse battery 42';
  await kid.goto(BASE + '/account', { waitUntil: 'networkidle' });
  await kid.click('.seg button:has-text("Регистрация")');
  ok('account: registration offers an optional access key field (the server has an owner)', (await kid.locator('input[name="access-key"]').count()) === 1 && /необязательно/.test(await kid.locator('.field:has(input[name="access-key"]) label').innerText()));
  await kid.fill('input[autocomplete="username"]', kidLogin);
  await kid.fill('input[autocomplete="new-password"]', pwd);
  await kid.click('button:has-text("Создать аккаунт")');
  await kid.waitForURL(/\/settings$/);
  await kid.goto(BASE + '/account', { waitUntil: 'networkidle' });
  await kid.waitForSelector(`text=@${kidLogin}`);

  const otherCtx = await mobile();
  const other = await otherCtx.newPage();
  watch(other);
  await other.goto(BASE + '/', { waitUntil: 'networkidle' });
  const otherLogin = `pal${stamp}`;
  const reg = await call(other, 'POST', '/api/auth/register', { login: otherLogin, password: pwd });
  ok('setup: a second account is registered', reg.status === 201 || reg.status === 200, JSON.stringify(reg.body).slice(0, 120));

  // ── people ────────────────────────────────────────────────────────────────
  await page.click('.seg[aria-label="Раздел панели"] button:has-text("Пользователи")');
  await page.waitForSelector('.dt-row');
  ok('users: the address keeps the tab', /tab=users/.test(page.url()));
  await page.fill('input[aria-label="Поиск пользователей"]', otherLogin);
  await page.waitForFunction((l) => document.querySelectorAll('.dt-row').length === 1 && document.querySelector('.dt-row').innerText.includes(l), otherLogin);
  ok('users: search finds exactly the person asked for', (await page.locator('.dt-row').count()) === 1);
  ok('users (phone): the list is cards, not a wide table', await page.locator('.dt-head').evaluate((el) => getComputedStyle(el).display === 'none'));
  ok('users (phone): no horizontal overflow', (await overflow(page)) <= 0, `${await overflow(page)}px`);
  await shot(page, '64-owner-users');
  await page.locator('.dt-open', { hasText: `@${otherLogin}` }).click();
  await page.waitForSelector('.sheet [class*="row"]');
  await shot(page, '65-owner-user-sheet');

  // block: asks first, the person is out at once and cannot come back
  await sheet(page).locator('button:has-text("Заблокировать")').click();
  await page.waitForFunction(() => document.querySelectorAll('.sheet-root').length === 2);
  ok('users: blocking asks for confirmation first', (await sheet(page).innerText()).includes('Заблокировать @' + otherLogin));
  await shot(page, '66-owner-block-confirm');
  await sheet(page).locator('button:has-text("Заблокировать")').click();
  await page.waitForFunction((l) => [...document.querySelectorAll('.dt-row')].some((r) => r.innerText.includes(l) && /заблокирован/.test(r.innerText)), otherLogin);
  ok('users: the row shows the new status', true);
  const me1 = await call(other, 'GET', '/api/me');
  ok('users: the blocked person is signed out on their device at once', me1.body?.user === null, JSON.stringify(me1.body).slice(0, 100));
  const relog = await call(other, 'POST', '/api/auth/login', { login: otherLogin, password: pwd });
  ok('users: the blocked person cannot sign in (403 with a clear message)', relog.status === 403 && /заблокирован/.test(relog.body?.error?.message ?? ''), JSON.stringify(relog));

  // unblock
  await page.locator('.dt-open', { hasText: `@${otherLogin}` }).click();
  await page.waitForSelector('.sheet button:has-text("Разблокировать")');
  await sheet(page).locator('button:has-text("Разблокировать")').click();
  await page.waitForFunction((l) => [...document.querySelectorAll('.dt-row')].some((r) => r.innerText.includes(l) && /активен/.test(r.innerText)), otherLogin);
  const relog2 = await call(other, 'POST', '/api/auth/login', { login: otherLogin, password: pwd });
  ok('users: after unblocking the person signs in again', relog2.status === 200, JSON.stringify(relog2));

  // delete: the login has to be typed, a wrong text keeps the button off
  await page.locator('.dt-open', { hasText: `@${otherLogin}` }).click();
  await page.waitForSelector('.sheet button:has-text("Удалить аккаунт")');
  await sheet(page).locator('button:has-text("Удалить аккаунт")').click();
  await page.waitForSelector('.sheet:has-text("Удалить аккаунт?")');
  const delBtn = sheet(page).locator('button:has-text("Удалить навсегда")');
  ok('users: delete is off until the login is typed', await delBtn.isDisabled());
  await sheet(page).locator('input').fill('not-the-login');
  ok('users: delete stays off for a wrong text', await delBtn.isDisabled());
  await shot(page, '67-owner-delete-confirm');
  await sheet(page).locator('input').fill(otherLogin);
  ok('users: delete turns on when the login matches', await delBtn.isEnabled());
  await delBtn.click();
  await page.waitForFunction(() => document.querySelectorAll('.dt-row').length === 0);
  ok('users: the account disappears from the list', (await page.locator('.dt-row').count()) === 0 && /Никого не нашлось/.test(await page.locator('.o-tab').innerText()));
  const gone = await call(other, 'POST', '/api/auth/login', { login: otherLogin, password: pwd });
  ok('users: the deleted account does not exist any more', gone.status === 401, JSON.stringify(gone));
  await page.fill('input[aria-label="Поиск пользователей"]', '');
  await page.waitForFunction(() => document.querySelectorAll('.dt-row').length >= 1);

  // ── access keys ───────────────────────────────────────────────────────────
  await page.click('.seg[aria-label="Раздел панели"] button:has-text("Ключи")');
  await page.waitForSelector('button:has-text("Создать ключ")');
  // the button is there at once, the list arrives a moment later: wait for it instead of reading the skeleton
  await page.waitForFunction(() => /Ключей ещё нет/.test(document.querySelector('.o-tab')?.textContent ?? ''), undefined, { timeout: 5000 }).catch(() => undefined);
  ok('keys: nothing yet, and the page says so', /Ключей ещё нет/.test(await page.locator('.o-tab').innerText()));
  await shot(page, '68-owner-keys-empty');
  await page.click('button:has-text("Создать ключ")');
  await page.waitForSelector('.sheet:has-text("Новый ключ доступа")');
  const presets = await page.locator('.o-presets .chip').allInnerTexts();
  ok('keys: every lifetime of the spec is offered (1, 7, 30, 90, 180 days, 1 year, own date, none)', presets.join('|') === '1 день|7 дней|30 дней|90 дней|180 дней|1 год|Своя дата|Бессрочный', presets.join('|'));
  await page.click('.o-presets .chip:has-text("Своя дата")');
  ok('keys: "own date" shows a date and time field', (await sheet(page).locator('input[type="datetime-local"]').count()) === 1);
  await shot(page, '69-owner-key-form');
  await page.click('.o-presets .chip:has-text("7 дней")');
  ok('keys: other lifetimes hide it', (await sheet(page).locator('input[type="datetime-local"]').count()) === 0);
  await sheet(page).getByLabel('Активаций').fill('2');
  await sheet(page).getByLabel('Заметка').fill('8Б e2e');
  await sheet(page).locator('button:has-text("Создать ключ")').click();
  await page.waitForSelector('[data-testid="created-key"]');
  const full = (await page.locator('[data-testid="created-key"]').innerText()).trim();
  ok('keys: the key has the SVX-XXXX-XXXX-XXXX-XXXX-XXXX shape', /^SVX(-[0-9A-HJKMNP-TV-Z]{4}){5}$/.test(full), full);
  await shot(page, '70-owner-key-created');
  await page.click('button:has-text("Скопировать ключ")');
  await page.waitForSelector('button:has-text("Скопировано")');
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  ok('keys: one tap copies the key to the clipboard', clip === full, `${clip.slice(0, 12)}…`);
  await sheet(page).locator('button:has-text("Готово")').click();
  await page.waitForTimeout(900);
  const listText = await page.locator('.o-tab').innerText();
  ok('keys: the new key is in the list with its first group, status and activations', listText.includes(`SVX-${full.slice(4, 8)}-`) && /активен/.test(listText) && /0 из 2/.test(listText) && /8Б e2e/.test(listText), listText.slice(0, 300));
  ok('keys: the full key is gone from the page after the window is closed', !(await page.content()).includes(full.slice(9)));
  await shot(page, '71-owner-keys-list');

  // ── a real account uses the key in the app ────────────────────────────────
  await kid.goto(BASE + '/account', { waitUntil: 'networkidle' });
  await kid.locator('button.row:has-text("Ключ доступа")').click();
  await kid.waitForSelector('.sheet:has-text("Ключ доступа")');
  await kid.locator('.sheet input[name="access-key"]').fill('SVX-AAAA-AAAA-AAAA-AAAA-AAAA');
  await kid.locator('.sheet button:has-text("Активировать")').click();
  await kid.waitForSelector('.sheet .notice-error');
  ok('account: a key that does not exist is refused with a message', /Такого ключа нет/.test(await kid.locator('.sheet .notice-error').innerText()));
  await kid.locator('.sheet input[name="access-key"]').fill(full.toLowerCase().replace(/-/g, ' '));
  await kid.locator('.sheet button:has-text("Активировать")').click();
  await kid.waitForFunction(() => /Ключ принят/.test(document.querySelector('.toasts')?.innerText ?? ''));
  const meKid = await call(kid, 'GET', '/api/me');
  ok('account: the key is accepted (typed in lower case with spaces), the account has the access', meKid.body?.access?.active === true && meKid.body.access.dailyLimit >= 600, JSON.stringify(meKid.body?.access));
  await kid.waitForTimeout(500);
  ok('account: the row tells about the key', /Действует до/.test(await kid.locator('button.row:has-text("Ключ доступа")').innerText()));
  await shot(kid, '72-account-key');

  // ── the owner sees it, then takes it back ─────────────────────────────────
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.dt-row');
  ok('owner: after a reload the session is still there and the tab is the same', /tab=keys/.test(page.url()) && (await page.locator('.seg[aria-label="Раздел панели"] [aria-pressed="true"]').innerText()) === 'Ключи');
  ok('keys: the list shows 1 of 2 activations', /1 из 2/.test(await page.locator('.dt-row').first().innerText()));
  await page.locator('.dt-open').first().click();
  await page.waitForSelector('.sheet:has-text("Кто активировал")');
  await page.waitForFunction((l) => document.querySelector('.sheet')?.innerText.includes(l), `@${kidLogin}`);
  ok('keys: the key sheet says who activated it', true);
  await shot(page, '73-owner-key-sheet');
  await sheet(page).locator('button:has-text("Отозвать ключ")').click();
  await page.waitForFunction(() => document.querySelectorAll('.sheet-root').length === 2);
  await sheet(page).locator('button:has-text("Отозвать")').click();
  await page.waitForFunction(() => /отозван/.test(document.querySelector('.dt-row')?.innerText ?? ''));
  ok('keys: revoking asks first and the row shows "отозван"', true);
  const meKid2 = await call(kid, 'GET', '/api/me');
  ok('keys: the account loses the access at once', meKid2.body?.access?.active === false, JSON.stringify(meKid2.body?.access));
  await page.click('.seg[aria-label="Фильтр по статусу"] button:has-text("Отозванные")');
  await page.waitForFunction(() => document.querySelectorAll('.dt-row').length === 1);
  ok('keys: the status filter works', true);
  await page.click('.seg[aria-label="Фильтр по статусу"] button:has-text("Активные")');
  await page.waitForFunction(() => document.querySelectorAll('.dt-row').length === 0);
  ok('keys: a filter without matches says so', /Таких ключей нет/.test(await page.locator('.o-tab').innerText()));

  // ── journal ───────────────────────────────────────────────────────────────
  await page.click('.seg[aria-label="Раздел панели"] button:has-text("Журнал")');
  await page.waitForSelector('.dt-row');
  const journal = await page.locator('.o-tab').innerText();
  ok('journal: every owner action is written down', ['Вход владельца', 'Пользователь заблокирован', 'Пользователь разблокирован', 'Аккаунт удалён', 'Создан ключ доступа', 'Ключ доступа отозван', 'Неудачная попытка входа'].every((t) => journal.includes(t)), journal.slice(0, 400));
  ok('journal: it holds no key and no password', !journal.includes(full.slice(9)) && !journal.includes(pwd) && !journal.includes(KEY));
  await shot(page, '74-owner-journal');

  // ── the owner's own key ───────────────────────────────────────────────────
  await page.click('.seg[aria-label="Раздел панели"] button:has-text("Обзор")');
  await page.waitForSelector('.o-stat');
  await page.locator('button.row:has-text("Сменить ключ владельца")').click();
  await page.waitForSelector('.sheet:has-text("Текущий ключ")');
  await sheet(page).getByLabel('Текущий ключ').fill('not-the-current-key-00000');
  await sheet(page).locator('button:has-text("Сменить ключ")').click();
  await page.waitForSelector('.sheet .notice-error');
  ok('rotation: a wrong current key is refused', /неверно/.test(await page.locator('.sheet .notice-error').innerText()));
  await sheet(page).getByLabel('Текущий ключ').fill(KEY);
  await sheet(page).locator('button:has-text("Сменить ключ")').click();
  await page.waitForSelector('[data-testid="owner-new-key"]');
  const newKey = (await page.locator('[data-testid="owner-new-key"]').innerText()).trim();
  ok('rotation: the server makes a new strong key and shows it once', /^OWN(-[0-9A-HJKMNP-TV-Z]{8}){4}$/.test(newKey), newKey.slice(0, 8));
  await shot(page, '75-owner-key-rotated');
  await sheet(page).locator('button:has-text("Готово")').click();
  await page.waitForTimeout(700);
  ok('rotation: the new key left the page when the window closed', !(await page.content()).includes(newKey));

  // sign out → the old key no longer works, the new one does
  await page.click('button:has-text("Выйти")');
  await page.waitForSelector('.o-login-card');
  const afterOut = await call(page, 'GET', '/api/owner/stats');
  ok('owner: signing out ends the session on the server too', afterOut.status === 401 && afterOut.body?.error?.code === 'owner_required');
  await page.fill('input[name="owner-key"]', KEY);
  await page.click('button:has-text("Войти")');
  await page.waitForSelector('.o-login-card .notice-error');
  ok('rotation: the old key does not open the panel any more', (await page.locator('.o-stat').count()) === 0);
  await page.fill('input[name="owner-key"]', newKey);
  await page.click('button:has-text("Войти")');
  await page.waitForSelector('.o-stat');
  ok('rotation: the new key does', true);

  // a session that ended on the server: the page goes back to the key screen by itself
  await ctx.clearCookies({ name: 'sx_owner' });
  await page.click('.o-refresh');
  await page.waitForSelector('.o-login-card');
  ok('owner: when the session ends the page returns to the key screen', (await page.locator('.o-stat').count()) === 0);
  await shot(page, '76-owner-session-ended');
  await ctx.close();

  // ── a wide screen: a real table ───────────────────────────────────────────
  const wide = await browser.newContext({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1, locale: 'ru-RU' });
  const wp = await wide.newPage();
  watch(wp);
  await wp.goto(BASE + '/owner?tab=users', { waitUntil: 'networkidle' });
  await wp.waitForSelector('.o-login-card');
  await wp.fill('input[name="owner-key"]', newKey);
  await wp.click('button:has-text("Войти")');
  await wp.waitForSelector('.dt-row');
  ok('wide: the list becomes a table with a header', await wp.locator('.dt-head').evaluate((el) => getComputedStyle(el).display === 'grid'));
  const cols = (await wp.locator('.dt-th').allInnerTexts()).map((t) => t.toLowerCase()); // drawn in capitals by CSS
  ok('wide: the columns are the record\'s fields', cols.includes('пользователь') && cols.includes('статус') && cols.includes('регистрация'), cols.join('|'));
  ok('wide: the row cells sit side by side', await wp.locator('.dt-row').first().evaluate((el) => getComputedStyle(el).display === 'grid'));
  ok('wide: no horizontal overflow', (await overflow(wp)) <= 0, `${await overflow(wp)}px`);
  await shot(wp, '77-owner-users-wide');
  await wp.click('.seg[aria-label="Раздел панели"] button:has-text("Обзор")');
  await wp.waitForSelector('.o-stat');
  await wp.waitForTimeout(900);
  ok('wide: the number cards are four in a row', await wp.locator('.o-stats').evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length === 4));
  await shot(wp, '78-owner-overview-wide');
  await wide.close();
  await kidCtx.close();
  await otherCtx.close();
} catch (e) {
  failed++;
  console.log(`FAIL  the run stopped: ${String(e?.stack ?? e).split('\n').slice(0, 4).join(' | ')}`);
}

const uniq = [...new Set(problems)];
if (uniq.length) {
  console.log(`\n${uniq.length} problem(s) logged by the page:`);
  for (const p of uniq) console.log('  - ' + p);
}
await browser.close();
process.exit(failed || uniq.length ? 1 : 0);
