/**
 * The answer while it is being written, in the real app: the words appear before the result, «Стоп» keeps what was written,
 * a refusal of the AI is said on the form. The "AI" is a stand-in started by this script (an OpenAI-compatible stream);
 * the server under test must point at it: AI_DEFAULT_PROVIDER=openai OPENAI_BASE_URL=http://127.0.0.1:$MOCK_AI_PORT/v1
 * (e2e/run.sh does that).
 *
 *   BASE_STREAM=http://127.0.0.1:3104 MOCK_AI_PORT=3105 node e2e/stream.mjs
 */
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = (process.env.BASE_STREAM ?? 'http://127.0.0.1:3104').replace(/\/+$/, '');
const MOCK_PORT = Number(process.env.MOCK_AI_PORT ?? 3105);
const OUT = process.env.SHOTS ?? join(root, 'e2e', 'shots');
mkdirSync(OUT, { recursive: true });

const results = [];
const problems = [];
let stopping = false;
const check = (name, cond, detail = '') => {
  results.push({ name, ok: !!cond, detail });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail ? `  — ${detail}` : ''}`);
};

// ── the stand-in AI ─────────────────────────────────────────────────────────
const calls = [];
const step1 = '**Дано:** уравнение $2x + 6 = 14$.\n**Найти:** $x$.\n**Решение:**\n1) Перенесём 6 вправо: $2x = 14 - 6$.\n2) $2x = 8$.\n3) $x = \\frac{8}{2} = 4$.\n**Ответ:** $x = 4$.';
const solutionText = (slow) =>
  JSON.stringify({
    variants: [
      { kind: 'detailed', title: 'Подробно', body: slow ? `${step1}\n\n${'Проверим каждый шаг ещё раз и объясним, почему так можно делать с уравнениями. '.repeat(20)}` : step1 },
      { kind: 'short', title: 'Кратко', body: '$2x = 8$, $x = 4$.' },
    ],
    answer: 'x = 4',
    self_check: { verdict: 'ok' },
    warnings: [],
  })
    // a model that forgets to double a backslash: the formula must still come out right
    .replace('\\\\frac', '\\frac');
const chop = (s, n) => Array.from({ length: Math.ceil(s.length / n) }, (_, i) => s.slice(i * n, (i + 1) * n));

const mock = createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const body = JSON.parse(raw || '{}');
    const user = String(body.messages?.at(-1)?.content ?? '');
    const task = /<task>\n([\s\S]*?)\n<\/task>/.exec(user)?.[1] ?? '';
    const call = { task, stream: body.stream === true, model: body.model, finished: false, leftEarly: false };
    calls.push(call);
    if (task.includes('сломайся')) {
      res.writeHead(401, { 'content-type': 'application/json' });
      return res.end('{"error":{"message":"no"}}');
    }
    const slow = task.includes('медленно');
    const text = solutionText(slow);
    if (!call.stream) {
      call.finished = true;
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ choices: [{ message: { content: text }, finish_reason: 'stop' }], model: body.model }));
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.on('close', () => {
      if (!call.finished) call.leftEarly = true;
    });
    const parts = chop(text, slow ? 8 : 10);
    let i = 0;
    const timer = setInterval(() => {
      if (res.destroyed) return clearInterval(timer);
      if (i < parts.length) return res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: parts[i++] } }] })}\n\n`);
      clearInterval(timer);
      call.finished = true;
      return res.end(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
    }, slow ? 120 : 90);
    return undefined;
  });
});
await new Promise((ok) => mock.listen(MOCK_PORT, '127.0.0.1', ok));

// ── the browser ─────────────────────────────────────────────────────────────
const browser = await chromium.launch();
const phone = {
  viewport: { width: 440, height: 956 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  locale: 'ru-RU',
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1',
};
const watch = (page) => {
  page.on('console', (m) => {
    if (/Failed to load resource/.test(m.text()) && /\/api\/covers\//.test(m.location().url ?? '')) return;
    if (m.type() === 'error' || m.type() === 'warning') problems.push(`console.${m.type()}: ${m.text()} @ ${page.url()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message} @ ${page.url()}`));
  // «Стоп» breaks the request off on purpose
  page.on('requestfailed', (r) => (stopping && r.url().endsWith('/api/solve/stream') ? undefined : problems.push(`requestfailed: ${r.url()} ${r.failure()?.errorText ?? ''}`)));
};
const shot = async (page, name) => {
  await page.screenshot({ path: join(OUT, `${name}.png`) });
};
const step = async (page, name, fn) => {
  try {
    await fn();
  } catch (e) {
    check(name, false, String(e?.message ?? e).split('\n')[0]);
    await page.screenshot({ path: join(OUT, `FAIL-${name.replace(/\W+/g, '_')}.png`) }).catch(() => undefined);
  }
};
const solve = async (page, task) => {
  await page.goto(`${BASE}/solve`, { waitUntil: 'networkidle' });
  await page.locator('textarea').first().fill(task);
  await page.locator('.page button.btn-primary', { hasText: 'Решить' }).click();
};

const ctx = await browser.newContext(phone);
const page = await ctx.newPage();
watch(page);

await step(page, 'words appear while the model is writing', async () => {
  await solve(page, 'Решите уравнение 2x + 6 = 14');
  await page.waitForSelector('.live .solution .rich strong');
  check('writing: still on the solve screen, the words are there', /\/solve$/.test(page.url()));
  check('writing: the task is shown above the solution', (await page.locator('.task-card').innerText()).includes('2x + 6 = 14'));
  check('writing: a caret marks where the words appear', (await page.locator('.live .caret').count()) === 1);
  const stop = await page.locator('.live-bar button', { hasText: 'Стоп' }).boundingBox();
  const nav = await page.locator('.nav').boundingBox();
  check('writing: «Стоп» is on the screen, above the bottom bar', stop && nav && stop.y + stop.height <= nav.y, JSON.stringify({ stop, nav }));
  await page.waitForSelector('.live .solution .katex', { timeout: 10_000 });
  await shot(page, 'stream-01-writing');
  await page.waitForURL(/\/result\//, { timeout: 30_000 });
  await page.waitForSelector('.answer-text, .reveal');
  // (the screen being left is still on top for a moment, as a picture outside #root)
  check('result: the answer', (await page.locator('#root .answer-text').innerText()).includes('4'));
  await page.waitForSelector('#root .solution .katex');
  const solution = await page.locator('#root .solution').first().innerText();
  check('result: school layout and a fraction typeset despite the single backslash', solution.includes('Решение') && !solution.includes('rac{') && (await page.locator('#root .solution .mfrac').count()) > 0, solution.slice(0, 200));
  check('result: the model was asked once, as a stream', calls.length === 1 && calls[0].stream === true, JSON.stringify(calls));
  await page.waitForTimeout(700);
  await shot(page, 'stream-02-result');
});

await step(page, 'stop keeps what was written', async () => {
  await solve(page, 'Объясните медленно, как решить 2x + 6 = 14');
  await page.waitForFunction(() => (document.querySelector('.live .solution')?.textContent ?? '').length > 40, null, { timeout: 30_000 });
  stopping = true;
  await page.locator('.live-bar button', { hasText: 'Стоп' }).click();
  await page.waitForSelector('.notice:has-text("Остановлено")');
  check('stopped: what was written stays', (await page.locator('.live .solution').count()) === 1);
  check('stopped: no caret any more', (await page.locator('.caret').count()) === 0);
  check('stopped: edit or solve again', (await page.locator('.live-bar button').count()) === 2);
  for (let i = 0; i < 40 && !calls.at(-1).leftEarly; i++) await page.waitForTimeout(100);
  check('stopped: the model was told to stop writing', calls.at(-1).leftEarly === true, JSON.stringify(calls.at(-1)));
  await shot(page, 'stream-03-stopped');
  await page.locator('.live-bar button', { hasText: 'Изменить' }).click();
  stopping = false;
  check('edit: back on the form with the same text', (await page.locator('textarea').first().inputValue()).includes('медленно'));
  await page.waitForSelector('.hint:has-text("Сегодня решено с ИИ: 2")', { timeout: 10_000 });
  check('counter: the finished one and the stopped one', true);
});

await step(page, 'a refusal of the AI is said on the form', async () => {
  await solve(page, 'Расскажи, что такое фотосинтез, и сломайся');
  await page.waitForSelector('.notice:has-text("отклонил ключ")', { timeout: 15_000 });
  check('refusal: the form is back with the reason', (await page.locator('textarea').count()) > 0 && (await page.locator('.live-bar').count()) === 0);
});

await step(page, 'hidden answers are not shown while they are written', async () => {
  const hidden = await browser.newContext(phone);
  await hidden.addInitScript(() => localStorage.setItem('solvex.settings.v1', JSON.stringify({ v: 1, updatedAt: 1, values: { 'study.hideAnswer': true }, themes: [], profiles: [], activeProfile: null })));
  const p = await hidden.newPage();
  watch(p);
  await solve(p, 'Объясните медленно, как решить 3x = 12');
  await p.waitForSelector('.solving:has-text("ответ спрятан")', { timeout: 30_000 });
  check('hidden: only the progress is shown', (await p.locator('.live').count()) === 0);
  await shot(p, 'stream-04-hidden');
  stopping = true;
  await p.locator('.live-bar button', { hasText: 'Стоп' }).click();
  await p.waitForSelector('textarea');
  check('hidden: after «Стоп» back to the form', (await p.locator('.notice:has-text("Остановлено")').count()) === 0);
  await p.waitForTimeout(300);
  stopping = false;
  await hidden.close();
});

check('no console errors, page errors or failed requests', problems.length === 0, problems.slice(0, 6).join(' | '));
await browser.close();
mock.closeAllConnections();
mock.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
