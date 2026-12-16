/**
 * The «Интерактив» section in a real browser at iPhone 16 Pro Max size: the list, the game, and (as they are added) the tables.
 * Needs a running server:   BASE=http://127.0.0.1:3100 SHOTS=/tmp/shots node e2e/lab.mjs
 */
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const BASE = (process.env.BASE ?? 'http://127.0.0.1:3000').replace(/\/+$/, '');
const OUT = process.env.SHOTS ?? join(dirname(fileURLToPath(import.meta.url)), 'shots');
mkdirSync(OUT, { recursive: true });

let failed = 0;
const problems = [];
const ok = (name, cond, detail = '') => {
  if (!cond) failed++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail ? `  — ${detail}` : ''}`);
};

const browser = await chromium.launch();
const newCtx = (extra = {}) =>
  browser.newContext({
    viewport: { width: 440, height: 956 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: 'ru-RU',
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1',
    ...extra,
  });
const watch = (page) => {
  page.on('console', (m) => {
    if (/Failed to load resource/.test(m.text()) && /\/api\/covers\//.test(m.location().url ?? '')) return;
    if (m.type() === 'error' || m.type() === 'warning') problems.push(`console.${m.type()}: ${m.text()} @ ${page.url()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message} @ ${page.url()}`));
};
const shot = async (page, name) => {
  await page.waitForTimeout(450);
  await page.screenshot({ path: join(OUT, `${name}.png`) });
};
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const num = async (page, id) => Number(await page.getByTestId(id).innerText());

/** a finger swipe across the board: touch events, as on a phone */
async function swipe(page, dir, len = 90) {
  const box = await page.locator('.snake-stage').boundingBox();
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const v = { up: [0, -len], down: [0, len], left: [-len, 0], right: [len, 0] }[dir];
  const cdp = await page.context().newCDPSession(page);
  const pt = (x, y) => [{ x, y, id: 1 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pt(cx, cy) });
  for (let i = 1; i <= 6; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pt(cx + (v[0] * i) / 6, cy + (v[1] * i) / 6) });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

try {
  const ctx = await newCtx();
  const page = await ctx.newPage();
  watch(page);

  // ── the list ───────────────────────────────────────────────────────────────
  await page.goto(BASE + '/lab', { waitUntil: 'networkidle' });
  await page.waitForSelector('.row');
  ok('lab: title and the games group', (await page.locator('h1').first().innerText()).includes('Интерактив') && (await page.locator('.row', { hasText: 'Змейка' }).count()) === 1);
  ok('lab: no horizontal overflow', (await overflow(page)) <= 0);
  await shot(page, '40-lab-list');

  // Home leads here
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  const block = page.locator('.block', { has: page.locator('.label-lg', { hasText: 'Интерактив' }) });
  await block.waitFor({ timeout: 8000 });
  ok('home: the «Интерактив» block lists the tools', (await block.locator('.row').count()) >= 2 && (await block.locator('.row', { hasText: 'Змейка' }).count()) === 1);
  await block.locator('.row', { hasText: 'Все таблицы и игры' }).tap();
  await page.waitForFunction(() => location.pathname === '/lab');
  ok('home: "all tables and games" opens the list', true);

  // an unknown tool is a message, not a blank page
  await page.goto(BASE + '/lab/nothing-here', { waitUntil: 'networkidle' });
  ok('lab: an unknown address says so', (await page.locator('.empty').innerText()).includes('не найден'));

  // ── snake ──────────────────────────────────────────────────────────────────
  await page.goto(BASE + '/lab/snake', { waitUntil: 'networkidle' });
  await page.waitForSelector('canvas.snake-canvas');
  ok('snake: the board is drawn, the start hint is shown', (await page.locator('.snake-card').innerText()).includes('Свайпни') && (await num(page, 'snake-score')) === 0);
  ok('snake: no horizontal overflow', (await overflow(page)) <= 0);
  const cv = await page.locator('canvas.snake-canvas').evaluate((c) => ({ w: c.clientWidth, h: c.clientHeight, buf: c.width }));
  ok('snake: the board is square and fills the width', cv.w === cv.h && cv.w > 360, `${cv.w}x${cv.h}`);
  ok('snake: the drawing is sharp (buffer = layout size x pixel density)', cv.buf === cv.w * 2, `${cv.buf} vs ${cv.w}`);
  const ink = await page.evaluate(() => {
    const c = document.querySelector('canvas.snake-canvas');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let bright = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] > 200) bright++;
    return bright;
  });
  ok('snake: the worm, the ball and the grid are really painted', ink > 600, `bright pixels: ${ink}`);
  await shot(page, '41-snake-ready');

  // a swipe starts the game; with walls, a worm that is left alone hits a wall in about a second
  await swipe(page, 'up');
  await page.waitForFunction(() => !document.querySelector('.snake-card') || document.querySelector('.snake-card strong')?.textContent === 'Игра окончена', null, { timeout: 3000 });
  ok('snake: a swipe starts the game (the hint goes away)', (await page.locator('.snake-card strong').count()) === 0 || (await page.locator('.snake-card strong').innerText()) === 'Игра окончена');
  await page.waitForSelector('.snake-card', { timeout: 6000 });
  const lead = await page.locator('.snake-card strong').innerText();
  ok('snake: hitting the wall ends the game with a restart button', lead === 'Игра окончена' && (await page.getByRole('button', { name: 'Ещё раз' }).count()) === 1, lead);
  ok('snake: the final score is shown', /Счёт \d+/.test(await page.locator('.snake-card > span').innerText()));
  await shot(page, '43-snake-over');
  await page.getByRole('button', { name: 'Ещё раз' }).tap();
  await page.waitForFunction(() => !document.querySelector('.snake-card'));
  ok('snake: "Ещё раз" starts a new game with a zero score', (await num(page, 'snake-score')) === 0);

  // keyboard (desktop): a turn, then the space bar pauses
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press(' ');
  ok('snake: the space bar pauses', (await page.locator('.snake-card strong').innerText()) === 'Пауза');

  // "through the walls": the worm that would have died at the wall goes on after crossing the edge
  await page.locator('.snake-options .seg').getByRole('button', { name: 'Сквозь стены' }).tap();
  await page.waitForSelector('.snake-card');
  ok('snake: switching the rules gives a fresh game', (await num(page, 'snake-score')) === 0 && (await page.locator('.snake-card strong').innerText()).includes('Свайпни'));
  await page.keyboard.press('ArrowUp');
  await page.waitForTimeout(3600);
  ok('snake: through the walls the worm is still alive after crossing the edge', (await page.locator('.snake-card').count()) === 0);
  await shot(page, '44-snake-wrap');

  // on-screen buttons
  await page.locator('.snake-switch').getByRole('switch').tap();
  await page.waitForSelector('.snake-pad');
  ok('snake: the control buttons can be shown', (await page.locator('.snake-pad button').count()) === 4);
  const small = await page.locator('.snake-pad button').evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().height < 44 || e.getBoundingClientRect().width < 44).length);
  ok('snake: control buttons are at least 44 px', small === 0);
  await page.getByRole('button', { name: 'Вниз' }).tap();
  ok('snake: no horizontal overflow with the buttons', (await overflow(page)) <= 0);
  await shot(page, '45-snake-pad');
  await ctx.close();

  // ── the pause really freezes the worm. With motion reduced the ball does not pulse, so the picture changes only if the worm moves ──
  const rctx = await newCtx({ reducedMotion: 'reduce' });
  const rp = await rctx.newPage();
  watch(rp);
  await rp.goto(BASE + '/lab/snake', { waitUntil: 'networkidle' });
  await rp.waitForSelector('canvas.snake-canvas');
  await rp.locator('.snake-options .seg').getByRole('button', { name: 'Сквозь стены' }).tap();
  const frame = () => rp.evaluate(() => document.querySelector('canvas.snake-canvas').toDataURL());
  const isStill = async () => {
    // two animation frames first: a state change (a new game, a pause) is painted on the next frame, not at once
    await rp.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(0)))));
    const a = await frame();
    await rp.waitForTimeout(450);
    return a === (await frame());
  };
  ok('snake (reduced motion): before the start the picture is still', await isStill());
  await rp.keyboard.press('ArrowUp');
  ok('snake (reduced motion): while it plays the picture changes', !(await isStill()));
  await rp.getByRole('button', { name: 'Пауза' }).tap();
  await rp.waitForSelector('.snake-card');
  ok('snake (reduced motion): the pause button pauses and freezes the worm', (await rp.locator('.snake-card strong').innerText()) === 'Пауза' && (await isStill()));
  await rp.locator('.snake-stage').tap();
  await rp.waitForFunction(() => !document.querySelector('.snake-card'));
  ok('snake (reduced motion): a tap on the field resumes, the worm moves again', !(await isStill()));
  await rctx.close();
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
