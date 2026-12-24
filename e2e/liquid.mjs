/**
 * "Liquid" tabs with real touches (Chromium's own input pipeline, so touch-action, scrolling and the browser's tap click behave
 * as on a phone): a tap is still a tap, holding raises a drop of glass, dragging it chooses, letting go far away chooses nothing,
 * the page still scrolls, and nothing is chosen twice. Also with a mouse, with the arrow keys and with the bar at the side.
 * Needs a running server:   BASE=http://127.0.0.1:3100 SHOTS=/tmp/shots node e2e/liquid.mjs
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
const errors = [];
const watch = (page) => {
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror ' + e.message));
};
const box = (loc) => loc.evaluate((el) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; });
const state = (page) => page.evaluate(() => ({ path: location.pathname, len: history.length, y: scrollY }));

const ctx = await browser.newContext({ viewport: { width: 440, height: 956 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'ru-RU' });
const page = await ctx.newPage();
watch(page);
const cdp = await ctx.newCDPSession(page);
const send = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
const wait = (ms) => page.waitForTimeout(ms);
const down = (p) => send('touchStart', p.cx, p.cy);
const slide = async (from, to, steps = 8) => {
  for (let i = 1; i <= steps; i++) {
    await send('touchMove', from.cx + ((to.cx - from.cx) * i) / steps, from.cy + ((to.cy - from.cy) * i) / steps);
    await wait(16);
  }
};
const up = () => send('touchEnd');
/** lifts a finger that has come to rest (a finger lifted on the move "flings", and the browser then eats the next tap) */
const lift = async (at) => {
  await wait(200);
  await send('touchMove', at.cx, at.cy);
  await wait(60);
  await up();
};
const tap = async (p) => { await down(p); await wait(40); await up(); };
const nav = (label) => page.locator(`.nav-item[aria-label="${label}"]`);
const drop = () => page.locator('.nav-pill').getAttribute('data-drop');

await page.goto(BASE + '/', { waitUntil: 'networkidle' });
await page.waitForSelector('.nav-pill[data-thumb="1"]');
await wait(600);

// ── 1. a tap is still a tap ───────────────────────────────────────────────────
{
  const before = await state(page);
  await tap(await box(nav('Каталог')));
  await wait(150);
  const after = await state(page);
  ok('nav: a tap opens the tab once', after.path === '/catalog' && after.len === before.len + 1, JSON.stringify({ before, after }));
  ok('nav: a tap raises no drop', (await drop()) === null);
  await wait(700);
}

// ── 2. hold, look, let go on the same item ────────────────────────────────────
{
  const before = await state(page);
  const b = await box(nav('Каталог'));
  await down(b);
  await wait(300);
  ok('nav: holding raises the drop', (await drop()) === '1');
  const thumb = await box(page.locator('.nav-pill > .thumb > i'));
  ok('nav: the drop is under the finger and swollen', Math.abs(thumb.cx - b.cx) < 4 && thumb.h > b.h * 1.1, JSON.stringify({ item: b, thumb }));
  ok('nav: the held tab reads in the ordinary colour, without its filled background', await nav('Каталог').evaluate((el) => getComputedStyle(el).backgroundColor === 'rgba(0, 0, 0, 0)'));
  await page.screenshot({ path: join(S, 'liquid-hold.png'), clip: { x: 0, y: 956 - 150, width: 440, height: 150 } });
  await up();
  await wait(200);
  const after = await state(page);
  ok('nav: letting go on the held tab is one tap, not two', after.path === '/catalog' && after.len === before.len + 1, JSON.stringify({ before, after }));
  ok('nav: the drop is gone', (await drop()) === null && (await page.locator('.nav-item[data-over]').count()) === 0);
  await wait(600);
}

// ── 3. drag to another tab ────────────────────────────────────────────────────
{
  const before = await state(page);
  const from = await box(nav('Каталог'));
  const to = await box(nav('История'));
  await down(from);
  await slide(from, to);
  ok('nav: dragging raises the drop at once', (await drop()) === '1');
  await wait(220);
  ok('nav: the tab under the finger is marked', (await nav('История').getAttribute('data-over')) !== null);
  const thumb = await box(page.locator('.nav-pill > .thumb'));
  ok('nav: the drop follows the finger', Math.abs(thumb.cx - to.cx) < 6, JSON.stringify({ to, thumb }));
  ok('nav: nothing opens while the finger is still down', (await state(page)).path === '/catalog');
  const colour = (l) => nav(l).evaluate((el) => getComputedStyle(el).color);
  ok('nav: only the words under the drop are bright', (await colour('История')) !== (await colour('Каталог')), `${await colour('История')} vs ${await colour('Каталог')}`);
  ok('nav: the drop does not widen the page', await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
  await page.screenshot({ path: join(S, 'liquid-drag.png'), clip: { x: 0, y: 956 - 150, width: 440, height: 150 } });
  await lift(to);
  await wait(200);
  const after = await state(page);
  ok('nav: letting go opens the tab under the finger, once', after.path === '/history' && after.len === before.len + 1, JSON.stringify({ before, after }));
  await wait(700);
  const t2 = await box(page.locator('.nav-pill > .thumb'));
  ok('nav: the thumb settles under the new tab', Math.abs(t2.cx - (await box(nav('История'))).cx) < 2 && Math.abs(t2.w - to.w) < 2, JSON.stringify(t2));
}

// ── 4. let go far away: nothing happens ───────────────────────────────────────
{
  const before = await state(page);
  const from = await box(nav('История'));
  await down(from);
  await slide(from, await box(nav('Главная')));
  const far = { ...(await box(nav('Главная'))), cy: from.cy - 260 };
  await slide(await box(nav('Главная')), far);
  ok('nav: far away from the bar no tab is marked', (await drop()) === '1' && (await page.locator('.nav-item[data-over]').count()) === 0);
  await lift(far);
  await wait(300);
  const after = await state(page);
  ok('nav: letting go there changes nothing', after.path === before.path && after.len === before.len, JSON.stringify({ before, after }));
  // the next tap works straight away (nothing is left swallowing clicks)
  await tap(await box(nav('Главная')));
  await wait(150);
  ok('nav: the next tap works', (await state(page)).path === '/');
  await wait(700);
}

// ── 5. segmented controls ─────────────────────────────────────────────────────
{
  await page.goto(BASE + '/solve', { waitUntil: 'networkidle' });
  const seg = page.getByRole('group', { name: 'Способ ввода' });
  await seg.waitFor();
  await wait(600);
  const item = (name) => seg.getByRole('button', { name, exact: true });
  const pressed = () => seg.locator('button[aria-pressed="true"]').innerText();
  const text = await box(item('Текст'));
  const photo = await box(item('Фото'));
  await down(text);
  await slide(text, photo);
  await wait(220);
  ok('segmented: the drop follows the finger', (await seg.getAttribute('data-drop')) === '1' && (await item('Фото').getAttribute('data-over')) !== null);
  await page.screenshot({ path: join(S, 'liquid-seg.png'), clip: { x: 0, y: Math.max(0, text.y - 40), width: 440, height: 130 } });
  await lift(photo);
  await wait(300);
  ok('segmented: letting go chooses the option under the finger', (await pressed()) === 'Фото', await pressed());
  await tap(await box(item('Номер')));
  await wait(300);
  ok('segmented: a tap still chooses', (await pressed()) === 'Номер');
  const number = await box(item('Номер'));
  const high = { cx: text.cx, cy: number.cy - 200 };
  await down(number);
  await slide(number, text);
  ok('segmented: the drop is up before the finger leaves', (await seg.getAttribute('data-drop')) === '1');
  await slide(text, high);
  await lift(high);
  await wait(300);
  ok('segmented: let go far away and the choice stays', (await pressed()) === 'Номер' && (await seg.getAttribute('data-drop')) === null, await pressed());
  // arrows move the choice
  await item('Номер').focus();
  await page.keyboard.press('ArrowRight');
  await wait(200);
  ok('segmented: the right arrow chooses the next option', (await pressed()) === 'Фото');
  await page.keyboard.press('Home');
  await wait(200);
  ok('segmented: Home chooses the first option and focuses it', (await pressed()) === 'Текст' && (await page.evaluate(() => document.activeElement?.textContent)) === 'Текст');
  await page.keyboard.press('ArrowLeft');
  ok('segmented: the arrow stops at the end', (await pressed()) === 'Текст');
}

// ── 6. the page still scrolls when the finger starts on a control ──────────────
{
  await page.goto(BASE + '/settings/appearance', { waitUntil: 'networkidle' });
  const seg = page.getByRole('group', { name: 'Положение панели навигации' });
  await seg.waitFor();
  await seg.scrollIntoViewIfNeeded();
  await page.evaluate(() => { const g = document.querySelector('[aria-label="Положение панели навигации"]'); window.scrollTo(0, scrollY + g.getBoundingClientRect().top - 500); });
  await wait(600);
  const value = () => seg.locator('button[aria-pressed="true"]').innerText();
  const before = await value();
  const y0 = (await state(page)).y;
  const start = await box(seg.locator('button').last());
  const room = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight - scrollY);
  const end = { cx: start.cx, cy: start.cy + (room > 300 ? -260 : 260) };
  await down(start);
  await slide(start, end, 12);
  await lift(end);
  await wait(500);
  const y1 = (await state(page)).y;
  ok('scroll: a vertical swipe starting on a control scrolls the page', Math.abs(y1 - y0) > 100, `from ${y0} to ${y1}`);
  ok('scroll: and changes nothing', (await value()) === before && (await seg.getAttribute('data-drop')) === null);

  // ── 7. the bar at the side: the items are stacked, the drop goes up and down ──
  await seg.scrollIntoViewIfNeeded();
  await wait(300);
  await tap(await box(seg.getByRole('button', { name: 'Сбоку' })));
  await wait(900);
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await page.waitForSelector('.nav-pill[data-thumb="1"]');
  await wait(600);
  const before2 = await state(page);
  const home = await box(nav('Главная'));
  const hist = await box(nav('История'));
  ok('side bar: the tabs are stacked', hist.y > home.y + home.h - 2, JSON.stringify({ home, hist }));
  await down(home);
  await slide(home, hist);
  await wait(220);
  const t = await box(page.locator('.nav-pill > .thumb'));
  ok('side bar: the drop goes down with the finger', (await drop()) === '1' && Math.abs(t.cy - hist.cy) < 6, JSON.stringify({ hist, t }));
  await page.screenshot({ path: join(S, 'liquid-side.png'), clip: { x: 0, y: home.y - 30, width: 130, height: hist.y - home.y + hist.h + 60 } });
  await lift(hist);
  await wait(300);
  const after2 = await state(page);
  ok('side bar: letting go opens the tab', after2.path === '/history' && after2.len === before2.len + 1, JSON.stringify({ before2, after2 }));

  // ── 8. on a light theme the drop is still a drop ──
  await page.goto(BASE + '/settings/appearance', { waitUntil: 'networkidle' });
  const mode = page.getByRole('group', { name: 'Светлая или тёмная' });
  await mode.waitFor();
  await mode.scrollIntoViewIfNeeded();
  // this one does not fit the width and scrolls sideways: it keeps its own gesture, no drop
  const m = await box(mode.getByRole('button', { name: 'Тёмная' }));
  const scrolls = await mode.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
  await down(m);
  await wait(300);
  ok('a control that scrolls sideways raises no drop', !scrolls || (await mode.getAttribute('data-drop')) === null);
  await lift(m);
  await wait(300);
  await mode.getByRole('button', { name: 'Светлая' }).scrollIntoViewIfNeeded();
  await wait(500);
  await tap(await box(mode.getByRole('button', { name: 'Светлая' })));
  await wait(900);
  await page.goto(BASE + '/history', { waitUntil: 'networkidle' });
  await page.waitForSelector('.nav-pill[data-thumb="1"]');
  await wait(600);
  const h = await box(nav('Каталог'));
  await down(h);
  await wait(300);
  const tint = await page.locator('.nav-pill > .thumb > i').evaluate((el) => getComputedStyle(el).backgroundColor);
  ok('light theme: the drop has a visible tint', (await drop()) === '1' && tint !== 'rgba(0, 0, 0, 0)' && (await page.getAttribute('html', 'data-scheme')) !== 'dark', tint);
  await page.screenshot({ path: join(S, 'liquid-light.png'), clip: { x: 0, y: h.y - 70, width: 200, height: h.h + 140 } });
  await lift(h);
  await wait(300);
}
await ctx.close();

// ── 9. with a mouse ───────────────────────────────────────────────────────────
{
  const desk = await browser.newContext({ viewport: { width: 1100, height: 800 }, locale: 'ru-RU' });
  const p = await desk.newPage();
  watch(p);
  await p.goto(BASE + '/', { waitUntil: 'networkidle' });
  await p.waitForSelector('.nav-pill[data-thumb="1"]');
  await p.waitForTimeout(600);
  const item = (label) => p.locator(`.nav-item[aria-label="${label}"]`);
  let len = await p.evaluate(() => history.length);
  await item('Каталог').click();
  await p.waitForTimeout(200);
  ok('mouse: a click opens the tab', (await p.evaluate(() => location.pathname)) === '/catalog' && (await p.evaluate(() => history.length)) === len + 1);
  await p.waitForTimeout(700);
  len += 1;
  const a = await box(item('Каталог'));
  const b = await box(item('История'));
  await p.mouse.move(a.cx, a.cy);
  await p.mouse.down();
  await p.mouse.move(b.cx, b.cy, { steps: 8 });
  await p.waitForTimeout(60);
  ok('mouse: dragging raises the drop', (await p.locator('.nav-pill').getAttribute('data-drop')) === '1');
  await p.mouse.up();
  await p.waitForTimeout(300);
  ok('mouse: letting go opens the tab under the pointer, once', (await p.evaluate(() => location.pathname)) === '/history' && (await p.evaluate(() => history.length)) === len + 1, String(await p.evaluate(() => history.length)));
  await desk.close();
}

ok('no errors on any page', errors.length === 0, errors.join(' | ').slice(0, 300));
await browser.close();
console.log(failed === 0 ? '\nliquid tabs: all checks passed' : `\nliquid tabs: ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
