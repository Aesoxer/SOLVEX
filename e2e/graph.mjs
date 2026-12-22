/**
 * The home graph in detail: layout, floating, dragging with mouse and finger (CDP touch events), the spring back,
 * taps, keyboard, and the two calm modes ("Спокойный" setting and reduced motion).
 * Needs a running server:   BASE=http://127.0.0.1:3100 SHOTS=/tmp/shots node e2e/graph.mjs
 */
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const BASE = (process.env.BASE ?? 'http://127.0.0.1:3000').replace(/\/+$/, '');
const S = process.env.SHOTS ?? join(dirname(fileURLToPath(import.meta.url)), 'shots');
mkdirSync(S, { recursive: true });
let failed = 0;
const browser = await chromium.launch();
const newCtx = () => browser.newContext({ viewport: { width: 440, height: 956 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'ru-RU' });
const ok = (n, c, d = '') => {
  if (!c) failed++;
  console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${!c && d ? '  — ' + d : ''}`);
};
const nodes = (page) => page.evaluate(() => {
  const g = document.querySelector('.graph'); const r = g.getBoundingClientRect();
  return { w: r.width, h: r.height, top: r.top, left: r.left, list: [...g.querySelectorAll('.g-node')].map((el) => { const b = el.getBoundingClientRect(); return { name: el.querySelector('.g-name').textContent, x: b.left + b.width / 2 - r.left, y: b.top + b.height / 2 - r.top, r: b.width / 2, cls: el.className }; }) };
});
const find = (s, name) => s.list.find((n) => n.name === name);
/** wait until a released ball is back at its place (or the time is up): a slow or busy machine needs more than a fixed pause */
const waitBack = async (page, name, target, limit = 7000) => {
  const t0 = Date.now();
  await page.waitForTimeout(700);
  while (Date.now() - t0 < limit) { const s = await nodes(page); const n = find(s, name); if (Math.hypot(n.x - target.x, n.y - target.y) < 3) return; await page.waitForTimeout(150); }
};
/** the layout is random on every launch: at scroll 0 the lower balls can sit under the floating bar, so bring the graph to the middle first */
const centre = async (page) => { await page.evaluate(() => document.querySelector('.graph').scrollIntoView({ block: 'center' })); await page.waitForTimeout(250); };

// ── live mode, mouse ────────────────────────────────────────────────────────
{
  const ctx = await newCtx(); const page = await ctx.newPage();
  const errors = []; page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errors.push(m.text()); }); page.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  await page.goto(BASE + '/'); await page.waitForSelector('.graph.go'); await centre(page); await page.waitForTimeout(2800);
  const a = await nodes(page);
  ok('graph: hub + 13 subjects', a.list.length === 14, 'n=' + a.list.length);
  ok('graph: threads drawn (13 hub + kin)', (await page.locator('.g-line').count()) >= 13 && (await page.locator('.g-line.kin').count()) >= 4);
  const hub = find(a, 'Учебники');
  ok('graph: hub in the middle', Math.hypot(hub.x - a.w / 2, hub.y - a.h / 2) < 8, `hub at ${hub.x.toFixed(0)},${hub.y.toFixed(0)} of ${a.w}x${a.h}`);
  let minGap = 1e9; for (let i = 0; i < a.list.length; i++) for (let j = i + 1; j < a.list.length; j++) minGap = Math.min(minGap, Math.hypot(a.list[i].x - a.list[j].x, a.list[i].y - a.list[j].y) - a.list[i].r - a.list[j].r);
  ok('graph: balls do not overlap', minGap > 2, 'min gap ' + minGap.toFixed(1));
  ok('graph: all inside the room', a.list.every((n) => n.x - n.r >= -1 && n.x + n.r <= a.w + 1 && n.y - n.r >= -1 && n.y + n.r <= a.h + 1));
  const ds = a.list.slice(1).map((n) => Math.hypot(n.x - hub.x, n.y - hub.y)); const mean = ds.reduce((x, y) => x + y, 0) / ds.length; const sd = Math.sqrt(ds.reduce((x, y) => x + (y - mean) ** 2, 0) / ds.length);
  ok('graph: scattered, not a ring', sd > 20, 'sd ' + sd.toFixed(0));
  // it floats a little
  const b = await nodes(page); await page.waitForTimeout(1400); const c = await nodes(page);
  const moved = Math.max(...b.list.map((n, i) => Math.hypot(n.x - c.list[i].x, n.y - c.list[i].y)));
  ok('graph (live): balls float slightly', moved > 0.05 && moved < 6, 'moved ' + moved.toFixed(2));

  // mouse drag
  const t = find(c, 'Физика'); const px = c.left + t.x, py = c.top + t.y;
  const hubC = find(c, 'Учебники');
  // towards the other side of the hub: a point that is certainly inside the room
  const goal = { x: Math.min(c.w - t.r - 8, Math.max(t.r + 8, hubC.x - (t.x - hubC.x) * 0.7)), y: Math.min(c.h - t.r - 8, Math.max(t.r + 8, hubC.y - (t.y - hubC.y) * 0.7)) };
  await page.mouse.move(px, py); await page.mouse.down();
  for (let k = 1; k <= 12; k++) await page.mouse.move(px + ((goal.x - t.x) * k) / 12, py + ((goal.y - t.y) * k) / 12);
  await page.waitForTimeout(500);
  const d = await nodes(page); const held = find(d, 'Физика');
  ok('graph: the ball follows the pointer', Math.hypot(held.x - goal.x, held.y - goal.y) < 14, `ball at ${held.x.toFixed(0)},${held.y.toFixed(0)} wanted ${goal.x.toFixed(0)},${goal.y.toFixed(0)}`);
  ok('graph: held ball is marked and threads light up', held.cls.includes('held') && (await page.locator('.graph.act').count()) === 1 && (await page.locator('.g-line.on').count()) >= 1);
  const others = d.list.filter((n) => n.name !== 'Физика').map((n) => { const o = find(c, n.name); return Math.hypot(n.x - o.x, n.y - o.y); });
  ok('graph: threads pull the neighbours along', others.filter((x) => x > 2).length >= 2, 'moved: ' + others.map((x) => x.toFixed(0)).join(','));
  await page.screenshot({ path: join(S, 'graph-drag.png'), clip: { x: 0, y: 300, width: 440, height: 656 } });
  await page.mouse.up();
  ok('graph: a drag does not open the subject', new URL(page.url()).pathname === '/', page.url());
  await waitBack(page, 'Физика', t);
  const e = await nodes(page); const back = find(e, 'Физика');
  ok('graph: released ball is pulled back to its place', Math.hypot(back.x - t.x, back.y - t.y) < 8, `off by ${Math.hypot(back.x - t.x, back.y - t.y).toFixed(1)}px`);
  ok('graph: hint is gone after the first drag', (await page.locator('text=потяните шарик').count()) === 0);

  // touch drag via CDP
  const cdp = await ctx.newCDPSession(page);
  const tt = find(e, 'Химия'); const tx = e.left + tt.x, ty = e.top + tt.y;
  const hubE = find(e, 'Учебники');
  const goal2 = { x: Math.min(e.w - tt.r - 8, Math.max(tt.r + 8, hubE.x - (tt.x - hubE.x) * 0.6)), y: Math.min(e.h - tt.r - 8, Math.max(tt.r + 8, hubE.y - (tt.y - hubE.y) * 0.6)) };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: tx, y: ty }] });
  for (let k = 1; k <= 10; k++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: tx + ((goal2.x - tt.x) * k) / 10, y: ty + ((goal2.y - tt.y) * k) / 10 }] });
  await page.waitForTimeout(400);
  const f = await nodes(page); const h2 = find(f, 'Химия');
  ok('graph (touch): the ball follows the finger and the page did not scroll', Math.hypot(h2.x - goal2.x, h2.y - goal2.y) < 14 && Math.abs(f.top - e.top) < 1, `ball ${h2.x.toFixed(0)},${h2.y.toFixed(0)} goal ${goal2.x.toFixed(0)},${goal2.y.toFixed(0)} scroll Δ ${(f.top - e.top).toFixed(1)}`);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await waitBack(page, 'Химия', tt);
  const g = await nodes(page); const back2 = find(g, 'Химия');
  ok('graph (touch): pulled back, nothing opened', Math.hypot(back2.x - tt.x, back2.y - tt.y) < 8 && new URL(page.url()).pathname === '/', `off ${Math.hypot(back2.x - tt.x, back2.y - tt.y).toFixed(1)} url ${page.url()}`);

  // taps open things
  const m = find(g, 'Матем.'); await page.touchscreen.tap(g.left + m.x, g.top + m.y); await page.waitForURL(/subject=math/, { timeout: 4000 }).then(() => ok('graph: tap on a subject opens the catalog filtered by it', true)).catch(() => ok('graph: tap on a subject opens the catalog', false, page.url()));
  await page.goBack(); await page.waitForSelector('.graph.go'); await centre(page); await page.waitForTimeout(900);
  const h = await nodes(page); const hb = find(h, 'Учебники'); await page.touchscreen.tap(h.left + hb.x, h.top + hb.y);
  await page.waitForURL(/\/catalog$/, { timeout: 4000 }).then(() => ok('graph: tap on the hub opens the whole catalog', true)).catch(() => ok('graph: tap on the hub', false, page.url()));
  await page.goBack(); await page.waitForSelector('.graph.go');
  // keyboard
  await page.focus('.g-node:nth-of-type(3)'); await page.keyboard.press('Enter');
  await page.waitForURL(/catalog\?subject=/, { timeout: 4000 }).then(() => ok('graph: keyboard Enter opens a subject', true)).catch(() => ok('graph: keyboard', false, page.url()));
  ok('graph: no console errors', errors.filter((x) => !/Failed to load resource/.test(x)).length === 0, errors.join(' | '));
  await ctx.close();
}

// ── "still" mode ────────────────────────────────────────────────────────────
{
  const ctx = await newCtx(); const page = await ctx.newPage();
  await page.addInitScript(() => localStorage.setItem('solvex.settings.v1', JSON.stringify({ v: 1, updatedAt: 1, values: { 'home.graph': 'still' }, themes: [], profiles: [], activeProfile: null })));
  await page.goto(BASE + '/'); await page.waitForSelector('.graph.go'); await centre(page); await page.waitForTimeout(1500);
  const a = await nodes(page); await page.waitForTimeout(1500); const b = await nodes(page);
  const moved = Math.max(...a.list.map((n, i) => Math.hypot(n.x - b.list[i].x, n.y - b.list[i].y)));
  ok('graph (still): balls stand still', moved < 0.05, 'moved ' + moved.toFixed(3));
  const t = find(b, 'Физика'); const px = b.left + t.x, py = b.top + t.y;
  const hb = find(b, 'Учебники'); const gx = hb.x - (t.x - hb.x) * 0.6, gy = hb.y - (t.y - hb.y) * 0.6;
  await page.mouse.move(px, py); await page.mouse.down(); for (let k = 1; k <= 8; k++) await page.mouse.move(px + ((gx - t.x) * k) / 8, py + ((gy - t.y) * k) / 8); await page.mouse.up();
  await waitBack(page, 'Физика', t);
  const c = await nodes(page); const back = find(c, 'Физика');
  ok('graph (still): still draggable and comes back', Math.hypot(back.x - t.x, back.y - t.y) < 8, 'off ' + Math.hypot(back.x - t.x, back.y - t.y).toFixed(1));
  await ctx.close();
}
// ── motion off ──────────────────────────────────────────────────────────────
{
  const ctx = await newCtx(); const page = await ctx.newPage(); await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(BASE + '/'); await page.waitForSelector('.graph.go'); await centre(page); await page.waitForTimeout(400);
  const a = await nodes(page);
  ok('graph (reduced motion): laid out at once', a.list.every((n) => (n.x !== a.w / 2 || n.name === 'Учебники')) && Math.hypot(find(a, 'Физика').x - find(a, 'Учебники').x, find(a, 'Физика').y - find(a, 'Учебники').y) > 60);
  await page.waitForTimeout(800); const b = await nodes(page);
  ok('graph (reduced motion): nothing moves', Math.max(...a.list.map((n, i) => Math.hypot(n.x - b.list[i].x, n.y - b.list[i].y))) < 0.05);
  const t = find(b, 'Физика'); const px = b.left + t.x, py = b.top + t.y;
  const hb = find(b, 'Учебники'); const gx = hb.x - (t.x - hb.x) * 0.6, gy = hb.y - (t.y - hb.y) * 0.6;
  await page.mouse.move(px, py); await page.mouse.down(); for (let k = 1; k <= 8; k++) await page.mouse.move(px + ((gx - t.x) * k) / 8, py + ((gy - t.y) * k) / 8);
  const mid = await nodes(page); ok('graph (reduced motion): the held ball follows', Math.hypot(find(mid, 'Физика').x - gx, find(mid, 'Физика').y - gy) < 14, `ball ${find(mid, 'Физика').x.toFixed(0)},${find(mid, 'Физика').y.toFixed(0)} goal ${gx.toFixed(0)},${gy.toFixed(0)}`);
  await page.mouse.up();
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); // two frames: a spring would still be far away, a busy machine needs no fixed delay
  const c = await nodes(page); ok('graph (reduced motion): it returns at once, without animation', Math.hypot(find(c, 'Физика').x - t.x, find(c, 'Физика').y - t.y) < 3, 'off ' + Math.hypot(find(c, 'Физика').x - t.x, find(c, 'Физика').y - t.y).toFixed(1));
  await ctx.close();
}
await browser.close();
console.log(failed ? `\n${failed} check(s) failed` : '\nall graph checks passed');
process.exit(failed ? 1 : 0);
