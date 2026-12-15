/**
 * The «Теория» section in a real browser at iPhone 16 Pro Max size: cards, formulas, the proof that unfolds, search,
 * deep links from search and from a textbook, the entry points, no horizontal overflow with every proof open,
 * and the reduced-motion setting.
 * Needs a running server:   BASE=http://127.0.0.1:3100 SHOTS=/tmp/shots node e2e/theory.mjs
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
const proofHeight = (page, id) => page.evaluate((i) => document.getElementById(`p-${i}`)?.getBoundingClientRect().height ?? -1, id);

try {
  const ctx = await newCtx();
  const page = await ctx.newPage();
  watch(page);

  // ── opens, shows the first set ────────────────────────────────────────────
  await page.goto(BASE + '/theory', { waitUntil: 'networkidle' });
  await page.waitForSelector('.th-card');
  ok('theory: page title', (await page.locator('h1').first().innerText()).includes('Теория'));
  const cards = await page.locator('.th-card').count();
  ok('theory: cards of the first set are shown', cards >= 20, `cards=${cards}`);
  ok('theory: subject switch has Геометрия and Алгебра', (await page.locator('.seg button, .seg [role="button"], .seg [aria-pressed]').count()) >= 2);
  ok('theory: grade chips for 7, 8, 9', (await page.locator('.hscroll .chip').allInnerTexts()).join('|').includes('7 класс') && (await page.locator('.hscroll .chip').count()) >= 3);
  await page.waitForFunction(() => document.querySelectorAll('.th-card .katex').length > 5);
  ok('theory: formulas are typeset by KaTeX', (await page.locator('.th-card .katex').count()) > 5);
  ok('theory: kind badges are shown', (await page.locator('.th-kind').allInnerTexts()).some((t) => /Теорема|Определение/.test(t)));
  ok('theory: no horizontal overflow', (await overflow(page)) <= 0, `${await overflow(page)}px`);
  await shot(page, '30-theory');

  // ── a proof unfolds and folds ─────────────────────────────────────────────
  const btn = page.locator('.th-proof-btn').first();
  const box = await btn.boundingBox();
  ok('theory: proof button is at least 44 px high', box && box.height >= 44, `h=${box?.height}`);
  const id = await page.locator('.th-card').filter({ has: page.locator('.th-proof-btn') }).first().evaluate((el) => el.id.slice(2));
  ok('theory: proof is closed at first', (await btn.getAttribute('aria-expanded')) === 'false' && (await proofHeight(page, id)) < 2, `h=${await proofHeight(page, id)}`);
  await btn.scrollIntoViewIfNeeded();
  await btn.tap();
  await page.waitForTimeout(550);
  ok('theory: proof opens (aria-expanded, real height)', (await btn.getAttribute('aria-expanded')) === 'true' && (await proofHeight(page, id)) > 40, `h=${await proofHeight(page, id)}`);
  ok('theory: proof has its label and its text', /доказательство/i.test(await page.locator(`#p-${id} .th-proof-label`).innerText()) && (await page.locator(`#p-${id} .rich`).innerText()).trim().length > 20);
  await shot(page, '31-theory-proof-open');
  await btn.tap();
  await page.waitForTimeout(550);
  ok('theory: proof folds back', (await btn.getAttribute('aria-expanded')) === 'false' && (await proofHeight(page, id)) < 2);
  ok('theory: a closed proof cannot take focus (inert)', await page.locator(`#p-${id}`).evaluate((el) => el.hasAttribute('inert')));

  // ── open all, no overflow in any of the six sets ───────────────────────────
  const sets = [['geometry', [7, 8, 9]], ['algebra', [7, 8, 9]]];
  for (const [subject, grades] of sets) {
    for (const g of grades) {
      await page.goto(`${BASE}/theory?subject=${subject}&grade=${g}`, { waitUntil: 'networkidle' });
      await page.waitForSelector('.th-card');
      await page.getByRole('button', { name: 'Раскрыть все' }).tap();
      await page.waitForTimeout(500);
      const open = await page.locator('.th-proof-btn[aria-expanded="true"]').count();
      const all = await page.locator('.th-proof-btn').count();
      const ov = await overflow(page);
      ok(`theory ${subject} ${g}: «Раскрыть все» opens ${all} proofs, no horizontal overflow`, open === all && all > 5 && ov <= 0, `open=${open}/${all}, overflow=${ov}px`);
      // wide formulas scroll inside their own box, they do not widen the card
      const wide = await page.evaluate(() => [...document.querySelectorAll('.th-card')].filter((c) => c.scrollWidth > c.clientWidth + 1).map((c) => c.id));
      ok(`theory ${subject} ${g}: no card is wider than its frame`, wide.length === 0, wide.join(', '));
      const raw = await page.locator('.th-card .tex-raw').count();
      ok(`theory ${subject} ${g}: no formula stayed as raw source`, raw === 0, `raw=${raw}`);
      if (subject === 'geometry' && g === 9) await shot(page, '32-theory-all-open');
      await page.getByRole('button', { name: 'Свернуть все' }).tap();
      await page.waitForTimeout(400);
      ok(`theory ${subject} ${g}: «Свернуть все» closes them`, (await page.locator('.th-proof-btn[aria-expanded="true"]').count()) === 0);
    }
  }

  // ── switch subject and grade by hand ───────────────────────────────────────
  await page.goto(BASE + '/theory?subject=geometry&grade=7', { waitUntil: 'networkidle' });
  await page.waitForSelector('.th-card');
  await page.locator('.seg').getByText('Алгебра', { exact: true }).tap();
  await page.waitForFunction(() => location.search.includes('subject=algebra'));
  await page.waitForFunction(() => /степен|Степен/.test(document.querySelector('.th-card .th-title')?.textContent ?? ''));
  ok('theory: switching to Алгебра keeps the grade and shows algebra cards', page.url().includes('grade=7') && (await page.locator('.th-title').first().innerText()).toLowerCase().includes('степен'));
  await page.locator('.hscroll').getByText('9 класс', { exact: true }).tap();
  await page.waitForFunction(() => location.search.includes('grade=9'));
  await page.waitForFunction(() => /прогресси|Прогресси|парабол|Вершин/.test(document.body.innerText));
  ok('theory: grade 9 of algebra (progressions) opens', /прогресси/i.test(await page.locator('.th-list').innerText()));
  await shot(page, '33-theory-algebra-9');

  // ── search inside the section, then the result opens its card ──────────────
  await page.goto(BASE + '/theory', { waitUntil: 'networkidle' });
  await page.getByLabel('Поиск по теории').fill('Виета');
  await page.waitForSelector('.row');
  const rows = await page.locator('.row').count();
  ok('theory search: «Виета» finds at least two records', rows >= 2, `rows=${rows}`);
  ok('theory search: results are algebra', (await page.locator('.row-sub').allInnerTexts()).every((t) => t.includes('Алгебра')));
  await shot(page, '34-theory-search');
  await page.locator('.row', { hasText: 'Теорема Виета' }).first().tap();
  await page.waitForFunction(() => location.search.includes('item=a8-th-vieta'));
  await page.waitForSelector('#t-a8-th-vieta[data-hl]');
  await page.waitForTimeout(700);
  ok('theory deep link: the card is highlighted', (await page.locator('#t-a8-th-vieta').count()) === 1);
  ok('theory deep link: its proof is open', (await page.locator('#t-a8-th-vieta .th-proof-btn').getAttribute('aria-expanded')) === 'true' && (await proofHeight(page, 'a8-th-vieta')) > 40);
  const inView = await page.evaluate(() => {
    const r = document.getElementById('t-a8-th-vieta').getBoundingClientRect();
    return r.top < innerHeight && r.bottom > 0;
  });
  ok('theory deep link: the card is scrolled into view', inView);
  await shot(page, '35-theory-deeplink');
  await page.waitForFunction(() => !document.querySelector('#t-a8-th-vieta[data-hl]'), null, { timeout: 5000 });
  ok('theory deep link: the highlight fades after a moment', true);

  // nothing found: an honest state, no blank page
  await page.goto(BASE + '/theory?q=' + encodeURIComponent('абракадабра'), { waitUntil: 'networkidle' });
  await page.waitForSelector('.empty');
  ok('theory search: nothing found shows a state with a hint', (await page.locator('.empty').innerText()).includes('Ничего не найдено'));

  // ── entry points ───────────────────────────────────────────────────────────
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  const block = page.locator('.block', { has: page.locator('.label-lg', { hasText: 'Теория' }) });
  await block.waitFor({ timeout: 8000 });
  const homeRows = await block.locator('.row').allInnerTexts();
  ok('home: the «Теория» block lists Геометрия and Алгебра with grades and counts', homeRows.length === 2 && /Геометрия/.test(homeRows[0]) && /7–9 классы/.test(homeRows[0]) && /Алгебра/.test(homeRows[1]) && /доказательств/.test(homeRows[1]), JSON.stringify(homeRows));
  await block.scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollBy(0, 120));
  await shot(page, '39-home-theory-block');
  const overHome = await overflow(page);
  ok('home: still no horizontal overflow with the new block', overHome <= 0, `${overHome}px`);
  await block.locator('.row', { hasText: 'Алгебра' }).tap();
  await page.waitForFunction(() => location.pathname === '/theory' && location.search.includes('subject=algebra'));
  await page.waitForSelector('.th-card');
  ok('home: the Алгебра row opens the algebra theory', /степен|корн|прогресс|парабол/i.test(await page.locator('.th-list').innerText()));

  await page.goto(BASE + '/search', { waitUntil: 'networkidle' });
  ok('search: the empty state offers the theory', (await page.locator('.row', { hasText: 'Теория: определения и теоремы' }).count()) === 1);
  await page.getByLabel('Поиск', { exact: true }).fill('Пифагора');
  await page.waitForSelector('.row:has-text("Теорема Пифагора")', { timeout: 8000 });
  ok('search: a theorem shows up among the results', (await page.locator('.row', { hasText: 'Теорема Пифагора' }).count()) >= 1);
  await shot(page, '36-search-theory');
  await page.locator('.row', { hasText: 'Теорема Пифагора' }).first().tap();
  await page.waitForFunction(() => location.pathname === '/theory' && location.search.includes('item='));
  await page.waitForSelector('.th-card[data-hl]');
  ok('search: the result leads to its card', true);

  // a geometry textbook links to the theory of its grade; a Russian-language one does not
  const api = await (await ctx.request.get(BASE + '/api/catalog?subject=geometry&pageSize=40')).json();
  const book = api.items.find((b) => b.grades.includes(8)) ?? api.items[0];
  await page.goto(`${BASE}/book/${book.id}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.book-hero');
  await page.waitForSelector('text=Теория к учебнику', { timeout: 8000 });
  ok('book: a geometry textbook shows the theory section', true);
  await shot(page, '37-book-theory');
  await page.locator('.row', { hasText: 'Геометрия, ' }).first().tap();
  await page.waitForFunction(() => location.pathname === '/theory' && location.search.includes('subject=geometry'));
  ok('book: the link opens the geometry theory', true);

  const lit = await (await ctx.request.get(BASE + '/api/catalog?subject=literature&pageSize=1')).json();
  if (lit.items[0]) {
    await page.goto(`${BASE}/book/${lit.items[0].id}`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.book-hero');
    await page.waitForTimeout(500);
    ok('book: a literature textbook has no theory section', (await page.locator('text=Теория к учебнику').count()) === 0);
  }

  await page.goto(BASE + '/catalog?subject=algebra&grade=8', { waitUntil: 'networkidle' });
  await page.waitForSelector('.row', { timeout: 8000 });
  ok('catalog: choosing algebra offers its theory', (await page.locator('.row', { hasText: 'Теория: алгебра' }).count()) === 1);
  await shot(page, '38-catalog-theory');

  // the unknown address of a set must not break the page
  await page.goto(BASE + '/theory?subject=physics&grade=99&item=zzz', { waitUntil: 'networkidle' });
  await page.waitForSelector('.th-card');
  ok('theory: an unknown subject, grade or item in the address falls back to a real set', (await page.locator('.th-card').count()) > 10);
  await ctx.close();

  // ── reduced motion: nothing waits for an animation ─────────────────────────
  const calm = await newCtx({ reducedMotion: 'reduce' });
  const p2 = await calm.newPage();
  watch(p2);
  await p2.goto(BASE + '/theory?subject=geometry&grade=7', { waitUntil: 'networkidle' });
  await p2.waitForSelector('.th-proof-btn');
  const b2 = p2.locator('.th-proof-btn').first();
  const id2 = await p2.locator('.th-card').filter({ has: p2.locator('.th-proof-btn') }).first().evaluate((el) => el.id.slice(2));
  await b2.scrollIntoViewIfNeeded();
  await b2.tap();
  await p2.waitForTimeout(60);
  ok('theory (reduced motion): the proof opens at once', (await proofHeight(p2, id2)) > 40, `h=${await proofHeight(p2, id2)}`);
  await calm.close();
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
