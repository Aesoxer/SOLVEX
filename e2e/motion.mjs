/**
 * The motion layer in the browser: which way screens move, the sliding thumbs, the entrance order, sheets and their gestures,
 * toasts, the theme fade, re-ordering, and that everything goes quiet with "reduce motion".
 * Samples computed styles in the middle of animations, so it checks that things really move, not only that a class is set.
 * Needs a running server:   BASE=http://127.0.0.1:3100 SHOTS=/tmp/shots node e2e/motion.mjs
 */
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const BASE = (process.env.BASE ?? 'http://127.0.0.1:3000').replace(/\/+$/, '');
const S = process.env.SHOTS ?? join(dirname(fileURLToPath(import.meta.url)), 'shots');
mkdirSync(S, { recursive: true });
let failed = 0;
const ok = (n, c, d = '') => {
  if (!c) failed++;
  console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${!c && d ? '  — ' + d : ''}`);
};
const browser = await chromium.launch();
const newCtx = (extra = {}) => browser.newContext({ viewport: { width: 440, height: 956 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'ru-RU', ...extra });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const watch = (page, errors) => {
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror ' + e.message));
};
const rect = (page, sel) => page.evaluate((s) => { const el = document.querySelector(s); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; }, sel);
const lrect = (loc) => loc.evaluate((el) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
/**
 * Records one computed style of an element on every frame, inside the page, starting right now (call it BEFORE the action).
 * Checking "is it mid-animation" with one sample taken after a fixed wait is a race: on a busy machine the sample lands
 * before the first frame or after the last one. With the whole series the check asks "was there a frame in between".
 */
const traceStart = (page, sel, prop, key = 'main') => page.evaluate(([s, p, k]) => {
  const out = { v: [], on: true };
  (window.__traces ??= {})[k] = out;
  // "rect.left" etc. read the box, "--name" a custom property, "cls:name" whether the class is set, anything else is a computed style
  const read = (el) => (p.startsWith('rect.') ? el.getBoundingClientRect()[p.slice(5)] : p.startsWith('--') ? getComputedStyle(el).getPropertyValue(p).trim() : p.startsWith('cls:') ? el.classList.contains(p.slice(4)) : getComputedStyle(el)[p]);
  const tick = () => { if (!out.on) return; const el = document.querySelector(s); out.v.push(el ? read(el) : null); requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
}, [sel, prop, key]);
/** stops the recording and returns the series; wait long enough after the action before calling it, counted from the action, not from traceStart */
const traceEnd = (page, key = 'main') => page.evaluate((k) => { window.__traces[k].on = false; return window.__traces[k].v; }, key);
const shiftX = (v) => (v && v !== 'none' ? Number(v.match(/matrix\(([^)]+)\)/)?.[1].split(',')[4]) : 0);
const cs = (page, sel, prop) => page.evaluate(([s, p]) => { const el = document.querySelector(s); return el ? getComputedStyle(el)[p] : null; }, [sel, prop]);

// ── 1. screens: direction ──────────────────────────────────────────────────────
{
  const ctx = await newCtx(); const page = await ctx.newPage(); const errors = []; watch(page, errors);
  await page.goto(BASE + '/'); await page.waitForSelector('.graph.go'); await page.waitForTimeout(900);
  ok('screens: first screen after launch has no slide', (await page.getAttribute('.route', 'data-dir')) === 'none' && (await cs(page, '.route', 'animationName')) === 'none');

  await traceStart(page, '.route', 'opacity');
  await page.click('.nav-item[aria-label="Каталог"]');
  await page.waitForTimeout(60);
  ok('screens: a bottom-bar tab cross-fades (tab)', (await page.getAttribute('.route', 'data-dir')) === 'tab' && (await cs(page, '.route', 'animationName')) === 'routeTab');
  await page.waitForTimeout(500);
  const ops = (await traceEnd(page)).map(Number);
  ok('screens: the new screen is mid-animation (not yet opaque)', ops.some((v) => v > 0 && v < 1), 'opacity ' + ops.slice(0, 14).map((v) => v.toFixed(2)).join(' '));
  await page.waitForSelector('.group > a.row'); await page.waitForTimeout(900);

  await traceStart(page, '.route', 'transform');
  await page.click('.group > a.row >> nth=0');
  await page.waitForTimeout(60);
  ok('screens: opening a textbook comes from the right (fwd)', (await page.getAttribute('.route', 'data-dir')) === 'fwd' && (await cs(page, '.route', 'animationName')) === 'routeFwd');
  await page.waitForTimeout(700);
  const txs = (await traceEnd(page)).map(shiftX);
  ok('screens: it is shifted to the right while arriving', txs.some((x) => x > 2 && x <= 34) && Math.max(...txs) <= 34, 'translateX ' + txs.filter((_, i) => i % 3 === 0).map((x) => x.toFixed(0)).join(' '));
  await page.waitForTimeout(400);
  ok('screens: after the animation nothing is left on the screen (no transform)', (await cs(page, '.route', 'transform')) === 'none');
  await page.screenshot({ path: join(S, 'motion-book.png') });

  await page.click('.bar-side button[aria-label="Назад"]');
  await page.waitForTimeout(60);
  ok('screens: going back comes from the left (back)', (await page.getAttribute('.route', 'data-dir')) === 'back' && (await cs(page, '.route', 'animationName')) === 'routeBack', (await page.getAttribute('.route', 'data-dir')) + '/' + (await cs(page, '.route', 'animationName')));
  await page.waitForTimeout(700);

  // a filter changes the query only: the screen is not entered again
  await page.waitForTimeout(700);
  await page.evaluate(() => { window.__route = document.querySelector('.route'); });
  const dirBefore = await page.getAttribute('.route', 'data-dir');
  await page.click('.hscroll .chip >> nth=3'); await page.waitForTimeout(120);
  const same = await page.evaluate(() => ({ same: window.__route === document.querySelector('.route'), running: document.querySelector('.route').getAnimations({ subtree: false }).length }));
  ok('screens: a filter does not enter the screen again', same.same && same.running === 0 && (await page.getAttribute('.route', 'data-dir')) === dirBefore, JSON.stringify(same));

  // history: browser back/forward gesture
  await page.goto(BASE + '/history'); await page.waitForTimeout(300);
  await page.goto(BASE + '/catalog'); await page.waitForTimeout(300);
  ok('motion: no console errors', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

/**
 * Watches the picture of the leaving screen frame by frame INSIDE the page, from just before `act` until it is gone.
 * Sampling from outside at fixed delays (40 ms, 150 ms...) misses the moment on a busy machine: the 240 ms fade may already be over.
 * Returns what the first frame showed and the opacity / horizontal shift of every frame.
 */
async function sampleGhost(page, act) {
  await page.evaluate(() => {
    const log = { first: null, frames: [], done: false };
    window.__ghostLog = log;
    const t0 = performance.now();
    const tick = () => {
      const g = document.querySelector('body > .ghost');
      if (g) {
        if (!log.first) {
          const bar = g.querySelector('.bar');
          log.first = { dir: g.dataset.dir, hidden: g.getAttribute('aria-hidden'), inert: g.hasAttribute('inert'), hero: g.querySelector('.hero-dots') !== null, pe: getComputedStyle(g).pointerEvents, top: g.scrollTop, bar: bar ? bar.getBoundingClientRect().top : null };
        }
        const m = getComputedStyle(g).transform;
        log.frames.push({ op: Number(getComputedStyle(g).opacity), x: m && m !== 'none' ? Number(m.match(/matrix\(([^)]+)\)/)?.[1].split(',')[4]) : 0 });
      }
      if (g || (!log.first && performance.now() - t0 < 4000)) requestAnimationFrame(tick); else log.done = true;
    };
    requestAnimationFrame(tick);
  });
  await act();
  await page.waitForFunction(() => window.__ghostLog.done, null, { timeout: 8000 });
  return page.evaluate(() => window.__ghostLog);
}

// ── 1b. the leaving screen stays for a moment as a picture ──────────────────────
{
  const ctx = await newCtx(); const page = await ctx.newPage(); const errors = []; watch(page, errors);
  await page.goto(BASE + '/'); await page.waitForSelector('.graph.go'); await page.waitForTimeout(1200);
  const g1 = await sampleGhost(page, () => page.click('.nav-item[aria-label="Каталог"]'));
  ok('ghost: the screen that was left is still there right after the tap', g1.first !== null && g1.first.hero && g1.first.dir === 'tab', JSON.stringify(g1.first));
  ok('ghost: and it cannot be touched or read out', g1.first !== null && g1.first.hidden === 'true' && g1.first.inert && g1.first.pe === 'none');
  const ops = g1.frames.map((f) => f.op);
  ok('ghost: it fades away (the new screen is not hidden behind a black gap)', ops.length > 0 && ops.every((v, i) => i === 0 || v <= ops[i - 1] + 0.001) && (ops.length < 2 || ops[ops.length - 1] < ops[0]), `opacity ${ops.map((v) => v.toFixed(2)).join(' ')}`);
  ok('ghost: and removes itself', (await page.locator('body > .ghost').count()) === 0);

  await page.waitForSelector('.group > a.row'); await page.waitForTimeout(900);
  await page.evaluate(() => window.scrollTo(0, 420)); await page.waitForTimeout(300);
  const sy = await page.evaluate(() => window.scrollY);
  const g2 = await sampleGhost(page, () => page.locator('.group > a.row').nth(3).click());
  ok('ghost: opening a book keeps the picture at the place where the list was scrolled', g2.first !== null && g2.first.dir === 'fwd' && Math.abs(g2.first.top - sy) <= 2, JSON.stringify({ g2: g2.first, sy }));
  ok('ghost: the pinned header of the picture stays pinned', g2.first !== null && g2.first.bar !== null && Math.abs(g2.first.bar) <= 2, JSON.stringify(g2.first));
  const gx = Math.min(0, ...g2.frames.map((f) => f.x));
  ok('ghost: it slides to the left while the new screen comes from the right', gx < -1, 'translateX ' + gx);
  await page.waitForTimeout(900);
  await page.screenshot({ path: join(S, 'motion-book2.png') });
  const g3 = await sampleGhost(page, () => page.click('.bar-side button[aria-label="Назад"]'));
  ok('ghost: going back sends the picture of the book off to the right', g3.first?.dir === 'back', String(g3.first?.dir ?? null));
  await page.waitForTimeout(300);
  ok('ghost: nothing is left behind', (await page.locator('body > .ghost').count()) === 0);
  ok('motion: no console errors (ghost)', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// ── 1c. a cold start on another start page does not leave a picture of the home screen ────────
{
  const ctx = await newCtx(); const page = await ctx.newPage(); const errors = []; watch(page, errors);
  await page.addInitScript(() => localStorage.setItem('solvex.settings.v1', JSON.stringify({ v: 1, values: { 'interface.startPage': 'history' } })));
  await page.goto(BASE + '/'); await page.waitForTimeout(150);
  const seen = await page.evaluate(() => ({ ghosts: document.querySelectorAll('body > .ghost').length, path: location.pathname }));
  ok('ghost: the start-page redirect does not show a picture of the screen it left in a flash', seen.ghosts === 0 && seen.path === '/history', JSON.stringify(seen));
  ok('motion: no console errors (start page)', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// ── 2. the thumb under the selected item ────────────────────────────────────────
{
  const ctx = await newCtx(); const page = await ctx.newPage(); const errors = []; watch(page, errors);
  await page.goto(BASE + '/'); await page.waitForSelector('.graph.go'); await page.waitForTimeout(700);
  ok('thumb (bar): it works and sits under the current item', (await page.getAttribute('.nav-pill', 'data-thumb')) === '1' && (await page.getAttribute('.nav-pill', 'data-ready')) === '1');
  const at = async () => { const t = await rect(page, '.nav-pill > .thumb'); const a = await rect(page, '.nav-item[aria-current="page"]'); return { t, a }; };
  const s0 = await at();
  ok('thumb (bar): exactly over "Главная"', s0.a && Math.abs(s0.t.x - s0.a.x) < 1.5 && Math.abs(s0.t.w - s0.a.w) < 1.5, JSON.stringify(s0));
  await traceStart(page, '.nav-pill > .thumb', 'rect.left');
  await page.click('.nav-item[aria-label="История"]');
  await page.waitForTimeout(1200);
  const barXs = (await traceEnd(page)).filter((v) => v !== null).map(Number);
  const s2 = await at();
  ok('thumb (bar): slides over to "История" (seen on its way)', barXs.some((x) => x > s0.t.x + 4 && x < s2.t.x - 4), `from ${s0.t.x.toFixed(0)} frames ${barXs.filter((_, i) => i % 5 === 0).map((x) => x.toFixed(0)).join(' ')} to ${s2.t.x.toFixed(0)}`);
  ok('thumb (bar): and ends exactly there', s2.a && Math.abs(s2.t.x - s2.a.x) < 1.5, JSON.stringify(s2));
  await page.screenshot({ path: join(S, 'motion-nav.png'), clip: { x: 0, y: 856, width: 440, height: 100 } });
  // a screen that is not in the bar: the thumb goes away
  await page.goto(BASE + '/settings'); await page.waitForTimeout(500);
  ok('thumb (bar): nothing selected on a screen outside the bar', (await page.getAttribute('.nav-pill', 'data-thumb')) === 'none' && Number(await cs(page, '.nav-pill > .thumb', 'opacity')) < 0.05);
  await page.click('.nav-item[aria-label="Каталог"]'); await page.waitForTimeout(900);
  const s3 = await at();
  ok('thumb (bar): comes back under the new section', s3.a && Math.abs(s3.t.x - s3.a.x) < 1.5 && Number(await cs(page, '.nav-pill > .thumb', 'opacity')) > 0.95, JSON.stringify(s3));

  // segmented control
  await page.goto(BASE + '/settings/appearance'); await page.waitForSelector('.seg'); await page.waitForTimeout(700);
  const seg = page.locator('.set', { hasText: 'Стиль анимаций' }).locator('.seg').first();
  ok('thumb (segmented): works', (await seg.getAttribute('data-thumb')) === '1');
  const sr = async () => ({ t: await lrect(seg.locator('> .thumb')), a: await lrect(seg.locator('button[aria-pressed="true"]')) });
  const g0 = await sr();
  ok('thumb (segmented): under the selected option at the start', Math.abs(g0.t.x - g0.a.x) < 1.5 && Math.abs(g0.t.w - g0.a.w) < 1.5, JSON.stringify(g0));
  // every frame of the slide is recorded (a spring may overshoot, and one sample at 70 ms can land anywhere)
  await seg.locator('> .thumb').evaluate((el) => el.setAttribute('data-trace', '1'));
  await traceStart(page, '[data-trace="1"]', 'rect.left');
  await seg.locator('button', { hasText: 'Быстрые' }).click();
  await page.waitForTimeout(1000);
  const xs = (await traceEnd(page)).map(Number);
  const g2 = await sr();
  ok('thumb (segmented): slides, then lands under "Быстрые"', xs.some((x) => x > g0.t.x + 2 && x < g2.t.x - 2) && Math.abs(g2.t.x - g2.a.x) < 1.5, `from ${g0.t.x.toFixed(0)} frames ${xs.filter((_, i) => i % 6 === 0).map((x) => x.toFixed(0)).join(' ')} to ${g2.t.x.toFixed(0)} want ${g2.a.x.toFixed(0)}`);
  ok('thumb (segmented): the selected button has no background of its own', (await seg.locator('button[aria-pressed="true"]').evaluate((el) => getComputedStyle(el).backgroundColor)) === 'rgba(0, 0, 0, 0)');
  await seg.locator('button', { hasText: 'Плавные' }).click(); await page.waitForTimeout(600);
  ok('motion: no console errors (thumbs)', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// ── 3. entrance order ──────────────────────────────────────────────────────────
{
  const ctx = await newCtx(); const page = await ctx.newPage(); const errors = []; watch(page, errors);
  await page.goto(BASE + '/'); await page.waitForSelector('.graph.go');
  await page.click('.nav-item[aria-label="Каталог"]'); await page.waitForSelector('.group > a.row');
  const d = await page.evaluate(() => {
    const ms = (v) => (v.endsWith('ms') ? parseFloat(v) : parseFloat(v) * 1000);
    const rows = [...document.querySelectorAll('.group > *')].slice(0, 6).map((el) => ms(getComputedStyle(el).animationDelay.split(',')[0]));
    const parts = [...document.querySelectorAll('.page > *')].filter((el) => !el.classList.contains('bar')).map((el) => ms(getComputedStyle(el).animationDelay.split(',')[0]));
    return { rows, parts };
  });
  ok('entrance: rows of a list start one after another', d.rows.every((v, i) => i === 0 || v > d.rows[i - 1]), d.rows.join(','));
  ok('entrance: the parts of the screen start one after another', d.parts.length >= 3 && d.parts.every((v, i) => i === 0 || v >= d.parts[i - 1]) && d.parts[d.parts.length - 1] > d.parts[0], d.parts.join(','));
  await page.waitForTimeout(1400);
  const unsettled = await page.evaluate(() => [...document.querySelectorAll('.group > *, .page > *')].filter((el) => getComputedStyle(el).opacity !== '1' || !['none', 'matrix(1, 0, 0, 1, 0, 0)'].includes(getComputedStyle(el).transform)).map((el) => `${el.tagName}.${el.className}: ${getComputedStyle(el).opacity} ${getComputedStyle(el).transform}`));
  ok('entrance: afterwards everything is fully visible and in place', unsettled.length === 0, unsettled.join(' | '));
  const settled = await page.evaluate(() => document.querySelector('.route').dataset.settled);
  ok('entrance: the screen is marked as settled, so later arrivals do not queue', settled === '1');
  // a row that arrives later starts at once
  const late = await page.evaluate(() => {
    const g = document.querySelector('.group'); const c = g.firstElementChild.cloneNode(true); g.appendChild(c);
    const ms = (v) => (v.endsWith('ms') ? parseFloat(v) : parseFloat(v) * 1000);
    return { delay: ms(getComputedStyle(c).animationDelay.split(',')[0]), name: getComputedStyle(c).animationName };
  });
  ok('entrance: a row that appears later has no queue time (index capped, base 0)', late.name === 'rowIn' && late.delay <= 28 * 12 + 1, JSON.stringify(late));
  ok('motion: no console errors (entrance)', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// ── 4. sheets ───────────────────────────────────────────────────────────────────
{
  const ctx = await newCtx(); const page = await ctx.newPage(); const errors = []; watch(page, errors);
  await page.goto(BASE + '/catalog'); await page.waitForSelector('.group > a.row'); await page.waitForTimeout(800);
  // every frame of the rise is recorded: one sample at a fixed delay can land before the start or after the end on a busy machine
  await traceStart(page, '.sheet', 'rect.top');
  await page.click('.nav-plus');
  await page.waitForSelector('.sheet');
  await page.waitForTimeout(1200);
  const ys = (await traceEnd(page)).filter((v) => v !== null).map(Number);
  const open = await rect(page, '.sheet');
  ok('sheet: rises from below the screen (seen on its way)', ys.length > 3 && ys[0] > open.y + 150 && ys.some((y) => y > open.y + 20 && y < ys[0] - 20), `frames ${ys.filter((_, i) => i % 4 === 0).map((y) => y.toFixed(0)).join(' ')} final ${open.y.toFixed(0)}`);
  ok('sheet: backdrop fades in', Number(await cs(page, '.sheet-back', 'opacity')) > 0.95);
  await page.screenshot({ path: join(S, 'motion-sheet.png') });

  // a short pull: springs back
  const head = await rect(page, '.sheet-head');
  const cx = head.x + head.w / 2 - 40; const cy = head.y + 14;
  await page.mouse.move(cx, cy); await page.mouse.down();
  for (let i = 1; i <= 8; i++) { await page.mouse.move(cx, cy + i * 6); await wait(16); }
  const pulled = await rect(page, '.sheet');
  const dim = Number(await cs(page, '.sheet-back', 'opacity'));
  ok('sheet: follows the finger', Math.abs(pulled.y - (open.y + 48)) < 6, `y ${pulled.y.toFixed(0)} want ${(open.y + 48).toFixed(0)}`);
  ok('sheet: the backdrop gets lighter as it is pulled', dim < 0.97 && dim > 0.5, 'opacity ' + dim);
  await page.mouse.up();
  await page.waitForTimeout(80);
  const springing = await rect(page, '.sheet');
  await page.waitForTimeout(900);
  const back = await rect(page, '.sheet');
  ok('sheet: a short pull springs back', Math.abs(back.y - open.y) < 1.5 && springing.y < pulled.y, `pulled ${pulled.y.toFixed(0)} +80ms ${springing.y.toFixed(0)} end ${back.y.toFixed(0)}`);
  ok('sheet: and is still open', (await page.locator('.sheet').count()) === 1);

  // a long pull: it keeps going down, without jumping back first
  await page.mouse.move(cx, cy); await page.mouse.down();
  for (let i = 1; i <= 14; i++) { await page.mouse.move(cx, cy + i * 14); await wait(16); }
  const before = await rect(page, '.sheet');
  await page.mouse.up();
  await page.waitForTimeout(40);
  const after = await rect(page, '.sheet');
  ok('sheet: let go far down it goes on down (no jump back)', after === null || after.y >= before.y - 2, `before ${before.y.toFixed(0)} after ${after?.y.toFixed(0)}`);
  await page.waitForTimeout(900);
  ok('sheet: and is removed', (await page.locator('.sheet').count()) === 0);
  ok('sheet: the page can scroll again', !(await page.evaluate(() => document.body.classList.contains('lock'))));

  // a flick: short but fast
  await page.click('.nav-plus'); await page.waitForSelector('.sheet'); await page.waitForTimeout(900);
  const h2 = await rect(page, '.sheet-head');
  const fx = h2.x + h2.w / 2 - 40; const fy = h2.y + 14;
  await page.mouse.move(fx, fy); await page.mouse.down();
  await page.mouse.move(fx, fy + 30, { steps: 2 }); await page.mouse.move(fx, fy + 80, { steps: 2 });
  await page.mouse.up(); await page.waitForTimeout(900);
  ok('sheet: a quick flick down also closes it', (await page.locator('.sheet').count()) === 0);
  ok('motion: no console errors (sheets)', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// ── 5. toasts ───────────────────────────────────────────────────────────────────
{
  const ctx = await newCtx({ permissions: ['clipboard-read', 'clipboard-write'] }); const page = await ctx.newPage(); const errors = []; watch(page, errors);
  await page.goto(BASE + '/catalog'); await page.waitForSelector('.group > a.row');
  await page.click('.group > a.row >> nth=0'); await page.waitForSelector('.book-hero');
  await page.waitForTimeout(900);
  const fav = page.locator('.bar-side.end button').first();
  await fav.click();
  await page.waitForSelector('.toast');
  const name = await cs(page, '.toast', 'animationName');
  ok('toast: comes in with a spring', name === 'toastIn', name);
  await page.waitForFunction(() => document.querySelector('.toast.leaving') !== null, undefined, { timeout: 4500, polling: 30 });
  const leaving = await page.evaluate(() => { const t = document.querySelector('.toast'); return t ? { cls: t.className, anim: getComputedStyle(t).animationName } : null; });
  ok('toast: leaves with an animation before it is removed', leaving !== null && leaving.anim === 'toastOut', JSON.stringify(leaving));
  await page.waitForTimeout(500);
  ok('toast: and is then gone', (await page.locator('.toast').count()) === 0);
  ok('motion: no console errors (toast)', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// ── 6. the theme fades ───────────────────────────────────────────────────────────
{
  const ctx = await newCtx(); const page = await ctx.newPage(); const errors = []; watch(page, errors);
  await page.goto(BASE + '/settings/appearance'); await page.waitForSelector('.theme-card'); await page.waitForTimeout(700);
  const bg0 = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim());
  ok('theme: no fade class at rest', !(await page.evaluate(() => document.documentElement.classList.contains('theming'))));
  const lightCard = page.locator('.theme-card:has-text("Arctic") > button').first();
  const n = await lightCard.count();
  if (n === 0) ok('theme: a light theme card exists', false, 'not found');
  else {
    await traceStart(page, 'html', '--bg', 'bg');
    await traceStart(page, 'html', 'cls:theming', 'cls');
    await lightCard.click();
    await page.waitForTimeout(1200);
    const bgs = await traceEnd(page, 'bg');
    const onSeen = (await traceEnd(page, 'cls')).some(Boolean);
    const end = await page.evaluate(() => ({ bg: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(), on: document.documentElement.classList.contains('theming'), scheme: document.documentElement.dataset.scheme }));
    ok('theme: the colours are in between on the way (a fade, not a flash)', onSeen && bgs.some((v) => v !== null && v !== bg0 && v !== end.bg), `${bg0} → ${[...new Set(bgs)].slice(1, 5).join(' , ')} → ${end.bg}`);
    ok('theme: the fade class goes away afterwards', !end.on && end.scheme === 'light', JSON.stringify(end));
    await page.screenshot({ path: join(S, 'motion-theme-light.png') });
  }
  ok('motion: no console errors (theme)', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// ── 7. re-ordering glides ────────────────────────────────────────────────────────
{
  const ctx = await newCtx(); const page = await ctx.newPage(); const errors = []; watch(page, errors);
  await page.goto(BASE + '/settings/interface'); await page.waitForSelector('.order'); await page.waitForTimeout(600);
  const first = page.locator('.order').first();
  const names = await first.locator('li .order-name').allTextContents();
  const down = first.locator('li').first().locator('button[aria-label$="ниже"]');
  await down.click();
  const running = await page.evaluate(() => [...document.querySelector('.order').children].filter((li) => li.getAnimations().length > 0).length);
  ok('reorder: the two rows that swapped glide to their new places', running >= 2, 'animating: ' + running);
  await page.waitForTimeout(700);
  const after = await first.locator('li .order-name').allTextContents();
  ok('reorder: and the order really changed', after[0] === names[1] && after[1] === names[0], names.slice(0, 2).join('/') + ' → ' + after.slice(0, 2).join('/'));
  ok('motion: no console errors (reorder)', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// ── 8. hero dots on tap, the ask arrow ────────────────────────────────────────────
{
  const ctx = await newCtx(); const page = await ctx.newPage(); const errors = []; watch(page, errors);
  await page.goto(BASE + '/'); await page.waitForSelector('.hero-dots'); await page.waitForTimeout(1500);
  const before = await page.evaluate(() => { const c = document.querySelector('.hero-dots .dots-in'); return c ? getComputedStyle(c).animationName : null; });
  await page.click('.hero-wrap');
  await page.waitForTimeout(40);
  const playing = await page.evaluate(() => [...document.querySelectorAll('.hero-dots .dots-in')].filter((c) => c.getAnimations().some((a) => a.playState === 'running')).length);
  ok('dots: a tap on the title plays the wave again', before === 'dotIn' && playing > 20, `running: ${playing}`);
  await page.fill('.ask textarea', 'x');
  await page.waitForTimeout(30);
  ok('ask: the arrow nudges when there is something to send', (await page.getAttribute('.ask', 'data-has')) === '1' && (await cs(page, '.ask-go', 'animationName')) === 'nudge');
  ok('motion: no console errors (home)', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// ── 9. reduce motion: everything stays put ─────────────────────────────────────────
{
  const ctx = await newCtx({ reducedMotion: 'reduce' }); const page = await ctx.newPage(); const errors = []; watch(page, errors);
  await page.goto(BASE + '/'); await page.waitForSelector('.graph.go'); await page.waitForTimeout(500);
  ok('reduce: the document says motion is off', (await page.evaluate(() => document.documentElement.dataset.anim)) === 'none' && (await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--k').trim())) === '0');
  await page.click('.nav-item[aria-label="Каталог"]');
  await page.waitForTimeout(30);
  ok('reduce: a screen appears at once (no cross-fade)', Number(await cs(page, '.route', 'opacity')) === 1 && (await cs(page, '.route', 'transform')) === 'none');
  await page.waitForSelector('.group > a.row');
  const rowsAt = await page.evaluate(() => [...document.querySelectorAll('.group > *')].slice(0, 5).every((el) => getComputedStyle(el).opacity === '1'));
  ok('reduce: list rows are there at once', rowsAt);
  await page.click('.nav-item[aria-label="История"]');
  await page.waitForTimeout(30);
  const t = await rect(page, '.nav-pill > .thumb'); const a = await rect(page, '.nav-item[aria-current="page"]');
  ok('reduce: the bar thumb jumps to the new item', a && Math.abs(t.x - a.x) < 1.5, JSON.stringify({ t, a }));
  await page.click('.nav-plus'); await page.waitForSelector('.sheet'); await page.waitForTimeout(80);
  const top = await rect(page, '.sheet'); await page.waitForTimeout(300); const top2 = await rect(page, '.sheet');
  ok('reduce: a sheet opens without sliding', Math.abs(top.y - top2.y) < 1.5, `${top.y} → ${top2.y}`);
  ok('motion: no console errors (reduce)', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

await browser.close();
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
