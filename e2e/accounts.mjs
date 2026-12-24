/**
 * Whose data is on the screen, in a real browser: several people on one phone, one person on two devices.
 *
 *  - what a guest has is not carried into an account, and one account never sees another's (history, favourites, settings, theme);
 *  - signing out takes the account's data off the device (after asking, if something exists only there) and brings the guest's back;
 *  - signing in again brings the account's data back from the server;
 *  - another tab of the same browser follows a sign-in and a sign-out;
 *  - a second device gets the new, the favourite and the deleted solutions and the settings of the first;
 *  - a session closed from another device hides the data there but keeps it;
 *  - a deletion made without a network is sent later; a sign-out the server did not hear is finished later and is not undone by a reload;
 *  - deleting the account, or "delete all data on this device", leaves nothing of it on the device;
 *  - a device that was signed in before data was kept per person keeps what it showed, under the account; a guest's data is never handed over.
 *
 * Runs against a server of its own (e2e/run.sh starts it) at BASE_ACCOUNTS:
 *   BASE_ACCOUNTS=http://127.0.0.1:3103 SHOTS=/tmp/shots node e2e/accounts.mjs
 */
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = (process.env.BASE_ACCOUNTS ?? 'http://127.0.0.1:3103').replace(/\/+$/, '');
const OUT = process.env.SHOTS ?? join(root, 'e2e', 'shots');
mkdirSync(OUT, { recursive: true });

let failed = 0;
const problems = [];
const ok = (name, cond, detail = '') => {
  if (!cond) failed++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail ? `  — ${detail}` : ''}`);
};

const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
const PWD = 'correct horse battery 42';
const HIDE = 'Прятать ответ до нажатия';
const SYNC = 'Сохранять историю в аккаунте';
const stamp = Date.now().toString(36);
const [A, B, C, D] = [`ua${stamp}`, `ub${stamp}`, `uc${stamp}`, `ud${stamp}`];
const [G1, A1, A2, B1, A3] = ['3x + 3 = 12', '5x - 5 = 20', '4x + 4 = 20', '2x + 6 = 14', '6x + 6 = 30'];

const browser = await chromium.launch();
let cutting = false; // while the network is cut on purpose, its errors are not problems

async function openPage(ctx, label) {
  const page = await ctx.newPage();
  page.on('console', (m) => {
    if (cutting || /Failed to load resource/.test(m.text())) return; // the 401/404 answers these checks provoke on purpose
    if (/Service Worker registration blocked by Playwright/.test(m.text())) return;
    if (m.type() === 'error' || m.type() === 'warning') problems.push(`${label} console.${m.type()}: ${m.text()} @ ${page.url()}`);
  });
  page.on('pageerror', (e) => problems.push(`${label} pageerror: ${e.message} @ ${page.url()}`));
  return page;
}
/** A device of its own: own storage and cookies. (The service worker is off: this suite is about accounts, and the network is cut per request.) */
async function device(label) {
  const ctx = await browser.newContext({ viewport: { width: 440, height: 956 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'ru-RU', userAgent: UA, serviceWorkers: 'block' });
  return { ctx, page: await openPage(ctx, label) };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** waits until the check is true: a sync between devices takes a request or two */
async function until(check, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await check().catch(() => false);
    if (v || Date.now() > end) return v;
    await sleep(150);
  }
}
const go = (p, path) => p.goto(BASE + path, { waitUntil: 'networkidle' });
/** the router keeps the outgoing page on screen while the new one slides in: look only after it left */
const settle = (p) => p.waitForTimeout(900);
const shot = async (p, name) => {
  await p.waitForTimeout(450);
  await p.screenshot({ path: join(OUT, `${name}.png`) });
};
const call = (p, method, path, body) =>
  p.evaluate(
    async ([m, u, b]) => {
      const r = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'solvex' }, body: b === undefined ? undefined : JSON.stringify(b) });
      return { status: r.status, body: await r.json().catch(() => null) };
    },
    [method, path, body],
  );
const server = async (p, what) => (await call(p, 'GET', `/api/${what}`)).body;
const strip = (s) => String(s).replace(/\s+/g, '');
const serverTasks = async (p) => ((await server(p, 'history'))?.items ?? []).map((i) => strip(i.result.task.text));

// ── what is on the device ────────────────────────────────────────────────────
const ls = (p, key) => p.evaluate((k) => localStorage.getItem(k), key);
const lsJson = async (p, key) => JSON.parse((await ls(p, key)) ?? 'null');
const accountKeys = (p, id = '') => p.evaluate((prefix) => Object.keys(localStorage).filter((k) => k.startsWith(prefix)).sort(), id ? `solvex.u.${id}.` : 'solvex.u.');
const isGuest = async (p) => [null, 'g'].includes(await ls(p, 'solvex.scope'));
const scheme = (p) => p.evaluate(() => document.documentElement.dataset.scheme);

// ── what is on the screen ────────────────────────────────────────────────────
/** the task lines of the history screen as it is now, without a reload */
const rows = async (p) => (await p.locator('.hist-row .row-title').allInnerTexts()).map(strip);
const has = (list, task) => list.includes(strip(task));
async function history(p) {
  await go(p, '/history');
  await p.waitForSelector('.hist-row, .empty');
  await p.waitForTimeout(700); // the account's list may still be on its way
  return rows(p);
}
const rowOf = (p, task) => p.locator('.hist-row', { hasText: task });
const starred = (p, task) => rowOf(p, task).locator('button.star-btn').first().getAttribute('aria-pressed');
const sheetWith = (p, title) => p.locator('.sheet-root', { hasText: title });
const rowButton = (p, title) => p.locator('button.row').filter({ has: p.locator('.row-title', { hasText: title }) });
const toggle = (p, label) => p.locator(`button[role=switch][aria-label="${label}"]`);
async function switchOn(p, path, label) {
  await go(p, path);
  await p.waitForSelector('.set');
  return (await toggle(p, label).getAttribute('aria-checked')) === 'true';
}
async function pickTheme(p, name) {
  await go(p, '/settings/appearance');
  await p.waitForSelector('.theme-card');
  await p.locator('.theme-card button', { hasText: name }).click();
  await p.waitForTimeout(400);
}

// ── what a person does ───────────────────────────────────────────────────────
async function signUp(p, login) {
  await go(p, '/account');
  await p.click('.seg button:has-text("Регистрация")');
  await p.fill('input[name="username"]', login);
  await p.fill('input[name="password"]', PWD);
  await p.click('button:has-text("Создать аккаунт")');
  await p.waitForURL(/\/settings$/);
  await settle(p);
  return (await server(p, 'me')).user.id;
}
async function signIn(p, login) {
  await go(p, '/account');
  await p.fill('input[name="username"]', login);
  await p.fill('input[name="password"]', PWD);
  await p.click('button:has-text("Войти")');
  await p.waitForURL(/\/settings$/);
  await settle(p);
}
async function signOut(p) {
  await go(p, '/account');
  await rowButton(p, /^Выйти$/).click();
  await p.waitForURL(/\/settings$/);
  await settle(p);
}
async function solve(p, task) {
  await go(p, '/solve');
  await p.fill('textarea', task);
  await p.click('button:has-text("Решить")');
  await p.waitForURL(/\/result\//, { timeout: 30000 });
  await p.waitForSelector('.answer-text, .reveal'); // «Прятать ответ» shows a button instead of the answer
}
async function deleteRow(p, task) {
  await rowOf(p, task).locator('button[aria-label="Удалить"]').click();
  await sheetWith(p, 'Удалить решение?').getByRole('button', { name: 'Удалить', exact: true }).click();
}
/** the app is told the network is back: it reads the account again */
const wake = (p) => p.evaluate(() => window.dispatchEvent(new Event('online')));
/** the app comes back to the front */
const front = (p) => p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

const phone = await device('phone');
const p = phone.page;
let second = null;
let idA = '';

try {
  // ── a guest ───────────────────────────────────────────────────────────────
  await go(p, '/settings/study');
  await p.waitForSelector('.set');
  await toggle(p, HIDE).click();
  await p.waitForTimeout(300);
  await solve(p, G1);
  const g0 = await history(p);
  ok('guest: the solution is in the history', g0.length === 1 && has(g0, G1), g0.join(' | '));
  ok('guest: nothing is written for an account', (await accountKeys(p)).length === 0);

  // ── account A ─────────────────────────────────────────────────────────────
  idA = await signUp(p, A);
  ok('A: the device now shows the account', (await ls(p, 'solvex.scope')) === `u:${idA}`, String(await ls(p, 'solvex.scope')));
  const a0 = await history(p);
  ok('A: starts with an empty history: the guest’s solution is not carried over', a0.length === 0, a0.join(' | '));
  ok('A: nor is the guest’s setting', !(await switchOn(p, '/settings/study', HIDE)));
  ok('A: the guest keeps its own data underneath', (await lsJson(p, 'solvex.history.v1'))?.length === 1);
  await solve(p, A1);
  ok('A: the solution is kept in the account', await until(async () => has(await serverTasks(p), A1)));
  ok('A: and on the device under the account’s keys, not the guest’s', (await lsJson(p, `solvex.u.${idA}.history.v1`))?.length === 1 && (await lsJson(p, 'solvex.history.v1'))?.length === 1);
  await history(p);
  await rowOf(p, A1).locator('button[aria-label="В избранное"]').click();
  ok('A: a favourite reaches the account', await until(async () => (await server(p, 'history')).items[0]?.favorite === true));
  await pickTheme(p, 'Arctic');
  ok('A: the light theme repaints the app', (await scheme(p)) === 'light', String(await scheme(p)));
  ok('A: and is saved in the account', await until(async () => (await server(p, 'settings')).settings?.values?.['appearance.theme'] === 'arctic'));
  await shot(p, '80-account-a');

  // ── A signs out ───────────────────────────────────────────────────────────
  await signOut(p);
  ok('sign-out: the device is the guest’s again', await isGuest(p));
  ok('sign-out: nothing of the account stays on the device', (await accountKeys(p)).length === 0 && !((await ls(p, 'solvex.scopes')) ?? '').includes(idA), (await accountKeys(p)).join(' '));
  ok('sign-out: the session is closed on the server', (await server(p, 'me')).user === null);
  ok('sign-out: the guest’s own theme is back', (await scheme(p)) === 'dark', String(await scheme(p)));
  const g1 = await history(p);
  ok('sign-out: the guest sees only its own history', g1.length === 1 && has(g1, G1), g1.join(' | '));
  ok('sign-out: and its own setting', await switchOn(p, '/settings/study', HIDE));

  // ── account B on the same phone ───────────────────────────────────────────
  await signUp(p, B);
  const b0 = await history(p);
  ok('B: sees nothing of A or of the guest', b0.length === 0 && (await scheme(p)) === 'dark' && !(await switchOn(p, '/settings/study', HIDE)), b0.join(' | '));
  ok('B: the server holds none of A’s settings for it', (await server(p, 'settings')).settings === null);
  await solve(p, B1);
  await until(async () => has(await serverTasks(p), B1));
  const bTasks = await serverTasks(p);
  ok('B: its own solution and only that', bTasks.length === 1 && has(bTasks, B1), bTasks.join(' | '));
  await signOut(p);

  // ── another tab of the same browser ───────────────────────────────────────
  const tab2 = await openPage(phone.ctx, 'tab 2');
  const t0 = await history(tab2);
  ok('second tab: the guest’s list to begin with', t0.length === 1 && has(t0, G1), t0.join(' | '));
  await signIn(p, A);
  ok('second tab: follows a sign-in made in the first, without a reload', await until(async () => {
    const r = await rows(tab2);
    return has(r, A1) && !has(r, G1);
  }), (await rows(tab2)).join(' | '));
  const back = await history(p);
  ok('A again: the history comes back from the server', back.length === 1 && has(back, A1), back.join(' | '));
  ok('A again: the favourite too', (await starred(p, A1)) === 'true');
  ok('A again: and the theme', await until(async () => (await scheme(p)) === 'light'));
  await signOut(p);
  ok('second tab: follows the sign-out', await until(async () => {
    const r = await rows(tab2);
    return has(r, G1) && !has(r, A1);
  }), (await rows(tab2)).join(' | '));
  ok('second tab: says nothing about a lost session (it was a sign-out)', (await tab2.locator('.toast', { hasText: 'Сеанс завершён' }).count()) === 0);
  ok('second tab: did not bring the account’s data back onto the device', (await accountKeys(p)).length === 0, (await accountKeys(p)).join(' '));
  await tab2.close();

  // ── the same account on a second device ───────────────────────────────────
  await signIn(p, A);
  second = await device('second device');
  const q = second.page;
  await signIn(q, A);
  const seen = await history(q);
  ok('second device: the history and the favourite', has(seen, A1) && (await starred(q, A1)) === 'true', seen.join(' | '));
  ok('second device: the theme', await until(async () => (await scheme(q)) === 'light'));

  await solve(p, A2);
  ok('a new solution on the phone is saved', await until(async () => has(await serverTasks(p), A2)));
  await wake(q);
  ok('second device: it arrives', await until(async () => has(await rows(q), A2)), (await rows(q)).join(' | '));

  await history(p);
  await deleteRow(p, A1);
  ok('deleting on the phone reaches the account', await until(async () => !has(await serverTasks(p), A1)));
  await wake(q);
  ok('second device: the deleted one goes away (favourite as it was)', await until(async () => {
    const r = await rows(q);
    return !has(r, A1) && has(r, A2);
  }), (await rows(q)).join(' | '));

  // coming back to the front: at most one check in 15 seconds, then the news of the other device shows
  await history(p);
  let asked = 0;
  p.on('request', (r) => {
    if (r.method() === 'GET' && new URL(r.url()).pathname === '/api/me') asked++;
  });
  await wake(p);
  await p.waitForTimeout(700);
  asked = 0;
  await front(p);
  await p.waitForTimeout(700);
  ok('back to the front right after a check: the server is not asked again', asked === 0, `asked ${asked} times`);
  await rowOf(q, A2).locator('button[aria-label="В избранное"]').click();
  await until(async () => (await server(q, 'history')).items.find((i) => strip(i.result.task.text) === strip(A2))?.favorite === true);
  await p.waitForTimeout(15_500);
  await front(p);
  ok('back to the front later: a favourite set on the other device shows', await until(async () => (await starred(p, A2)) === 'true'), `asked ${asked} times, pressed=${await starred(p, A2)}`);

  await pickTheme(q, 'Graphite');
  ok('a theme picked on the second device is saved', await until(async () => (await server(q, 'settings')).settings?.values?.['appearance.theme'] === 'graphite'));
  await wake(p);
  ok('and reaches the phone', await until(async () => (await lsJson(p, `solvex.u.${idA}.settings.v1`))?.values?.['appearance.theme'] === 'graphite' && (await scheme(p)) === 'dark'));

  // ── a session closed from another device ──────────────────────────────────
  await history(q);
  await go(p, '/account');
  const listed = p.locator('section', { hasText: 'Устройства' }).locator('.row');
  await until(async () => (await listed.count()) >= 2);
  const devices = (await listed.allInnerTexts()).map((s) => s.replace(/\s+/g, ' '));
  ok('devices are listed by name, not by the browser’s raw line', devices.length >= 2 && devices.every((d) => d.startsWith('iPhone · Safari')) && devices.filter((d) => d.includes('Это устройство')).length === 1, devices.join(' | '));
  await shot(p, '80-devices');
  await p.getByRole('button', { name: 'Завершить остальные' }).click();
  ok('«Завершить остальные»: the server closes the second device’s session', await until(async () => (await server(q, 'me')).user === null));
  await wake(q);
  ok('second device: says the session ended', await until(async () => (await q.locator('.toast', { hasText: 'Сеанс завершён' }).count()) > 0));
  await shot(q, '81-session-ended');
  ok('second device: goes back to the guest', await isGuest(q));
  ok('second device: keeps the account’s data, hidden', (await accountKeys(q, idA)).length > 0 && (await rows(q)).length === 0, `${(await accountKeys(q, idA)).length} keys, rows: ${(await rows(q)).join()}`);
  await signIn(q, A);
  const again = await history(q);
  ok('second device: signing in again shows it', has(again, A2), again.join(' | '));

  // ── without a network ─────────────────────────────────────────────────────
  await history(p);
  cutting = true;
  await phone.ctx.setOffline(true);
  await deleteRow(p, A2);
  await p.waitForTimeout(600);
  ok('offline: the solution leaves the phone at once', !has(await rows(p), A2), (await rows(p)).join(' | '));
  ok('offline: the change waits in the queue', ((await lsJson(p, `solvex.u.${idA}.outbox.v1`)) ?? []).length === 1);
  ok('offline: the account does not know yet', has(await serverTasks(q), A2));
  await phone.ctx.setOffline(false); // fires `online` in the page, as on a phone
  cutting = false;
  ok('back online: the deletion reaches the account', await until(async () => !has(await serverTasks(q), A2)));
  ok('back online: the queue is empty', await until(async () => (await ls(p, `solvex.u.${idA}.outbox.v1`)) === null));

  // ── what exists only here is not thrown away silently ──────────────────────
  await go(p, '/settings/privacy');
  await p.waitForSelector('.set');
  await toggle(p, SYNC).click();
  await p.waitForTimeout(300);
  await solve(p, A3);
  ok('history not kept in the account: the server does not get it', !has(await serverTasks(p), A3));
  await go(p, '/account');
  await rowButton(p, /^Выйти$/).click();
  const ask = sheetWith(p, 'Выйти из аккаунта?');
  await ask.waitFor();
  ok('sign-out asks first and says how many exist only here', /: 1\. Они хранятся только на этом устройстве/.test(await ask.innerText()), await ask.innerText());
  await shot(p, '82-sign-out-asks');
  await ask.getByRole('button', { name: 'Отмена' }).click();
  await p.waitForTimeout(600);
  ok('«Отмена»: still signed in, nothing is gone', (await ls(p, 'solvex.scope')) === `u:${idA}` && (await lsJson(p, `solvex.u.${idA}.history.v1`))?.length === 1);
  await rowButton(p, /^Выйти$/).click();
  await sheetWith(p, 'Выйти из аккаунта?').getByRole('button', { name: 'Выйти и удалить' }).click();
  await p.waitForURL(/\/settings$/);
  await settle(p);
  ok('confirmed: signed out, the account’s data is off the device', (await isGuest(p)) && (await accountKeys(p)).length === 0);

  // ── a sign-out the server did not hear ────────────────────────────────────
  await signIn(p, A);
  await go(p, '/account');
  await p.route('**/api/auth/logout', (r) => r.abort('internetdisconnected'));
  cutting = true;
  await rowButton(p, /^Выйти$/).click();
  await p.waitForURL(/\/settings$/);
  ok('sign-out without the server: the device is the guest’s at once', (await isGuest(p)) && (await accountKeys(p)).length === 0);
  ok('it says the session is still to be closed', await until(async () => (await p.locator('.toast', { hasText: 'Связи с сервером нет' }).count()) > 0));
  await go(p, '/'); // a reload: the cookie is still in the browser
  await p.waitForTimeout(900);
  ok('after a reload: still signed out, the old session is not taken up again', (await isGuest(p)) && (await accountKeys(p)).length === 0, (await accountKeys(p)).join(' '));
  ok('(the server still holds that session: it never heard)', (await server(p, 'me')).user !== null);
  await p.unroute('**/api/auth/logout');
  cutting = false;
  await wake(p);
  ok('the connection returns: the session is closed on the server', await until(async () => (await server(p, 'me')).user === null));
  ok('and the reminder is gone', (await ls(p, 'solvex.logout.v1')) === null);

  // ── deleting the account ──────────────────────────────────────────────────
  const idC = await signUp(p, C);
  await solve(p, B1);
  await go(p, '/account');
  await rowButton(p, /^Удалить аккаунт$/).click();
  await sheetWith(p, 'Удалить аккаунт?').locator('input[name="password"]').fill(PWD);
  await sheetWith(p, 'Удалить аккаунт?').getByRole('button', { name: 'Удалить навсегда' }).click();
  await sheetWith(p, 'Точно удалить?').getByRole('button', { name: 'Удалить навсегда' }).click();
  ok('account deleted: nothing of it stays on the device', await until(async () => (await isGuest(p)) && (await accountKeys(p, idC)).length === 0));
  ok('account deleted: it cannot be signed into', (await call(p, 'POST', '/api/auth/login', { login: C, password: PWD })).status === 401);

  // ── "delete all data on this device" ──────────────────────────────────────
  // the second device is signed in as A: the phone closes that session, so a hidden copy of the account is left there
  await signIn(p, A);
  await go(p, '/account');
  await p.getByRole('button', { name: 'Завершить остальные' }).click();
  await until(async () => (await server(q, 'me')).user === null);
  await wake(q);
  await until(() => isGuest(q));
  await go(q, '/settings/study'); // and the guest of that device has something of its own
  await q.waitForSelector('.set');
  await toggle(q, HIDE).click();
  await q.waitForTimeout(300);
  ok('second device before the wipe: a hidden copy of the account and the guest’s own setting', (await accountKeys(q, idA)).length > 0 && (await lsJson(q, 'solvex.settings.v1'))?.values?.['study.hideAnswer'] === true);
  await go(q, '/settings/data');
  await rowButton(q, /^Удалить все данные на устройстве$/).click();
  await sheetWith(q, 'Удалить все данные на устройстве?').getByRole('button', { name: 'Удалить всё' }).click();
  await q.waitForURL(BASE + '/');
  await q.waitForTimeout(900);
  ok('delete all data: no account’s data is left', (await accountKeys(q)).length === 0, (await accountKeys(q)).join(' '));
  ok('delete all data: the guest’s is gone too', (await lsJson(q, 'solvex.settings.v1'))?.values?.['study.hideAnswer'] === undefined && !(await switchOn(q, '/settings/study', HIDE)));

  // ── a device from before data was kept per person ─────────────────────────
  const old = await device('old device');
  const o = old.page;
  await solve(o, G1);
  await pickTheme(o, 'Graphite');
  // a new session appears (here: by the API) while the device is already marked as the guest's: the guest's data is not handed over
  const made = await call(o, 'POST', '/api/auth/register', { login: D, password: PWD });
  const idD = made.body.user.id;
  await go(o, '/history');
  await o.waitForTimeout(900);
  ok('a guest’s data is not handed to an account that appears on the device', (await ls(o, 'solvex.scope')) === `u:${idD}` && (await history(o)).length === 0 && (await lsJson(o, 'solvex.history.v1'))?.length === 1);
  await call(o, 'POST', '/api/auth/logout');
  await go(o, '/');
  await o.waitForTimeout(600);
  // now as the old version left it: nothing says whose the data is, and somebody is signed in
  await o.evaluate(() => {
    for (const k of Object.keys(localStorage)) if (k === 'solvex.scope' || k === 'solvex.scopes' || k.startsWith('solvex.u.')) localStorage.removeItem(k);
  });
  await call(o, 'POST', '/api/auth/login', { login: D, password: PWD });
  await go(o, '/history');
  const kept = await history(o);
  ok('update: what the signed-in person saw stays theirs', (await ls(o, 'solvex.scope')) === `u:${idD}` && has(kept, G1), `scope ${await ls(o, 'solvex.scope')}, rows ${kept.join(' | ')}`);
  ok('update: moved under the account, not copied', (await ls(o, 'solvex.history.v1')) === null && (await lsJson(o, `solvex.u.${idD}.history.v1`))?.length === 1);
  ok('update: their theme too', (await lsJson(o, `solvex.u.${idD}.settings.v1`))?.values?.['appearance.theme'] === 'graphite');
} catch (e) {
  failed++;
  console.log(`FAIL  the run stopped: ${e.message.split('\n')[0]}`);
  await p.screenshot({ path: join(OUT, '89-accounts-failure.png') }).catch(() => undefined);
  if (second) await second.page.screenshot({ path: join(OUT, '89-accounts-failure-2.png') }).catch(() => undefined);
}

ok('no console errors or page errors during the run', problems.length === 0, problems.slice(0, 3).join(' ; '));
await browser.close();
console.log(failed ? `accounts: ${failed} check(s) FAILED` : 'accounts: all checks passed');
process.exit(failed ? 1 : 0);
