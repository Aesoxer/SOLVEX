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
/** the names of the CSS animations now running in the parts that a tap replaced */
const gliding = (page) => page.evaluate(() => [...document.querySelectorAll('.lab-swap')].flatMap((e) => e.getAnimations()).map((a) => a.animationName ?? ''));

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

// ── the periodic table ────────────────────────────────────────────────────────────────────────────────────────
try {
  const ctx = await newCtx();
  const page = await ctx.newPage();
  watch(page);
  const dialog = page.getByRole('dialog');
  const cell = (z) => page.locator(`.pt-cell[data-z="${z}"]`);
  const rect = (loc) => loc.evaluate((el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom }; });
  const cssVar = (z, name) => cell(z).evaluate((el, n) => el.style.getPropertyValue(n), name);
  const closeCard = async () => {
    await page.getByRole('button', { name: 'Закрыть' }).tap();
    await page.waitForSelector('[role="dialog"]', { state: 'detached' });
  };

  await page.goto(`${BASE}/lab`);
  await page.waitForSelector('.group .row');
  const entry = page.locator('.row', { hasText: 'Таблица Менделеева' });
  ok('lab: the list offers the periodic table', (await entry.count()) === 1);
  await entry.tap();
  await page.waitForSelector('.pt-cell[data-z]');
  await page.waitForTimeout(700);

  const zs = await page.locator('.pt-cell[data-z]').evaluateAll((els) => els.map((e) => Number(e.dataset.z)));
  ok('periodic: all 118 elements are drawn, each once', zs.length === 118 && new Set(zs).size === 118 && Math.min(...zs) === 1 && Math.max(...zs) === 118);
  const R = {};
  for (const z of [1, 2, 3, 10, 21, 26, 44, 57, 71, 89, 118]) R[z] = await rect(cell(z));
  ok('periodic: He is at the far right of the first row, level with H', Math.abs(R[2].y - R[1].y) < 1 && R[2].x > R[1].x + 15 * R[1].w);
  ok('periodic: Li stands right under H, Ne under He', Math.abs(R[3].x - R[1].x) < 1 && R[3].y > R[1].y + R[1].h * 0.9 && Math.abs(R[10].x - R[2].x) < 1);
  ok('periodic: Ru stands under Fe (group 8)', Math.abs(R[44].x - R[26].x) < 1 && R[44].y > R[26].y);
  ok('periodic: the lanthanides and actinides are drawn under the table, the first of them under group 3', R[57].y > R[118].y && R[89].y > R[57].y && Math.abs(R[57].x - R[21].x) < 1 && R[71].x > R[57].x);
  const all = await page.locator('.pt-cell[data-z]').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.right, r.width]; }));
  ok('periodic: the whole table fits the screen width and a cell is wide enough to read', Math.min(...all.map((a) => a[0])) >= 0 && Math.max(...all.map((a) => a[1])) <= 440.5 && Math.min(...all.map((a) => a[2])) >= 19, `left ${Math.min(...all.map((a) => a[0]))} right ${Math.max(...all.map((a) => a[1]))} width ${Math.min(...all.map((a) => a[2]))}`);
  ok('periodic: the page does not scroll sideways', (await overflow(page)) <= 0, String(await overflow(page)));
  await shot(page, '50-periodic-fit');

  // the card of an element
  await cell(1).tap();
  await dialog.waitFor();
  await page.waitForTimeout(500);
  const d1 = await dialog.innerText();
  ok('periodic: a tap opens the card of the element (name, reading, configuration)', /1 · Водород/.test(d1) && /Hydrogen/.test(d1) && /читается «аш»/.test(d1) && /1s¹/.test(d1), d1.slice(0, 160));
  ok('periodic: the first element has no previous one', await page.getByRole('button', { name: 'Предыдущего элемента нет' }).isDisabled());
  await page.getByRole('button', { name: /Следующий элемент/ }).tap();
  await page.waitForTimeout(300);
  ok('periodic: the arrow moves to the next element', /2 · Гелий/.test(await dialog.innerText()));
  await page.getByRole('button', { name: /Предыдущий элемент/ }).tap();
  await page.waitForTimeout(300);
  ok('periodic: and back', /1 · Водород/.test(await dialog.innerText()));
  await closeCard();
  await cell(26).tap();
  await dialog.waitFor();
  await page.waitForTimeout(500);
  const dFe = await dialog.innerText();
  ok('periodic: iron: [Ar] 3d⁶ 4s², oxidation states +2 +3 +6, a solid at 20 °C', /26 · Железо/.test(dFe) && dFe.includes('[Ar] 3d⁶ 4s²') && dFe.includes('+2, +3, +6') && /Твёрдое вещество/.test(dFe), dFe.slice(0, 400));
  const nav = await rect(page.locator('.pt-nav'));
  ok('periodic: the arrows of the card are on the screen', nav.bottom <= 956 && nav.y > 400, JSON.stringify(nav));
  await shot(page, '51-periodic-card');
  await closeCard();
  await cell(118).tap();
  await dialog.waitFor();
  await page.waitForTimeout(400);
  const dOg = await dialog.innerText();
  ok('periodic: the last element carries the note that its properties are predicted, and has no next one', /предсказаны расчётами/.test(dOg) && (await page.getByRole('button', { name: 'Следующего элемента нет' }).isDisabled()));
  await closeCard();

  // search
  const box = page.getByLabel('Найти элемент');
  await box.fill('железо');
  await page.waitForTimeout(300);
  ok('periodic: a search by name finds the element and fades the other 117', (await page.locator('.pt-find .chip').count()) === 1 && (await page.locator('.pt-cell[data-z][data-dim="1"]').count()) === 117);
  await shot(page, '52-periodic-search');
  await page.locator('.pt-find .chip').tap();
  await dialog.waitFor();
  await page.waitForTimeout(400);
  ok('periodic: the result opens its card', /26 · Железо/.test(await dialog.innerText()));
  await closeCard();
  const found = async (q) => {
    await box.fill(q);
    await page.waitForTimeout(250);
    return page.locator('.pt-find .chip').allInnerTexts();
  };
  const bySymbol = await found('ne');
  ok('periodic: a symbol is found first', bySymbol[0]?.startsWith('Ne'), bySymbol.join(' | '));
  ok('periodic: a number finds its element', (await found('26')).join('|').startsWith('Fe'));
  ok('periodic: «йод» is found as «иод» as well', (await found('иод')).join('|').startsWith('I') && (await found('йод')).join('|').startsWith('I'));
  ok('periodic: the English name is found', (await found('iron')).join('|').startsWith('Fe'));
  await box.fill('zzz');
  await page.waitForTimeout(250);
  ok('periodic: nothing found: a hint instead of results, nothing is faded', (await page.locator('.pt-empty').count()) === 1 && (await page.locator('.pt-cell[data-dim="1"]').count()) === 0);
  await page.getByRole('button', { name: 'Очистить' }).tap();
  ok('periodic: clearing the field brings the table back', (await page.locator('.pt-find, .pt-empty').count()) === 0 && (await page.locator('.pt-cell[data-dim="1"]').count()) === 0);

  // the categories
  const hal = page.locator('.pt-chip', { hasText: 'Галогены' });
  await hal.tap();
  await page.waitForTimeout(300);
  ok('periodic: the legend chip lights the six halogens and fades the rest', (await page.locator('.pt-cell[data-z]:not([data-dim])').count()) === 6 && (await cell(17).getAttribute('data-dim')) === null && (await cell(26).getAttribute('data-dim')) === '1');
  await shot(page, '53-periodic-halogens');
  await hal.tap();
  await page.waitForTimeout(300);
  ok('periodic: the second tap on the chip lights everything again', (await page.locator('.pt-cell[data-dim="1"]').count()) === 0);

  // colouring by a property
  const sel = page.getByLabel('Раскраска таблицы');
  await sel.selectOption('eneg');
  await page.waitForTimeout(60);
  ok('periodic: a new colouring runs across the table', await cell(1).evaluate((e) => e.getAnimations().some((a) => !a.animationName)));
  await page.waitForTimeout(900);
  const aF = Number(await cssVar(9, '--a'));
  ok('periodic: by electronegativity fluorine is the strongest colour, neon (no value) has none', aF > 0.9 && (await cell(9).getAttribute('data-p')) === 'ramp' && (await cell(10).getAttribute('data-p')) === 'none' && (await page.locator('.pt-ramp').count()) === 1, `a=${aF}`);
  ok('periodic: the scale under the table names the smallest and the largest value', /0,7/.test(await page.locator('.pt-ramp-labels').innerText()) && /3,98/.test(await page.locator('.pt-ramp-labels').innerText()));
  await shot(page, '54-periodic-eneg');

  // the state of matter at a temperature
  await sel.selectOption('state');
  await page.waitForTimeout(400);
  const chipTexts = () => page.locator('.pt-chip').allInnerTexts();
  const count = async (word) => Number(((await chipTexts()).find((t) => t.startsWith(word)) ?? '').split('·')[1]);
  ok('periodic: at 20 °C: 11 gases, 2 liquids (Br, Hg), 84 solids, 21 without data', (await count('Газ')) === 11 && (await count('Жидкость')) === 2 && (await count('Твёрдое')) === 84 && (await count('Нет данных')) === 21, (await chipTexts()).join(' | '));
  ok('periodic: at 20 °C bromine and mercury are drawn as liquids, oxygen as a gas, iron as a solid', (await cssVar(35, '--h')) === '28' && (await cssVar(80, '--h')) === '28' && (await cssVar(8, '--h')) === '200' && (await cell(26).getAttribute('data-p')) === 'solid');
  await shot(page, '55-periodic-state-20');
  await page.locator('.chip', { hasText: '100 °C · кипит вода' }).tap();
  await page.waitForTimeout(350);
  ok('periodic: at 100 °C bromine boils (gas), mercury is still a liquid, more liquids appear', (await cssVar(35, '--h')) === '200' && (await cssVar(80, '--h')) === '28' && (await count('Жидкость')) > 2, (await chipTexts()).join(' | '));
  await page.locator('.chip', { hasText: '3000 °C' }).tap();
  await page.waitForTimeout(350);
  ok('periodic: at 3000 °C iron is a gas, tungsten is still a solid', (await cssVar(26, '--h')) === '200' && (await cell(74).getAttribute('data-p')) === 'solid');
  await shot(page, '56-periodic-state-3000');
  await page.getByLabel('Температура', { exact: true }).press('End');
  await page.waitForTimeout(350);
  ok('periodic: at the end of the slider (6000 °C) every element with a known boiling point is a gas', (await count('Газ')) >= 90 && (await count('Твёрдое')) === 0 && (await page.locator('.slider-val').innerText()).includes('6000'), (await chipTexts()).join(' | '));
  await page.getByLabel('Температура', { exact: true }).press('Home');
  await page.waitForTimeout(350);
  ok('periodic: at the start (−268 °C) nothing is a liquid or gas except helium', (await count('Газ')) === 1 && (await count('Жидкость')) === 0, (await chipTexts()).join(' | '));
  await page.locator('.chip', { hasText: '20 °C · комната' }).tap();

  // the big table
  await sel.selectOption('category');
  await page.getByRole('button', { name: 'Крупно' }).tap();
  await page.waitForTimeout(500);
  const fr = await page.locator('.pt-frame').evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth, big: el.dataset.big }));
  ok('periodic: the big table scrolls sideways inside its frame, the page itself stays still', fr.big === '1' && fr.sw > fr.cw * 2 && (await overflow(page)) <= 0, JSON.stringify(fr));
  const big = await rect(cell(26));
  ok('periodic: a big cell is a comfortable finger target', big.w >= 44 && big.h >= 44, JSON.stringify(big));
  const bigText = await cell(26).innerText();
  ok('periodic: a big cell shows number, symbol and atomic mass', /26/.test(bigText) && /Fe/.test(bigText) && /55,845/.test(bigText), bigText);
  await shot(page, '57-periodic-big');
  await page.locator('.pt-frame').evaluate((el) => { el.scrollLeft = 460; });
  await page.waitForTimeout(200);
  await shot(page, '58-periodic-big-scrolled');
  await cell(79).tap();
  await dialog.waitFor();
  await page.waitForTimeout(400);
  ok('periodic: a tap on a cell of the big table opens its card', /79 · Золото/.test(await dialog.innerText()));
  await closeCard();

  // what is remembered, and a link to one element
  await page.reload();
  await page.waitForSelector('.pt-cell[data-z]');
  ok('periodic: the size and the colouring are remembered on the device', (await page.locator('.pt-frame[data-big="1"]').count()) === 1);
  await page.goto(`${BASE}/lab/periodic?z=79`);
  await dialog.waitFor();
  await page.waitForTimeout(400);
  ok('periodic: a link with ?z=79 opens gold at once', /79 · Золото/.test(await dialog.innerText()));
  await closeCard();
  await page.getByRole('button', { name: 'Вся таблица' }).tap();
  await page.waitForTimeout(400);

  // the light theme
  await page.goto(`${BASE}/settings/appearance`);
  await page.waitForSelector('.theme-card button');
  await page.locator('.theme-card button', { hasText: 'Arctic' }).click();
  await page.waitForTimeout(500);
  await page.goto(`${BASE}/lab/periodic`);
  await page.waitForSelector('.pt-cell[data-z]');
  await page.waitForTimeout(700);
  await shot(page, '59-periodic-light');
  await cell(26).tap();
  await dialog.waitFor();
  await page.waitForTimeout(500);
  await shot(page, '60-periodic-light-card');
  await closeCard();
  await page.getByLabel('Раскраска таблицы').selectOption('density');
  await page.waitForTimeout(400);
  await shot(page, '61-periodic-light-density');
  ok('periodic: the page does not scroll sideways in the light theme either', (await overflow(page)) <= 0);
  await ctx.close();
} catch (e) {
  failed++;
  console.log(`FAIL  the periodic table run stopped: ${String(e?.stack ?? e).split('\n').slice(0, 4).join(' | ')}`);
}

// ── «Фигуры»: a triangle dragged by its corners, plane figures and solids ────
try {
  const ctx = await newCtx();
  const page = await ctx.newPage();
  watch(page);
  await page.goto(BASE + '/lab', { waitUntil: 'networkidle' });
  await page.locator('.row', { hasText: 'Фигуры' }).click();
  const svg = page.locator('.fig-stage svg');
  await svg.waitFor();
  await page.waitForTimeout(900); // the list page is still sliding away
  const result = (label) => page.locator('.calc', { has: page.getByText(label, { exact: true }) }).locator('strong').innerText();
  ok('figures: the 3-4-5 triangle is solved', (await result('Площадь')) === '6 см²' && (await result('Периметр')) === '12 см' && (await page.getByText('Прямоугольный, разносторонний').count()) === 1, await result('Площадь'));
  ok('figures: the plane page fits the screen', (await overflow(page)) <= 0);

  // drag the corner B two units to the right with a finger
  const vertex = (name) => page.getByRole('button', { name: new RegExp(`^Вершина ${name}:`) });
  const box = await svg.boundingBox();
  const from = await vertex('B').boundingBox();
  const at = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
  await touch('touchStart', at.x, at.y);
  for (let i = 1; i <= 8; i++) await touch('touchMove', at.x + ((box.width / 6) * i) / 8, at.y);
  await touch('touchEnd');
  await page.waitForTimeout(200);
  ok('figures: dragging a corner changes the triangle', (await result('Площадь')) === '9 см²', await result('Площадь'));
  await vertex('C').focus();
  await page.keyboard.press('ArrowUp');
  ok('figures: the arrows move a corner too', (await result('Площадь')) === '10,5 см²', await result('Площадь'));
  await page.getByRole('button', { name: 'Вписанная окружность' }).click();
  await page.getByRole('button', { name: 'Высота из A' }).click();
  ok('figures: the inscribed circle and the height are drawn', (await svg.locator('.fig-circle').count()) === 1 && (await svg.locator('.fig-line').count()) >= 1);
  await shot(page, '45-figures-triangle');

  await page.getByRole('button', { name: 'Окружность и круг' }).click();
  ok('figures: a circle with its sector', (await result('Площадь круга')) === '28,27 см²' && (await svg.locator('.fig-sector').count()) === 1, await result('Площадь круга'));
  await shot(page, '46-figures-circle');

  await page.getByRole('button', { name: 'Тела', exact: true }).click();
  ok('figures: the solids glide in', (await gliding(page)).includes('labFromRight'), (await gliding(page)).join(' '));
  await page.waitForTimeout(1200); // the cube arrives turning
  ok('figures: a cube with three hidden edges', (await result('Объём')) === '125 см³' && (await svg.locator('.fig-hidden').count()) === 3, await result('Объём'));
  const picture = () => svg.locator('polyline').evaluateAll((l) => l.map((e) => e.getAttribute('points')).join('|'));
  const still = await picture();
  const c = await svg.boundingBox();
  await touch('touchStart', c.x + c.width / 2, c.y + c.height / 2);
  for (let i = 1; i <= 8; i++) await touch('touchMove', c.x + c.width / 2 + i * 8, c.y + c.height / 2 + i * 3);
  await touch('touchEnd');
  await page.waitForTimeout(200);
  ok('figures: a finger turns the solid', (await picture()) !== still);
  await page.getByRole('button', { name: 'Вид сначала' }).click();
  await page.waitForTimeout(800);
  ok('figures: and the view can be put back', (await picture()) === still);
  await page.getByRole('slider', { name: 'ребро' }).fill('6');
  ok('figures: the slider changes the numbers', (await result('Объём')) === '216 см³', await result('Объём'));
  await shot(page, '47-figures-cube');
  await page.getByRole('button', { name: 'Конус' }).click();
  await shot(page, '48-figures-cone');
  ok('figures: the solids page fits the screen', (await overflow(page)) <= 0);
  await page.reload({ waitUntil: 'networkidle' });
  await page.locator('.fig-stage svg').waitFor();
  ok('figures: the last choice is remembered', (await result('Образующая')) === '5 см', await result('Образующая'));
  await ctx.close();
} catch (e) {
  failed++;
  console.log(`FAIL  the figures run stopped: ${String(e?.stack ?? e).split('\n').slice(0, 4).join(' | ')}`);
}

// ── «Математика»: graphs with sliders and the unit circle ────
try {
  const ctx = await newCtx();
  const page = await ctx.newPage();
  watch(page);
  await page.goto(BASE + '/lab', { waitUntil: 'networkidle' });
  await page.locator('.row', { hasText: 'Математика' }).click();
  const plot = page.locator('svg.plot');
  await plot.waitFor();
  await page.waitForTimeout(900); // the list page is still sliding away
  const fact = (label) => page.locator('.lab-fact', { has: page.getByText(label, { exact: true }) }).locator('strong').innerText();
  const formula = () => page.locator('.plot-formula strong').innerText();
  const read = () => plot.locator('.plot-read').textContent();
  ok('math: the parabola is described', (await formula()) === 'y = x² − 2x − 3' && (await fact('Вершина параболы')) === '(1; −4)' && (await fact('Нули функции')) === 'x = −1 и x = 3', await formula());
  ok('math: the graphs page fits the screen', (await overflow(page)) <= 0);
  await shot(page, '62-math-parabola');

  await page.getByRole('slider', { name: 'Коэффициент c' }).fill('1');
  ok('math: a slider redraws the graph and its properties', (await formula()) === 'y = x² − 2x + 1' && (await fact('Нули функции')) === 'x = 1', await formula());

  const cdp = await ctx.newCDPSession(page);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
  const before = await read();
  await plot.scrollIntoViewIfNeeded(); // the slider below was scrolled to
  const box = await plot.boundingBox();
  await touch('touchStart', box.x + box.width * 0.55, box.y + box.height / 2);
  for (let i = 1; i <= 8; i++) await touch('touchMove', box.x + box.width * (0.55 + 0.025 * i), box.y + box.height / 2);
  await page.waitForTimeout(150);
  await touch('touchEnd');
  ok('math: a finger along the graph reads the values', (await read()) !== before && /x = 5;/.test(await read()), await read());

  await page.getByRole('button', { name: 'Обратная пропорциональность' }).click();
  ok('math: the hyperbola has two branches', (await plot.locator('.plot-curve').count()) === 2 && (await fact('Асимптоты')).includes('x = 0'));
  await shot(page, '63-math-hyperbola');
  await page.getByRole('button', { name: 'Синус' }).click();
  await page.waitForTimeout(150);
  const half = (await plot.locator('.plot-curve').getAttribute('points')).split(' ').length;
  await page.getByRole('button', { name: 'от −5 до 5' }).click();
  await page.waitForTimeout(900);
  const whole = (await plot.locator('.plot-curve').getAttribute('points')).split(' ').length;
  ok('math: the curve is drawn from the left, not dropped in', half < whole, `${half} -> ${whole}`);
  ok('math: the sine wave and its period', (await fact('Период')) === 'T = 2π / k = 2π' && (await plot.locator('.plot-curve').count()) === 1, await fact('Период'));
  await shot(page, '64-math-sine');
  for (const name of ['Линейная', 'Квадратный корень', 'Модуль', 'Показательная', 'Логарифм']) {
    await page.getByRole('button', { name, exact: true }).click();
    ok(`math: ${name} is drawn and described`, (await plot.locator('.plot-curve').count()) >= 1 && (await page.locator('.lab-fact').count()) >= 3);
  }

  await page.getByRole('button', { name: 'Тригонометрия' }).click();
  const circle = page.locator('svg.circle');
  await circle.waitFor();
  ok('math: the other tab glides in', (await gliding(page)).includes('labFromRight'), (await gliding(page)).join(' '));
  await page.waitForTimeout(1000); // the radius sweeps round to the angle
  ok('math: exact values at 30°', (await fact('sin α')) === '1/2 = 0,5' && (await fact('cos α')) === '√3/2 ≈ 0,866' && (await fact('tg α')) === '√3/3 ≈ 0,577', `${await fact('sin α')} | ${await fact('cos α')}`);
  await circle.scrollIntoViewIfNeeded();
  const c = await circle.boundingBox();
  const unit = c.width / 2.9;
  const dot = await circle.locator('.circle-point').boundingBox();
  await touch('touchStart', dot.x + dot.width / 2, dot.y + dot.height / 2);
  for (let i = 1; i <= 8; i++) await touch('touchMove', c.x + c.width / 2 + unit * Math.cos(((30 + 7.5 * i) * Math.PI) / 180), c.y + c.height / 2 - unit * Math.sin(((30 + 7.5 * i) * Math.PI) / 180));
  await touch('touchEnd');
  await page.waitForTimeout(150);
  ok('math: dragging the point round to 90°', (await fact('sin α')) === '1' && (await fact('tg α')) === 'не существует', `${await fact('sin α')} | ${await fact('tg α')}`);
  await circle.focus();
  await page.keyboard.press('ArrowRight');
  ok('math: the arrows step through the special angles', (await fact('cos α')) === '−1/2 = −0,5' && (await page.getByText('120° = 2π/3 рад · II четверть').count()) === 1, await fact('cos α'));
  ok('math: the circle page fits the screen', (await overflow(page)) <= 0);
  await shot(page, '65-math-circle');
  await page.reload({ waitUntil: 'networkidle' });
  await page.locator('svg.circle').waitFor();
  ok('math: the trigonometry tab is remembered', (await page.locator('svg.circle').count()) === 1);
  await ctx.close();
} catch (e) {
  failed++;
  console.log(`FAIL  the maths run stopped: ${String(e?.stack ?? e).split('\n').slice(0, 4).join(' | ')}`);
}

// ── «Физика»: the formula table, a thrown body and a circuit ────
try {
  const ctx = await newCtx();
  const page = await ctx.newPage();
  watch(page);
  await page.goto(BASE + '/lab', { waitUntil: 'networkidle' });
  await page.locator('.row', { hasText: 'Физика' }).click();
  const row = (name) => page.locator('.formula-row', { hasText: name });
  await row('Равномерное движение').waitFor();
  await page.waitForTimeout(900); // the list page is still sliding away
  const answer = () => page.locator('.lab-fold[data-open="1"] .solver-result').innerText();
  const fact = (label) => page.locator('.lab-fact', { has: page.getByText(label, { exact: true }) }).locator('strong').innerText();
  await row('Равномерное движение').tap();
  ok('physics: a formula opens with a worked example', (await answer()).includes('s = 5·4 = 20 м'), await answer());
  await page.getByRole('button', { name: 'найти t' }).tap();
  await page.getByRole('textbox', { name: 's, путь' }).fill('150');
  ok('physics: any quantity can be the unknown', (await answer()).includes('t = 150 / 5 = 30 с'), await answer());
  await page.getByRole('button', { name: 'Электричество' }).tap();
  await row('Закон Ома').tap();
  ok('physics: Ohm with the substitution', (await answer()).includes('I = 12 / 4 = 3 А'), await answer());
  await page.getByRole('textbox', { name: 'R, сопротивление' }).fill('');
  ok('physics: an empty field is asked for, not guessed', (await answer()) === 'Введите все величины', await answer());
  await page.getByRole('textbox', { name: 'R, сопротивление' }).fill('2,4');
  ok('physics: a decimal comma is understood', (await answer()).includes('I = 12 / 2,4 = 5 А'), await answer());
  ok('physics: the formula page fits the screen', (await overflow(page)) <= 0);
  await shot(page, '66-physics-formulas');

  await page.getByRole('button', { name: 'Бросок', exact: true }).tap();
  const scene = page.locator('svg.throw');
  await scene.waitFor();
  ok('physics: the throw glides in', (await gliding(page)).includes('labFromRight'), (await gliding(page)).join(' '));
  ok('physics: 20 m/s at 45° flies 40.8 m', (await fact('Дальность')) === '40,8 м' && (await fact('Наибольшая высота')) === '10,2 м', await fact('Дальность'));
  const ball = () => scene.locator('.throw-ball').evaluate((e) => `${e.getAttribute('cx')};${e.getAttribute('cy')}`);
  const home = await ball();
  await page.getByRole('button', { name: 'Бросить' }).tap();
  await page.waitForTimeout(900);
  const midway = await ball();
  await page.waitForTimeout(2600);
  ok('physics: the ball flies and lands', midway !== home && (await scene.locator('.plot-read').textContent()).includes('t = 2,9 с · h = 0 м'), await scene.locator('.plot-read').textContent());
  await shot(page, '67-physics-throw');
  await page.getByRole('slider', { name: 'угол к горизонту' }).fill('60');
  await page.getByRole('button', { name: 'Бросить' }).tap();
  await page.waitForTimeout(3800);
  ok('physics: the previous throw stays for comparison', (await scene.locator('.throw-ghost').count()) === 1);
  await page.getByRole('button', { name: 'Луна' }).tap();
  ok('physics: on the Moon it flies farther', (await fact('Дальность')) === '213,8 м', await fact('Дальность'));
  ok('physics: the throw page fits the screen', (await overflow(page)) <= 0);

  await page.getByRole('button', { name: 'Цепи', exact: true }).tap();
  const scheme = page.locator('svg.circuit');
  await scheme.waitFor();
  ok('physics: series resistors add up', (await fact('Общее сопротивление')).endsWith('= 11 Ом'), await fact('Общее сопротивление'));
  await page.getByRole('button', { name: 'Смешанное' }).tap();
  ok('physics: a mixed circuit', (await fact('Общее сопротивление')).endsWith('= 4 Ом') && (await fact('Сила тока в цепи')) === 'I = U / R = 3 А', await fact('Общее сопротивление'));
  ok('physics: the current is shown moving', (await scheme.locator('.flow').count()) === 6 && (await scheme.locator('.flow').first().evaluate((e) => getComputedStyle(e).animationName)) === 'flow');
  await shot(page, '68-physics-mixed');
  await page.getByRole('button', { name: 'Параллельное' }).tap();
  ok('physics: parallel branches share the current', (await fact('Сила тока в цепи')) === 'I = U / R = 12 А', await fact('Сила тока в цепи'));
  await shot(page, '69-physics-parallel');
  ok('physics: the circuit page fits the screen', (await overflow(page)) <= 0);
  await page.reload({ waitUntil: 'networkidle' });
  await page.locator('svg.circuit').waitFor();
  ok('physics: the circuit tab is remembered', (await page.locator('svg.circuit').count()) === 1);
  await ctx.close();
} catch (e) {
  failed++;
  console.log(`FAIL  the physics run stopped: ${String(e?.stack ?? e).split('\n').slice(0, 4).join(' | ')}`);
}

// ── «Английский»: irregular verbs, the trainer and the table of tenses ────
try {
  const ctx = await newCtx();
  const page = await ctx.newPage();
  watch(page);
  const { VERBS } = await import('../src/shared/lab/english.ts');
  await page.goto(BASE + '/lab', { waitUntil: 'networkidle' });
  await page.locator('.row', { hasText: 'Английский' }).click();
  const rows = page.locator('.eng-table .group .eng-row');
  await rows.first().waitFor();
  await page.waitForTimeout(900); // the list page is still sliding away
  ok('english: every verb is listed', (await rows.count()) === VERBS.length, String(await rows.count()));
  await page.getByRole('textbox', { name: 'Найти глагол' }).fill('писать');
  ok('english: search by translation', (await rows.first().innerText()).replace(/\s+/g, ' ').startsWith('write wrote written'), await rows.first().innerText());
  await page.getByRole('textbox', { name: 'Найти глагол' }).fill('');
  await page.getByRole('button', { name: '1-я = 3-я' }).tap();
  ok('english: a group of verbs', (await rows.count()) > 3 && (await page.locator('.eng-table', { hasText: 'came' }).count()) === 1 && (await rows.filter({ hasText: 'took' }).count()) === 0, String(await rows.count()));
  await page.getByRole('button', { name: 'Все', exact: true }).tap();
  ok('english: the table fits the screen', (await overflow(page)) <= 0);
  await shot(page, '70-english-verbs');

  await page.getByRole('button', { name: 'Тренажёр' }).tap();
  ok('english: the trainer glides in', (await gliding(page)).includes('labFromRight'), (await gliding(page)).join(' '));
  const base = () => page.locator('.eng-base').getAttribute('data-base');
  const past = page.getByRole('textbox', { name: 'Past Simple (V2)' });
  const participle = page.getByRole('textbox', { name: 'Past Participle (V3)' });
  await past.waitFor();
  const shown = await base();
  const first = VERBS.find((v) => v.base === shown);
  await past.fill(first.past.split('/')[0].toUpperCase());
  await past.press('Enter');
  ok('english: Enter moves to the missing form', await participle.evaluate((e) => e === document.activeElement));
  await participle.fill(first.participle.split('/')[0]);
  await participle.press('Enter');
  ok('english: a right answer counts', (await page.locator('.eng-score').innerText()).includes('Подряд верно: 1') && (await page.locator('.eng-field em[data-right="true"]').count()) === 2, await page.locator('.eng-score').innerText());
  await shot(page, '71-english-trainer');
  await page.getByRole('button', { name: 'Дальше' }).tap();
  ok('english: the next verb is another one', (await base()) !== first.base && (await past.inputValue()) === '');
  await past.fill('qwerty');
  await participle.fill('qwerty');
  await page.getByRole('button', { name: 'Проверить' }).tap();
  ok('english: a mistake shows the right forms and ends the run', (await page.locator('.eng-field em[data-right="false"]').count()) === 2 && (await page.locator('.eng-score').innerText()).includes('Подряд верно: 0 · рекорд: 1'), await page.locator('.eng-score').innerText());

  await page.getByRole('button', { name: 'Времена' }).tap();
  await page.getByRole('button', { name: 'Present Perfect', exact: true }).tap();
  ok('english: a tense opens with its forms and an example', (await page.locator('.eng-detail h2').innerText()) === 'Present Perfect' && (await page.locator('.eng-form').first().innerText()).includes('have / has + V3') && (await page.locator('.eng-example').innerText()).includes('has written'));
  ok('english: the tense table fits the screen', (await overflow(page)) <= 0 && (await page.locator('.eng-cell').count()) === 12);
  await shot(page, '72-english-tenses');
  await ctx.close();
} catch (e) {
  failed++;
  console.log(`FAIL  the English run stopped: ${String(e?.stack ?? e).split('\n').slice(0, 4).join(' | ')}`);
}

// ── «Анатомия»: the drawn body, its organs and bones, and the «show me» game ────
try {
  const ctx = await newCtx();
  const page = await ctx.newPage();
  watch(page);
  const { ORGANS, BONES } = await import('../src/shared/lab/anatomy.ts');
  await page.goto(BASE + '/lab', { waitUntil: 'networkidle' });
  await page.locator('.row', { hasText: 'Анатомия' }).click();
  const body = page.locator('svg.anat');
  await body.waitFor();
  await page.waitForTimeout(900); // the list page is still sliding away
  // a point of the drawing (viewBox units) for every part, where a finger would aim
  const points = {
    brain: [100, 22], thyroid: [95, 61], trachea: [100, 80], lungs: [80, 110], heart: [110, 120], diaphragm: [75, 136], oesophagus: [106.2, 80], liver: [80, 150], gallbladder: [89, 163],
    stomach: [124, 155], spleen: [131.5, 143], large: [81, 196], small: [98, 188.7], appendix: [85.8, 212], bladder: [100, 214], kidneys: [75, 176], pancreas: [110, 172],
    skull: [100, 18], jaw: [100, 56], spine: [100, 172], sternum: [100, 100], clavicle: [80, 77], scapula: [74, 92], ribs: [72.7, 126], humerus: [58, 115], radius: [44, 177], ulna: [51, 178], hand: [41, 210], pelvis: [75, 196], femur: [80, 250], patella: [86, 304], tibia: [88.5, 350], fibula: [80.5, 350], foot: [85, 391],
  };
  const spot = (id) => body.evaluate((svg, [x, y]) => {
    const p = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM());
    return { x: p.x, y: p.y, part: document.elementFromPoint(p.x, p.y)?.closest('[data-part]')?.getAttribute('data-part') ?? null };
  }, points[id]);
  const centre = () => body.evaluate((e) => e.scrollIntoView({ block: 'center' }));
  const missed = async (list) => {
    await centre();
    await page.waitForTimeout(500);
    const bad = [];
    for (const part of list) {
      const s = await spot(part.id);
      if (s.part !== part.id) bad.push(`${part.id} → ${s.part}`);
    }
    return bad;
  };
  const tapPart = async (id) => {
    await centre();
    await page.waitForTimeout(500);
    const s = await spot(id);
    await page.touchscreen.tap(s.x, s.y);
    await page.waitForTimeout(120);
  };
  const title = () => page.locator('.anat-card h2').innerText();
  let bad = await missed(ORGANS);
  ok('anatomy: every organ can be tapped', bad.length === 0, bad.join(', '));
  await tapPart('liver');
  ok('anatomy: a tap opens the organ', (await title()) === 'Печень' && (await body.locator('[data-part="liver"].anat-on').count()) === 1, await title());
  await page.getByRole('button', { name: 'Почки', exact: true }).tap();
  ok('anatomy: the list opens it too', (await title()) === 'Почки' && (await body.locator('[data-part="kidneys"].anat-on').count()) === 1);
  ok('anatomy: the page fits the screen', (await overflow(page)) <= 0);
  await centre();
  await page.waitForTimeout(400);
  await shot(page, '73-anatomy-organs');

  await page.getByRole('button', { name: 'Проверить себя' }).tap();
  const task = () => page.locator('.anat-task').innerText();
  const asked = async () => {
    const name = await page.locator('.anat-task strong').innerText();
    return ORGANS.find((p) => p.name === name);
  };
  let q = await asked();
  ok('anatomy: the game asks for an organ and hides the answers', !!q && (await page.locator('.fig-chips').count()) === 0, await task());
  await tapPart(q.id);
  ok('anatomy: a right tap scores', (await task()).includes('Верно!') && (await task()).includes('Верно 1 из 1') && (await body.locator(`[data-part="${q.id}"].anat-right`).count()) === 1, await task());
  await page.getByRole('button', { name: 'Дальше' }).tap();
  q = await asked();
  const other = ORGANS.find((p) => p.id !== q.id && p.id === (q.id === 'liver' ? 'heart' : 'liver'));
  await tapPart(other.id);
  ok('anatomy: a wrong tap shows where it really is', (await task()).includes(`Нет, это ${other.name.toLowerCase()}`) && (await body.locator(`[data-part="${q.id}"].anat-right`).count()) === 1 && (await body.locator(`[data-part="${other.id}"].anat-wrong`).count()) === 1 && (await task()).includes('Верно 1 из 2'), await task());
  await shot(page, '75-anatomy-game');
  await page.getByRole('button', { name: 'Закончить' }).tap();

  await page.getByRole('button', { name: 'Скелет' }).tap();
  ok('anatomy: the skeleton glides in', (await gliding(page)).includes('labFromRight'), (await gliding(page)).join(' '));
  bad = await missed(BONES);
  ok('anatomy: every bone can be tapped', bad.length === 0, bad.join(', '));
  await tapPart('femur');
  ok('anatomy: a tap opens the bone', (await title()) === 'Бедренная кость', await title());
  await centre();
  await page.waitForTimeout(400);
  await shot(page, '74-anatomy-skeleton');
  await page.reload({ waitUntil: 'networkidle' });
  await body.waitFor();
  ok('anatomy: the skeleton is remembered', (await body.getAttribute('aria-label')) === 'Схема скелета');
  await ctx.close();
} catch (e) {
  failed++;
  console.log(`FAIL  the anatomy run stopped: ${String(e?.stack ?? e).split('\n').slice(0, 4).join(' | ')}`);
}

// ── with «reduce motion» asked by the phone, the tools change at once ────
try {
  const ctx = await newCtx({ reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  watch(page);
  await page.goto(BASE + '/lab/math', { waitUntil: 'networkidle' });
  await page.locator('svg.plot').waitFor();
  await page.getByRole('button', { name: 'Синус' }).tap();
  const points = (await page.locator('.plot-curve').getAttribute('points')).split(' ').length;
  await page.getByRole('button', { name: 'Тригонометрия' }).tap();
  await page.locator('svg.circle').waitFor();
  const moving = await page.evaluate(() => document.getAnimations().filter((a) => a.effect?.getComputedTiming().duration > 0 && a.playState === 'running').length);
  ok('reduced motion: the curve is whole at once and nothing is animated', points > 400 && moving === 0, `points ${points}, animations ${moving}`);
  await ctx.close();
} catch (e) {
  failed++;
  console.log(`FAIL  the reduced motion run stopped: ${String(e?.stack ?? e).split('\n').slice(0, 4).join(' | ')}`);
}

const uniq = [...new Set(problems)];
if (uniq.length) {
  console.log(`\n${uniq.length} problem(s) logged by the page:`);
  for (const p of uniq) console.log('  - ' + p);
}
await browser.close();
process.exit(failed || uniq.length ? 1 : 0);
