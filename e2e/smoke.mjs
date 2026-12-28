/**
 * End-to-end walk through the real app in Chromium at iPhone 16 Pro Max size (440×956 CSS px, 2× pixels).
 * Needs a running server:  node dist/server/index.js   (BASE defaults to http://127.0.0.1:3000)
 * Writes screenshots to $SHOTS (default e2e/shots) and exits with code 1 if any check fails or the page logs an error.
 *
 *   BASE=http://127.0.0.1:3100 SHOTS=/tmp/shots node e2e/smoke.mjs
 */
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = (process.env.BASE ?? 'http://127.0.0.1:3000').replace(/\/+$/, '');
const OUT = process.env.SHOTS ?? join(root, 'e2e', 'shots');
mkdirSync(OUT, { recursive: true });

const results = [];
const problems = [];
let offlineOnPurpose = false;
const check = (name, cond, detail = '') => {
  results.push({ name, ok: !!cond, detail });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail ? `  — ${detail}` : ''}`);
};

const browser = await chromium.launch();
const ctx = await browser.newContext({
  viewport: { width: 440, height: 956 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  locale: 'ru-RU',
  timezoneId: 'Asia/Tokyo', // far ahead of UTC on purpose: catches code that mixes up the local and the UTC date
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1',
});
const page = await ctx.newPage();
page.on('console', (m) => {
  if (offlineOnPurpose) return;
  if (/Failed to load resource/.test(m.text()) && /\/api\/covers\//.test(m.location().url ?? '')) return; // a cover that is not there: the drawn one stays
  if (m.type() === 'error' || m.type() === 'warning') problems.push(`console.${m.type()}: ${m.text()} @ ${page.url()}`);
});
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message} @ ${page.url()}`));
page.on('requestfailed', (r) => offlineOnPurpose || problems.push(`requestfailed: ${r.url()} ${r.failure()?.errorText ?? ''}`));

const shot = async (name, opts = {}) => {
  await page.waitForTimeout(450); // let entrance animations settle
  await page.screenshot({ path: join(OUT, `${name}.png`), ...opts });
};
const go = async (path) => {
  await page.goto(BASE + path, { waitUntil: 'networkidle' });
};
const step = async (name, fn) => {
  try {
    await fn();
  } catch (e) {
    check(name, false, String(e?.message ?? e).split('\n')[0]);
    try {
      await page.screenshot({ path: join(OUT, `FAIL-${name.replace(/\W+/g, '_')}.png`) });
    } catch {
      /* ignore */
    }
  }
};
const text = async (sel) => (await page.locator(sel).first().innerText()).trim();

// ── home ────────────────────────────────────────────────────────────────────
await step('home', async () => {
  await go('/');
  await page.waitForSelector('.hero-dots');
  check('home: dot-matrix title is drawn', (await page.locator('.hero-dots circle.d').count()) > 40);
  check('home: ask pill is there', (await page.locator('.ask textarea').count()) === 1);
  check('home: bottom navigation + round plus button', (await page.locator('.nav-item').count()) >= 2 && (await page.locator('.nav-plus').count()) === 1);
  await page.waitForSelector('.graph.go');
  const balls = await page.locator('.g-node').count();
  check('home: subject graph is drawn (hub + subjects)', balls >= 9, `balls=${balls}`);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check('home: no horizontal overflow', overflow <= 0, `overflow=${overflow}px`);
  await shot('01-home');
});

// ── the subject graph: drag, spring back, tap ──────────────────────────────
await step('graph', async () => {
  await go('/');
  await page.waitForSelector('.graph.go');
  await page.waitForTimeout(2600); // the balls fly out of the hub and settle
  const read = () =>
    page.evaluate(() => {
      const g = document.querySelector('.graph');
      const r = g.getBoundingClientRect();
      return { left: r.left, top: r.top, w: r.width, h: r.height, list: [...g.querySelectorAll('.g-node')].map((el) => { const b = el.getBoundingClientRect(); return { name: el.querySelector('.g-name').textContent, x: b.left + b.width / 2 - r.left, y: b.top + b.height / 2 - r.top, r: b.width / 2 }; }) };
    });
  const at = (s, name) => s.list.find((n) => n.name === name);
  const a = await read();
  let gap = Infinity;
  for (let i = 0; i < a.list.length; i++) for (let j = i + 1; j < a.list.length; j++) gap = Math.min(gap, Math.hypot(a.list[i].x - a.list[j].x, a.list[i].y - a.list[j].y) - a.list[i].r - a.list[j].r);
  check('graph: balls do not overlap and stay inside', gap > 2 && a.list.every((n) => n.x - n.r >= -1 && n.x + n.r <= a.w + 1), `gap=${gap.toFixed(1)}`);
  await page.screenshot({ path: join(OUT, '01b-home-graph.png') });
  const t = at(a, 'Физика');
  const hub = at(a, 'Учебники');
  // drag towards the other side of the hub, to a point that is certainly inside the room
  const goal = { x: Math.min(a.w - t.r - 8, Math.max(t.r + 8, hub.x - (t.x - hub.x) * 0.7)), y: Math.min(a.h - t.r - 8, Math.max(t.r + 8, hub.y - (t.y - hub.y) * 0.7)) };
  const px = a.left + t.x;
  const py = a.top + t.y;
  await page.mouse.move(px, py);
  await page.mouse.down();
  for (let k = 1; k <= 12; k++) await page.mouse.move(px + ((goal.x - t.x) * k) / 12, py + ((goal.y - t.y) * k) / 12);
  await page.waitForTimeout(450);
  const d = await read();
  check('graph: a ball follows the pointer', Math.hypot(at(d, 'Физика').x - goal.x, at(d, 'Физика').y - goal.y) < 14, `ball ${at(d, 'Физика').x.toFixed(0)},${at(d, 'Физика').y.toFixed(0)} goal ${goal.x.toFixed(0)},${goal.y.toFixed(0)}`);
  await page.screenshot({ path: join(OUT, '01c-home-graph-drag.png') });
  await page.mouse.up();
  check('graph: dragging does not open the subject', new URL(page.url()).pathname === '/');
  await page.waitForTimeout(2300);
  const e = await read();
  check('graph: the threads pull the ball back to its place', Math.hypot(at(e, 'Физика').x - t.x, at(e, 'Физика').y - t.y) < 8, `off by ${Math.hypot(at(e, 'Физика').x - t.x, at(e, 'Физика').y - t.y).toFixed(1)}px`);
  const m = at(e, 'Матем.');
  await page.touchscreen.tap(e.left + m.x, e.top + m.y);
  await page.waitForURL(/\/catalog\?subject=math/, { timeout: 5000 });
  check('graph: a tap on a subject opens the catalog filtered by it', true);
});

// ── search → solve → result ────────────────────────────────────────────────
await step('solve', async () => {
  await go('/');
  await page.fill('.ask textarea', '2x + 6 = 14');
  await page.press('.ask textarea', 'Enter');
  await page.waitForURL(/\/search\?q=/);
  await page.waitForSelector('text=Решить как задание');
  await shot('02-search');
  await page.click('text=Решить как задание');
  await page.waitForURL(/\/solve/);
  const v = await page.inputValue('textarea');
  check('solve: query handed over to the task field', v.includes('2x + 6 = 14'), v);
  await shot('03-solve');
  await page.click('button:has-text("Решить")');
  await page.waitForURL(/\/result\//, { timeout: 30000 });
  await page.waitForSelector('.answer-text');
  const ans = await text('.answer-text');
  check('result: answer is x = 4', /4/.test(ans), ans);
  const prov = await text('.prov-head');
  check('result: origin of the answer is shown', /решател|ИИ|Встроенный/i.test(prov), prov);
  await shot('04-result');
  await page.screenshot({ path: join(OUT, '04b-result-full.png'), fullPage: true });
});

// ── catalog ────────────────────────────────────────────────────────────────
await step('catalog', async () => {
  await go('/catalog');
  await page.waitForSelector('.group .row');
  const total = await page.locator('.group .row').count();
  check('catalog: textbooks listed', total >= 10, `rows=${total}`);
  await shot('05-catalog');
  await page.locator('.hscroll').first().locator('button', { hasText: /^7$/ }).click();
  await page.waitForTimeout(700);
  const after = await page.locator('.group .row').count();
  check('catalog: grade filter changes the list', after > 0 && after !== total, `${total} → ${after}`);
  await page.click('.tool-btn');
  await page.waitForSelector('.sheet');
  await page.waitForTimeout(600);
  const box = await page.locator('.sheet').boundingBox();
  check('sheet: sits at the bottom edge of the screen', !!box && Math.abs(box.y + box.height - 956) < 2, JSON.stringify(box));
  await shot('06-filters');
  await page.click('.sheet-x');
  await page.waitForTimeout(450);
  await page.fill('.searchbox input', 'Макарычев');
  await page.waitForTimeout(900);
  const found = await page.locator('.group .row').count();
  check('catalog: text search', found >= 1, `rows=${found}`);
  await shot('07-catalog-search');
});

// ── textbook page ──────────────────────────────────────────────────────────
await step('book', async () => {
  await page.locator('.group .row').first().click();
  await page.waitForURL(/\/book\//);
  await page.waitForSelector('.book-hero');
  await shot('08-book');
  await page.fill('.numform input', '123');
  await page.click('.numform button[type=submit]');
  await page.waitForSelector('.empty, .match');
  const none = await page.locator('.empty').count();
  check('book: exercise lookup answers honestly (nothing in the base → says so)', none >= 1 || (await page.locator('.match').count()) >= 1);
  await page.screenshot({ path: join(OUT, '09-book-full.png'), fullPage: true });
});

// ── parts and the grid of numbers ──────────────────────────────────────────
await step('numbers', async () => {
  await go('/book/math-5-vilenkin-prosv');
  await page.waitForSelector('.ng-grid');
  await page.locator('.seg button', { hasText: 'Часть 2' }).click();
  await page.locator('.ng .chip', { hasText: '§ 6' }).click();
  const first = await page.locator('.ng-num').first().textContent();
  check('numbers: the second part has its own paragraphs', first === '6.1', String(first));
  await page.locator('.ng-num', { hasText: /^6\.12$/ }).click();
  await page.waitForSelector('.sheet');
  await page.waitForTimeout(500);
  const hrefs = await page.locator('.sheet a').evaluateAll((as) => as.map((a) => decodeURIComponent(a.href)));
  check('numbers: the site search carries the part and the number', hrefs.length >= 4 && hrefs.every((h) => h.includes('часть 2') && h.includes('номер 6.12')), hrefs[0]);
  await shot('09b-number-sheet');
  await page.locator('.sheet button', { hasText: 'Сфотографировать условие' }).click();
  await page.waitForURL(/\/scan\?/);
  check('numbers: the photo screen knows the book and the number', /textbook=math-5-vilenkin-prosv/.test(page.url()) && /number=6\.12/.test(page.url()), page.url());
  await go('/book/geometry-7-9-atanasyan-prosv');
  await page.waitForSelector('.ng-grid');
  check('numbers: a book in one volume has no part switch', (await page.locator('.seg', { hasText: 'Часть' }).count()) === 0);
  await page.locator('.ng-blocks .chip', { hasText: '1401–1431' }).click();
  check('numbers: the last block ends where the cited index ends', (await page.locator('.ng-num').last().textContent()) === '1431');
  await go('/book/russian-6-ladyzhenskaya-prosv');
  await page.waitForSelector('.ng-grid');
  check('numbers: an unread range is called unverified', /не проверяли/.test(await page.locator('.ng .hint').textContent()));
  await page.locator('.ng-extra button', { hasText: 'Контрольные' }).click();
  await page.waitForSelector('.sheet');
  check('numbers: tests open without a number', (await page.locator('.sheet h2').textContent()).startsWith('Контрольные') && (await page.locator('.sheet button', { hasText: 'Найти в базе' }).count()) === 0);
  await page.click('.sheet-x');
  await page.waitForTimeout(450);
});

// ── photo ──────────────────────────────────────────────────────────────────
await step('scan', async () => {
  await go('/scan');
  await page.waitForSelector('.viewfinder, .shot');
  await shot('10-scan');
  const input = page.locator('input[type=file]:not([capture])');
  await input.setInputFiles(join(root, 'tests', 'fixtures', 'ocr-task.png'));
  await page.waitForSelector('textarea', { timeout: 60000 });
  const t = await page.inputValue('textarea');
  check('scan: recognised text is editable and non-empty', t.trim().length > 5, t.slice(0, 80));
  await shot('11-scan-result');
});

// ── history ────────────────────────────────────────────────────────────────
await step('history', async () => {
  await go('/history');
  await page.waitForSelector('.hist-row');
  check('history: solved task is saved', (await page.locator('.hist-row').count()) >= 1);
  await shot('12-history');
});

// ── settings ───────────────────────────────────────────────────────────────
await step('settings', async () => {
  await go('/settings');
  await page.waitForSelector('.group .row');
  await shot('13-settings');
  await go('/settings/appearance');
  await page.waitForSelector('.preview');
  await shot('14-settings-appearance');
  const before = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim());
  await page.locator('.theme-card button', { hasText: 'Arctic' }).click();
  await page.waitForTimeout(500);
  const after = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim());
  const scheme = await page.evaluate(() => document.documentElement.dataset.scheme);
  check('settings: choosing a theme really repaints the app', before !== after && scheme === 'light', `${before} → ${after} (${scheme})`);
  await shot('15-theme-light');
  await page.locator('.theme-card button', { hasText: 'Pure Black' }).click();
  await page.waitForTimeout(400);
  await go('/settings/interface');
  await page.waitForSelector('.set');
  await shot('16-settings-interface');
});

// ── account ────────────────────────────────────────────────────────────────
await step('account', async () => {
  await go('/account');
  await page.waitForSelector('.form, .group');
  await shot('17-account');
});


// ── "think first" mode really hides the answer ─────────────────────────────
await step('hide-answer', async () => {
  await go('/settings/study');
  await page.waitForSelector('.set');
  await page.locator('button[role=switch][aria-label="Прятать ответ до нажатия"]').click();
  await go('/history');
  await page.locator('.hist-main').first().click();
  await page.waitForURL(/\/result\//);
  await page.waitForSelector('.reveal');
  check('study mode: the answer is hidden until the button is pressed', (await page.locator('.answer-text').count()) === 0);
  await shot('18-answer-hidden');
  await page.click('.reveal');
  await page.waitForSelector('.answer-text');
  check('study mode: the button reveals the answer', /4/.test(await text('.answer-text')));
  await go('/settings/study');
  await page.locator('button[role=switch][aria-label="Прятать ответ до нажатия"]').click();
});

// ── a setting changes the real interface ───────────────────────────────────
await step('nav-setting', async () => {
  await go('/settings/appearance');
  await page.waitForSelector('.set');
  await page.locator('.seg[aria-label="Вид пунктов панели"] button', { hasText: 'Значки' }).click();
  await page.waitForTimeout(300);
  const attr = await page.evaluate(() => document.documentElement.dataset.navContent);
  const labelsVisible = await page.locator('.nav-item span').first().isVisible();
  check('settings: nav look switches to icons', attr === 'icons' && !labelsVisible, `data-nav-content=${attr}, label visible=${labelsVisible}`);
  await shot('19-nav-icons');
  await page.locator('.seg[aria-label="Вид пунктов панели"] button', { hasText: /^Текст$/ }).click();
});

// ── account: register, see the profile, sign out ───────────────────────────
await step('account-flow', async () => {
  await go('/account');
  await page.click('.seg button:has-text("Регистрация")');
  const login = 'e2e' + Date.now().toString(36);
  await page.fill('input[autocomplete="username"]', login);
  await page.fill('input[autocomplete="new-password"]', 'correct horse battery 42');
  await page.click('button:has-text("Создать аккаунт")');
  await page.waitForSelector(`text=${login}`, { timeout: 15000 });
  check('account: registration signs the user in', true);
  await go('/account');
  await page.waitForSelector('button.row:has-text("Выйти")', { timeout: 15000 });
  await shot('20-account-in');
  await page.click('button.row:has-text("Выйти")');
  await page.waitForURL(/\/settings$/, { timeout: 15000 });
  await go('/account');
  await page.waitForSelector('.seg button:has-text("Регистрация")', { timeout: 15000 });
  check('account: after signing out the sign-in form is back', true);
});

// ── installability and offline ─────────────────────────────────────────────
await step('pwa', async () => {
  const man = await (await ctx.request.get(BASE + '/manifest.webmanifest')).json();
  check('pwa: manifest is standalone with icons', man.display === 'standalone' && man.icons?.length >= 2, JSON.stringify(man.display));
  for (const ic of man.icons) {
    const r = await ctx.request.get(BASE + ic.src);
    check(`pwa: icon ${ic.sizes} loads`, r.ok());
  }
  await go('/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload({ waitUntil: 'networkidle' });
  offlineOnPurpose = true;
  await ctx.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.hero-dots', { timeout: 15000 });
  check('pwa: the app opens with no network (service worker)', true);
  await page.waitForSelector('.banner', { timeout: 8000 });
  await shot('21-offline');
  await ctx.setOffline(false);
  offlineOnPurpose = false;
});

console.log(`\n${results.filter((r) => r.ok).length}/${results.length} checks passed`);
const uniq = [...new Set(problems)];
if (uniq.length) {
  console.log(`\n${uniq.length} problem(s) logged by the page:`);
  for (const p of uniq) console.log('  - ' + p);
}
await browser.close();
process.exit(results.some((r) => !r.ok) || uniq.length ? 1 : 0);
