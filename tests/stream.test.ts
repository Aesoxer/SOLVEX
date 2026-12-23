/** The pieces of an answer that arrives while it is being written: the event stream, the half-written JSON and its LaTeX. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { repairJson, StringDecoder } from '../src/server/ai/latex.ts';
import { createLiveReader, ReasoningFilter } from '../src/server/ai/liveReader.ts';
import { layoutHint } from '../src/server/ai/prompt.ts';
import { modelFor, tierFor } from '../src/server/ai/route.ts';
import { loadConfig } from '../src/server/config.ts';
import { applyUpdate, draftEmpty, draftTitle, emptyDraft, previewText } from '../src/shared/live.ts';
import type { LiveDraft, LiveUpdate } from '../src/shared/live.ts';
import { createSseParser } from '../src/shared/sse.ts';
import type { SseMessage } from '../src/shared/sse.ts';
import type { AiPrefs, TaskInfo } from '../src/shared/types.ts';

// ─── server-sent events ─────────────────────────────────────────────────────

const STREAM = ': keep-alive\r\nevent: meta\r\ndata: {"a":1}\r\n\r\ndata: one\ndata: two\n\n: wait\n\nevent: result\rdata:no-space\r\revent: last\ndata: unfinished';
const EVENTS: SseMessage[] = [
  { event: 'meta', data: '{"a":1}' },
  { event: 'message', data: 'one\ntwo' },
  { event: 'result', data: 'no-space' },
  { event: 'last', data: 'unfinished' },
];
const parse = (pieces: string[]): SseMessage[] => {
  const got: SseMessage[] = [];
  const p = createSseParser((m) => got.push(m));
  for (const piece of pieces) p.push(piece);
  p.end();
  return got;
};

test('sse: the same events however the text is cut, CR, LF and CRLF alike', () => {
  assert.deepEqual(parse([STREAM]), EVENTS);
  assert.deepEqual(parse([...STREAM]), EVENTS);
  for (let i = 0; i <= STREAM.length; i++) assert.deepEqual(parse([STREAM.slice(0, i), STREAM.slice(i)]), EVENTS, `cut at ${i}`);
});

// ─── LaTeX inside JSON ──────────────────────────────────────────────────────

/** what a model that writes single backslashes sends (the text between the quotes of a JSON string) */
const BROKEN = [
  ['\\frac{1}{2} \\times 3', '\\frac{1}{2} \\times 3'],
  ['x \\ne 0, y \\neq 1', 'x \\ne 0, y \\neq 1'],
  ['\\sqrt{16} = 4 \\cdot 1 \\le 5', '\\sqrt{16} = 4 \\cdot 1 \\le 5'],
  ['\\big( \\nu + \\theta \\big) \\to \\beta', '\\big( \\nu + \\theta \\big) \\to \\beta'],
  ['\\underline{a} \\uparrow', '\\underline{a} \\uparrow'],
  // the escapes that mean what they say
  ['строка\\nОтвет: 5', 'строка\nОтвет: 5'],
  ['a\\n1) b\\nnew line\\nNote', 'a\n1) b\nnew line\nNote'],
  ['say \\"hi\\" \\\\ \\u0041 \\/', 'say "hi" \\ A /'],
  ['tab\\there', 'tab\there'],
  ['ends with a backslash word \\frac', 'ends with a backslash word \\frac'],
] as const;

test('latex: single backslashes of formulas survive, real escapes stay escapes', () => {
  for (const [written, meant] of BROKEN) {
    assert.equal((JSON.parse(repairJson(`{"a":"${written}"}`)) as { a: string }).a, meant, written);
  }
  // a line break typed inside a string, which JSON does not allow
  assert.equal((JSON.parse(repairJson('{"a":"one\ntwo"}')) as { a: string }).a, 'one\ntwo');
});

test('latex: the piece-by-piece decoder reads a string the same way as the whole-text repair', () => {
  for (const [written, meant] of BROKEN) {
    const d = new StringDecoder();
    let out = '';
    for (const c of written) out += d.push(c);
    out += d.end();
    assert.equal(out, meant, written);
  }
});

// ─── the answer while it is being written ───────────────────────────────────

/** a whole answer as a model sends it: one escape of a line break, one formula with a single backslash, a body as a list */
const RAW = '{"variants":[{"kind":"detailed","title":"Подробно","body":"**Дано:** $2x+6=14$.\\n1) $2x = 8$\\n2) $x = \\frac{8}{2}=4$"},{"kind":"short","title":"Кратко","body":["$x=4$","Ответ: 4"]}],"answer":"x = 4","self_check":{"verdict":"ok"},"warnings":[]}';
const WRITTEN: LiveDraft = {
  answer: 'x = 4',
  variants: [
    { kind: 'detailed', title: 'Подробно', body: '**Дано:** $2x+6=14$.\n1) $2x = 8$\n2) $x = \\frac{8}{2}=4$' },
    { kind: 'short', title: 'Кратко', body: '$x=4$\n\nОтвет: 4' },
  ],
};

function read(pieces: string[]): { draft: LiveDraft; restarts: number } {
  let draft = emptyDraft();
  let restarts = 0;
  const write = createLiveReader(
    (u) => (draft = applyUpdate(draft, u)),
    () => {
      restarts++;
      draft = emptyDraft();
    },
  );
  for (const p of pieces) write(p);
  return { draft, restarts };
}

test('live reader: the same text however the model cuts it', () => {
  assert.deepEqual(read([RAW]).draft, WRITTEN);
  assert.deepEqual(read([...RAW]).draft, WRITTEN);
  for (let i = 0; i <= RAW.length; i++) assert.deepEqual(read([RAW.slice(0, i), RAW.slice(i)]).draft, WRITTEN, `cut at ${i}`);
});

test('live reader: fences, chatter with braces and a chain of thought are not part of the answer', () => {
  const inside = (before: string, after = '') => before + RAW + after;
  assert.deepEqual(read([...inside('```json\n', '\n```')]).draft, WRITTEN);
  assert.deepEqual(read([...inside('Вот ответ {такой}: ')]).draft, WRITTEN);
  assert.deepEqual(read([...inside('<think>maybe {"answer":"wrong"}</think>\n')]).draft, WRITTEN);
  // the opening tag was swallowed by the server of the model: only the closing one arrives, and what was shown is taken back
  const lone = read([...inside('thinking {"answer":"wrong"} about it </think>\n')]);
  assert.deepEqual(lone.draft, WRITTEN);
  assert.equal(lone.restarts, 1);
});

test('live reader: a field cannot grow without limit', () => {
  const long = 'а'.repeat(1000);
  const { draft } = read([`{"answer":"${long}","variants":[{"kind":"detailed","title":"${long}","body":"b"}]}`]);
  assert.equal(draft.answer.length, 300);
  assert.equal(draft.variants[0]?.title.length, 80);
});

test('reasoning filter: text between the tags is dropped, a tag cut in two is still a tag', () => {
  const f = new ReasoningFilter();
  let text = '';
  for (const c of 'a<think>b</think>c<|channel>thought d<channel|>e') text += f.push(c).text;
  assert.equal(text, 'ace');
});

test('live draft: updates add text, the arguments are not changed, wrong numbers of a variant are ignored', () => {
  const empty = emptyDraft();
  assert.equal(draftEmpty(empty), true);
  const one = applyUpdate(empty, { f: 'body', i: 1, a: 'x' });
  assert.deepEqual(empty, emptyDraft());
  assert.equal(one.variants.length, 2);
  assert.equal(draftEmpty(one), false);
  for (const i of [-1, 8, 1.5, Number.NaN]) assert.equal(applyUpdate(one, { f: 'body', i, a: 'y' } as LiveUpdate), one);
  assert.equal(draftTitle({ kind: 'short', title: '', body: '' }, 0, [{ kind: 'detailed', title: 'Подробно' }, { kind: 'short', title: 'Кратко' }]), 'Кратко');
  assert.equal(draftTitle({ kind: '', title: ' Своё ', body: '' }, 0, []), 'Своё');
  assert.equal(draftTitle({ kind: '', title: '', body: '' }, 1, [{ kind: 'detailed', title: 'Подробно' }]), 'Вариант');
});

test('preview text: a formula or a bold word that is not finished is not shown as code', () => {
  assert.equal(previewText('Итак $x = '), 'Итак ');
  assert.equal(previewText('Итак $x = 4$ и'), 'Итак $x = 4$ и');
  assert.equal(previewText('Интеграл $$\\int_0'), 'Интеграл ');
  assert.equal(previewText('Корень \\(\\sqrt{'), 'Корень ');
  assert.equal(previewText('Это \\(x\\) и \\[y\\]'), 'Это $x$ и $$y$$');
  assert.equal(previewText('Это **важн'), 'Это важн');
  assert.equal(previewText('Это **важно** и *'), 'Это **важно** и ');
  assert.equal(previewText('Цена 5$\nтекст дальше'), 'Цена 5$\nтекст дальше');
  assert.equal(previewText('стоит \\$5 и '), 'стоит \\$5 и ');
  const long = `$ ${'дальше '.repeat(40)}`;
  assert.equal(previewText(long), long);
});

// ─── which model, and how to write it down ──────────────────────────────────

const PREFS = { profile: 'school', difficulty: 'auto' } as AiPrefs;
const task = (text: string, over: Partial<TaskInfo> = {}): TaskInfo => ({ text, subject: 'math', grade: 7, textbookId: null, exerciseNumber: null, origin: 'manual', category: 'computational', ...over });

test('tier: proofs and long or senior problems go to the stronger model, short simple ones to the quicker', () => {
  assert.equal(tierFor(task('Докажите, что сумма углов треугольника равна 180°', { subject: 'geometry' }), PREFS), 'strong');
  assert.equal(tierFor(task('Олимпиадная задача про часы'), PREFS), 'strong');
  assert.equal(tierFor(task('2+2', { grade: 2 }), PREFS), 'fast');
  assert.equal(tierFor(task('x'.repeat(520)), PREFS), 'strong');
  assert.equal(tierFor(task('Найдите площадь трапеции. '.repeat(7), { subject: 'geometry' }), PREFS), 'strong');
  assert.equal(tierFor(task('Решите уравнение 2x + 6 = 14 и сделайте проверку решения'), PREFS), 'default');
  assert.equal(tierFor(task('Напишите сочинение о весне', { category: 'writing', subject: 'literature' }), PREFS), 'default');
  assert.equal(tierFor(task('Что такое фотосинтез?', { category: 'knowledge', subject: 'biology' }), PREFS), 'fast');
  assert.equal(tierFor(task('x'.repeat(520), { subject: 'informatics' }), PREFS), 'default');
});

test('tier: the model of a tier comes from the server settings, and only when it differs from the ordinary one', () => {
  const cf = { CLOUDFLARE_API_TOKEN: 'cfut_test_0123456789abcdefABCDEFghij', CLOUDFLARE_ACCOUNT_ID: '0123456789abcdef0123456789abcdef' };
  const config = loadConfig(cf);
  assert.equal(modelFor(config, 'cloudflare', 'strong'), '@cf/openai/gpt-oss-120b');
  assert.equal(modelFor(config, 'cloudflare', 'fast'), null);
  assert.equal(modelFor(config, 'cloudflare', 'default'), null);
  assert.equal(modelFor(config, 'local', 'strong'), null);
  assert.equal(modelFor(config, 'nope', 'strong'), null);
  assert.equal(modelFor(loadConfig({ ...cf, CLOUDFLARE_STRONG_MODEL: 'off' }), 'cloudflare', 'strong'), null);
  assert.equal(modelFor(loadConfig({ ...cf, CLOUDFLARE_FAST_MODEL: '@cf/zai-org/glm-4.7-flash' }), 'cloudflare', 'fast'), '@cf/zai-org/glm-4.7-flash');
  // an operator who allows only some models is not given one of the others
  assert.equal(modelFor(loadConfig({ ...cf, CLOUDFLARE_MODELS: '@cf/google/gemma-4-26b-a4b-it' }), 'cloudflare', 'strong'), null);
  assert.equal(modelFor(loadConfig({ GROQ_STRONG_MODEL: 'openai/gpt-oss-120b' }), 'groq', 'strong'), 'openai/gpt-oss-120b');
});

test('layout: the school form that fits the task, and none where there is none', () => {
  const hint = (text: string, over: Partial<TaskInfo> = {}) => layoutHint(task(text, over));
  assert.match(hint('Докажите, что вертикальные углы равны', { subject: 'geometry' }) ?? '', /Доказать.*Доказательство/s);
  assert.match(hint('Решите уравнение 2x + 6 = 14') ?? '', /^Оформи так: «\*\*Решение:\*\*»/);
  assert.match(hint('48 : 6 + 12') ?? '', /Решение/);
  assert.doesNotMatch(hint('48 : 6 + 12') ?? '', /Дано/);
  assert.match(hint('У Маши было 5 яблок, она съела 2. Сколько яблок осталось?', { grade: 2 }) ?? '', /по действиям/);
  assert.match(hint('Поезд прошёл 240 км за 3 часа. Найдите скорость поезда.') ?? '', /Дано:.*Найти:.*Решение:.*Ответ/s);
  assert.match(hint('Тело массой 5 кг движется с ускорением 2 м/с². Найдите силу.', { subject: 'physics', grade: 9 }) ?? '', /СИ/);
  assert.equal(hint('Напишите сочинение о весне', { category: 'writing' }), null);
  assert.equal(hint('Напишите программу, которая выводит числа', { subject: 'informatics' }), null);
  assert.equal(hint('Расскажите о свойствах параллелограмма и его признаках'), null);
});
