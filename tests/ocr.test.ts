import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadConfig } from '../src/server/config.ts';
import { createLogger } from '../src/server/logger.ts';
import { cleanOcrText, createOcrService, guessGrade, guessSubject, guessTextbook, parseTsv, sniffImage, splitExerciseNumber } from '../src/server/ai/ocr.ts';
import { createLocalProvider } from '../src/server/ai/providers/local.ts';
import { createEngine } from '../src/server/ai/engine.ts';
import { createRepos } from '../src/server/repo.ts';
import { openDb } from '../src/server/db.ts';
import { ApiError } from '../src/server/http.ts';
import { solveLocally } from '../src/shared/localSolver/solve.ts';
import type { AiProvider, RawOcr } from '../src/server/ai/types.ts';
import type { AiPrefs, ProviderInfo, Textbook } from '../src/shared/types.ts';

const books = JSON.parse(readFileSync(new URL('../data/textbooks.json', import.meta.url), 'utf8')) as Textbook[];
const fixture = (n: string): Buffer => readFileSync(new URL(`./fixtures/${n}`, import.meta.url));

test('sniffImage: decided by bytes only', () => {
  assert.equal(sniffImage(fixture('ocr-task.png')), 'image/png');
  assert.equal(sniffImage(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40)])), 'image/jpeg');
  assert.equal(sniffImage(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(8)])), 'image/webp');
  assert.equal(sniffImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')), null);
  assert.equal(sniffImage(Buffer.from('GIF89a......................')), null);
  assert.equal(sniffImage(Buffer.alloc(0)), null);
});

test('parseTsv + cleanOcrText: lines, paragraphs, confidence, hyphenation, lists', () => {
  const row = (block: number, par: number, line: number, word: number, conf: number, text: string): string => ['5', 1, block, par, line, word, 0, 0, 10, 10, conf, text].join('\t');
  const tsv = [
    '1\t1\t0\t0\t0\t0\t0\t0\t100\t100\t-1\t',
    row(1, 1, 1, 1, 96, 'Вычис-'),
    row(1, 1, 2, 1, 90, 'лите'),
    row(1, 1, 2, 2, 94, 'значение'),
    row(1, 1, 3, 1, 90, '1) 2+3'),
    row(1, 2, 1, 1, 30, 'Второй'),
    row(1, 2, 1, 2, -1, 'skipped'),
    row(1, 2, 1, 3, 40, 'абзац'),
  ].join('\n');
  const r = parseTsv(tsv);
  assert.equal(r.words, 6);
  assert.equal(Math.round(r.meanConfidence ?? 0), 73);
  assert.equal(r.paragraphs.length, 2);
  assert.equal(cleanOcrText(r.paragraphs), 'Вычислите значение\n1) 2+3\nВторой абзац');
  assert.equal(parseTsv('').meanConfidence, null);
});

test('splitExerciseNumber: number prefixes, but not arithmetic', () => {
  assert.deepEqual(splitExerciseNumber('123. Решите уравнение 2x+6=14'), { number: '123', text: 'Решите уравнение 2x+6=14' });
  assert.deepEqual(splitExerciseNumber('№ 45а. Спишите предложения'), { number: '45а', text: 'Спишите предложения' });
  assert.deepEqual(splitExerciseNumber('Упражнение 17: Выпишите слова'), { number: '17', text: 'Выпишите слова' });
  assert.deepEqual(splitExerciseNumber('1.12. Найдите значение'), { number: '1.12', text: 'Найдите значение' });
  assert.equal(splitExerciseNumber('12 + 3 = ?').number, null);
  assert.equal(splitExerciseNumber('2.5 + 3').number, null);
  assert.equal(splitExerciseNumber('Решите 5. Это просто').number, null);
  assert.equal(splitExerciseNumber('123.').number, null, 'a bare number is not split from nothing');
});

test('guessSubject / guessGrade / guessTextbook: weak hints from the text', () => {
  assert.equal(guessSubject('Решите уравнение 2x + 6 = 14'), 'algebra');
  assert.equal(guessSubject('Найдите периметр треугольника со сторонами 3, 4 и 5'), 'geometry');
  assert.equal(guessSubject('Спишите предложения, вставьте пропущенные буквы. Подчеркните орфограммы.'), 'russian');
  assert.equal(guessSubject('Read the text and answer the questions about your family.'), 'english');
  assert.equal(guessSubject('Привет'), null);
  assert.equal(guessGrade('Алгебра. 7 класс. Упражнения'), 7);
  assert.equal(guessGrade('Глава 12 страница 3'), null);
  assert.equal(guessGrade('в 15 классе'), null);
  const hint = guessTextbook('Макарычев Ю. Н., Миндюк Н. Г. Алгебра', books, 'algebra');
  assert.ok(hint === null || /Макарычев/.test(hint));
  assert.equal(guessTextbook('Совершенно посторонний текст', books, null), null);
});

test('local solver ignores a trailing "выполните проверку"', () => {
  for (const t of ['Решите уравнение 2х + 6 = 14. Выполните проверку.', 'Решите уравнение 2x + 6 = 14 и выполните проверку.', 'Найдите корень уравнения 2x + 6 = 14 и проверьте ответ']) {
    const r = solveLocally(t);
    assert.ok(r.ok, t);
    if (r.ok) assert.equal(r.solution.answer, 'x = 4');
  }
});

const tessReady = createOcrService({ config: loadConfig({}), log: createLogger('silent'), providers: [], catalog: books }).tesseract().available;

test('ocr service: a photo of a task is read by Tesseract, number split off, hints filled', { skip: !tessReady && 'tesseract is not installed' }, async () => {
  const ocr = createOcrService({ config: loadConfig({}), log: createLogger('silent'), providers: [createLocalProvider()], catalog: books });
  const r = await ocr.run({ image: fixture('ocr-task.png'), mime: 'image/png', engine: 'auto', provider: null, model: null, subjectHint: null });
  assert.equal(r.provider, 'tesseract');
  assert.equal(r.exerciseNumber, '123');
  assert.match(r.text, /Решите уравнение/);
  assert.match(r.text, /6\s*=\s*14/);
  assert.equal(r.subject, 'algebra');
  assert.ok(r.hasFormulas);
  assert.notEqual(r.confidence, 'low');
  assert.ok(r.warnings.some((w) => w.includes('Формулы')));
  // …and the recognised text goes straight into the solver (Cyrillic "х" and the trailing check request included)
  const repos = createRepos(openDb(':memory:'));
  const engine = createEngine({ config: loadConfig({}), repos, log: createLogger('silent'), providers: [createLocalProvider()], getTextbook: () => undefined });
  const prefs: AiPrefs = { profile: 'school', detail: 3, length: 'medium', variants: 4, difficulty: 'auto', style: 'neutral', autoCheck: false, autoShort: true, showAlternatives: true, externalSearch: false, preferExact: false, userNote: '', provider: 'local', model: null, externalSources: [], searchEngine: 'yandex' };
  const out = await engine.solve({ text: r.text, subject: r.subject ?? 'algebra', grade: null, textbookId: null, exerciseNumber: r.exerciseNumber, origin: 'ocr', taskType: 'auto', prefs, contribute: false }, { owner: 'g:1' });
  assert.equal(out.result.answer, 'x = 4');
  assert.ok(out.result.variants.some((v) => v.kind === 'check'), 'the task asks for a check, so the check variant is present');

  const ru = await ocr.run({ image: fixture('ocr-russian.png'), mime: 'image/png', engine: 'tesseract', provider: null, model: null, subjectHint: null });
  assert.equal(ru.exerciseNumber, '45');
  assert.equal(ru.subject, 'russian');
  assert.match(ru.text, /Спишите предложения, вставьте пропущенные буквы/);
});

test('ocr service: bad input is refused with the right status', async () => {
  const ocr = createOcrService({ config: loadConfig({ MAX_IMAGE_BYTES: '20000' }), log: createLogger('silent'), providers: [], catalog: books });
  const base = { mime: 'image/png' as const, engine: 'auto' as const, provider: null, model: null, subjectHint: null };
  await assert.rejects(ocr.run({ ...base, image: Buffer.from('<html>not an image at all, sorry</html>') }), (e: unknown) => e instanceof ApiError && e.status === 415);
  await assert.rejects(ocr.run({ ...base, image: fixture('ocr-task.png') }), (e: unknown) => e instanceof ApiError && e.status === 413);
  const none = createOcrService({ config: loadConfig({ TESSERACT_PATH: '/nonexistent/tesseract' }), log: createLogger('silent'), providers: [], catalog: books });
  assert.equal(none.available(), false);
  await assert.rejects(none.run({ ...base, image: fixture('ocr-task.png') }), (e: unknown) => e instanceof ApiError && e.status === 503 && /вручную/.test(e.message));
});

test('ocr service: the model with vision is used when Tesseract is missing, and its answer is post-processed', async () => {
  const info: ProviderInfo = { id: 'v', name: 'V', available: true, reason: null, models: ['m'], defaultModel: 'm', capabilities: { vision: true, json: true, maxVariants: 4, offline: false, general: true } };
  const seen: unknown[] = [];
  const vision: AiProvider = {
    id: 'v', name: 'V', info: () => info,
    async solve() { throw new Error('unused'); },
    async ocr(input) {
      seen.push(input.mime, input.image.length);
      const raw: RawOcr = { text: '№ 8. Найдите периметр треугольника со сторонами 3, 4 и 5', exerciseNumber: null, subject: null, grade: 5, textbookHint: null, hasFormulas: false, confidence: 'medium', warnings: [], model: 'm' };
      return raw;
    },
  };
  const ocr = createOcrService({ config: loadConfig({ TESSERACT_PATH: '/nonexistent/tesseract' }), log: createLogger('silent'), providers: [vision], catalog: books });
  assert.equal(ocr.available(), true);
  const r = await ocr.run({ image: fixture('ocr-task.png'), mime: 'image/jpeg', engine: 'auto', provider: null, model: null, subjectHint: null });
  assert.equal(r.provider, 'v');
  assert.equal(r.exerciseNumber, '8');
  assert.equal(r.subject, 'geometry');
  assert.equal(r.grade, 5);
  assert.equal(seen[0], 'image/png', 'the mime type comes from the bytes, not from the request');
  await assert.rejects(ocr.run({ image: fixture('ocr-task.png'), mime: 'image/png', engine: 'vision', provider: 'other', model: null, subjectHint: null }), (e: unknown) => e instanceof ApiError && e.status === 503);
});
