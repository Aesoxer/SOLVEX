import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import katex from 'katex';
import { loadConfig } from '../src/server/config.ts';
import { createLogger } from '../src/server/logger.ts';
import { buildContext } from '../src/server/main.ts';
import { loadTheory } from '../src/server/theory.ts';
import { PROVABLE_KINDS, buildTheoryIndex, checkTheory, texFragments, theoryFileSchema } from '../src/shared/theory.ts';
import type { TheorySet } from '../src/shared/theory.ts';

const ROOT = new URL('..', import.meta.url).pathname;
const DIR = join(ROOT, 'data/theory');

const set = (over: Partial<TheorySet> = {}): TheorySet => ({
  subject: 'geometry',
  grade: 7,
  topics: [
    {
      id: 't-one',
      title: 'Треугольники',
      items: [
        { id: 'def-triangle', kind: 'definition', title: 'Треугольник', text: 'Фигура из трёх точек и трёх отрезков.', keywords: ['вершина'] },
        { id: 'th-sum', kind: 'theorem', title: 'Сумма углов треугольника', text: 'Сумма углов треугольника равна $180^\\circ$.', proof: ['Проведём прямую через вершину параллельно основанию.'] },
      ],
    },
  ],
  ...over,
});

const ok = () => null;

// ── schema ────────────────────────────────────────────────────────────────────

test('theoryFileSchema accepts a well-formed file and rejects strangers, bad ids and thin items', () => {
  assert.ok(theoryFileSchema.safeParse(set()).success);
  assert.ok(!theoryFileSchema.safeParse({ ...set(), extra: 1 }).success, 'unknown top-level key');
  const badId = set();
  badId.topics[0]!.items[0]!.id = 'Не латиница';
  assert.ok(!theoryFileSchema.safeParse(badId).success);
  const noText = set();
  (noText.topics[0]!.items[0] as { text: string }).text = '';
  assert.ok(!theoryFileSchema.safeParse(noText).success);
  assert.ok(!theoryFileSchema.safeParse({ ...set(), subject: 'physics' }).success, 'only geometry and algebra');
  assert.ok(!theoryFileSchema.safeParse({ ...set(), grade: 3 }).success);
  assert.ok(!theoryFileSchema.safeParse({ ...set(), topics: [] }).success);
});

// ── index and search ───────────────────────────────────────────────────────────

test('buildTheoryIndex: summaries, lookup and duplicate detection', () => {
  const idx = buildTheoryIndex([set(), set({ subject: 'algebra', grade: 8, topics: [{ id: 't-two', title: 'Корни', items: [{ id: 'def-root', kind: 'definition', title: 'Корень', text: 'Число, квадрат которого равен данному.' }] }] })]);
  assert.deepEqual(idx.summaries, [
    { subject: 'geometry', grade: 7, topics: 1, items: 2, proofs: 1 },
    { subject: 'algebra', grade: 8, topics: 1, items: 1, proofs: 0 },
  ]);
  assert.equal(idx.get('geometry', 7)?.topics[0]?.id, 't-one');
  assert.equal(idx.get('geometry', 9), undefined);
  assert.throws(() => buildTheoryIndex([set(), set()]), /дважды/);
  const dupItem = set({ subject: 'algebra', grade: 7 });
  assert.throws(() => buildTheoryIndex([set(), dupItem]), /встречается дважды/);
  assert.deepEqual(buildTheoryIndex([]).summaries, []);
  assert.deepEqual(buildTheoryIndex([]).search('что угодно'), { items: [], total: 0 });
});

test('search: stems, ranking, AND semantics, filters, wrong keyboard layout', () => {
  const idx = loadTheory(DIR);
  const top = (q: string, o: Parameters<typeof idx.search>[1] = {}) => idx.search(q, o).items[0];

  assert.equal(top('теорема пифагора')?.id.includes('pythag'), true, 'Pythagoras is found by name');
  assert.ok(idx.search('треугольника').total > 5, 'an inflected form still matches');
  assert.equal(top('Виета')?.subject, 'algebra');
  assert.ok(idx.search('виета').items.some((h) => h.id === 'a8-th-vieta'));
  assert.ok(idx.search('прогрессия').items.some((h) => h.subject === 'algebra' && h.grade === 9));

  // every word must be found: a nonsense word cancels the result
  assert.equal(idx.search('пифагора абракадабра').total, 0);
  assert.deepEqual(idx.search('').items, []);
  assert.deepEqual(idx.search('я').items, []);

  // filters and limit
  assert.ok(idx.search('треугольник', { subject: 'algebra' }).total === 0 || idx.search('треугольник', { subject: 'algebra' }).items.every((h) => h.subject === 'algebra'));
  assert.ok(idx.search('треугольник', { subject: 'geometry', grade: 8 }).items.every((h) => h.subject === 'geometry' && h.grade === 8));
  assert.equal(idx.search('треугольник', { limit: 3 }).items.length, 3);
  assert.ok(idx.search('треугольник', { limit: 3 }).total > 3, 'total counts everything, not only the page');

  // "ntjhtvf" is "теорема" typed in the English layout
  assert.ok(idx.search('ntjhtvf').total > 10);
});

// ── content checks ─────────────────────────────────────────────────────────────

test('checkTheory finds what a human would otherwise have to spot', () => {
  assert.deepEqual(checkTheory([set()], ok), []);

  const noProof = set();
  delete (noProof.topics[0]!.items[1] as { proof?: string[] }).proof;
  assert.match(checkTheory([noProof], ok).join('\n'), /без доказательства/);

  const noteOnly = set();
  const th = noteOnly.topics[0]!.items[1]!;
  delete th.proof;
  th.proofNote = 'Доказательство выходит за рамки школьного курса.';
  assert.deepEqual(checkTheory([noteOnly], ok), [], 'an honest note is accepted instead of a proof');

  const both = set();
  both.topics[0]!.items[1]!.proofNote = 'И доказательство, и пометка — нельзя.';
  assert.match(checkTheory([both], ok).join('\n'), /proof, и proofNote/);

  const odd = set();
  odd.topics[0]!.items[0]!.text = 'Цена в $ за штуку и ещё $x$';
  assert.match(checkTheory([odd], ok).join('\n'), /нечётное число/);

  const draft = set();
  draft.topics[0]!.items[0]!.text = 'TODO дописать определение';
  assert.match(checkTheory([draft], ok).join('\n'), /черновой маркер/);

  const bad = checkTheory([set()], (tex) => (tex.includes('180') ? 'Undefined control sequence' : null));
  assert.equal(bad.length, 1);
  assert.match(bad[0] as string, /формула «180\^\\circ»/);

  // kinds that need a proof are exactly the theorem-like ones
  assert.ok(PROVABLE_KINDS.includes('theorem') && PROVABLE_KINDS.includes('formula') && !PROVABLE_KINDS.includes('definition') && !PROVABLE_KINDS.includes('axiom'));
});

test('texFragments pulls out inline and display formulas', () => {
  assert.deepEqual(texFragments('Пусть $a > 0$, тогда\n$$a^2 > 0$$\nи $b$.'), ['a^2 > 0', 'a > 0', 'b']);
  assert.deepEqual(texFragments('без формул'), []);
});

// ── the shipped material ───────────────────────────────────────────────────────

test('shipped theory: every file passes the schema, ids are unique, every formula renders in KaTeX', () => {
  const files = readdirSync(DIR).filter((f) => f.endsWith('.json'));
  assert.ok(files.length >= 6, 'geometry and algebra for grades 7–9 at least');
  const sets: TheorySet[] = [];
  for (const f of files) {
    const parsed = theoryFileSchema.safeParse(JSON.parse(readFileSync(join(DIR, f), 'utf8')));
    assert.ok(parsed.success, `${f}: ${parsed.success ? '' : parsed.error.issues[0]?.path.join('.') + ' — ' + parsed.error.issues[0]?.message}`);
    sets.push(parsed.data as TheorySet);
    assert.equal(f, `${parsed.data.subject}-${parsed.data.grade}.json`, 'the file name says what is inside');
  }
  assert.doesNotThrow(() => buildTheoryIndex(sets));

  const warnings: string[] = [];
  const render = (tex: string): string | null => {
    warnings.length = 0;
    try {
      katex.renderToString(tex, { throwOnError: true, trust: false, maxSize: 30, maxExpand: 500, strict: (c: string, m: string) => (warnings.push(`${c}: ${m}`), 'ignore') });
    } catch (e) {
      return (e as Error).message;
    }
    return warnings.length ? warnings.join('; ') : null;
  };
  assert.deepEqual(checkTheory(sets, render), []);

  const total = sets.reduce((n, s) => n + s.topics.reduce((m, t) => m + t.items.length, 0), 0);
  const proofs = sets.reduce((n, s) => n + s.topics.reduce((m, t) => m + t.items.filter((i) => i.proof?.length).length, 0), 0);
  assert.ok(total >= 140, `records: ${total}`);
  assert.ok(proofs >= 100, `proofs: ${proofs}`);
});

test('shipped theory: no text copies a textbook (the notice in the UI promises "своими словами")', () => {
  // the material is written for this project; a pasted textbook page would carry a publisher line or an exercise number
  for (const f of readdirSync(DIR).filter((x) => x.endsWith('.json'))) {
    const raw = readFileSync(join(DIR, f), 'utf8');
    assert.ok(!/©|издательств|Атанасян|Мерзляк|Макарычев|Погорелов|Мордкович|Просвещени|Дрофа|Вентана/i.test(raw), `${f}: names a textbook or a publisher`);
  }
});

test('scripts/check-theory.ts passes on the shipped material', () => {
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'scripts/check-theory.ts'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /ошибок нет/);
});

// ── loader ─────────────────────────────────────────────────────────────────────

test('loadTheory: a missing directory is "no theory yet", a broken file names itself', () => {
  assert.deepEqual(loadTheory(join(tmpdir(), 'solvex-no-such-dir')).summaries, []);

  const dir = mkdtempSync(join(tmpdir(), 'solvex-theory-'));
  writeFileSync(join(dir, 'geometry-7.json'), JSON.stringify(set()));
  assert.equal(loadTheory(dir).summaries.length, 1);

  writeFileSync(join(dir, 'algebra-7.json'), '{ not json');
  assert.throws(() => loadTheory(dir), /algebra-7\.json: файл не читается как JSON/);

  writeFileSync(join(dir, 'algebra-7.json'), JSON.stringify({ subject: 'algebra', grade: 7, topics: [{ id: 'x', title: 'Тема', items: [{ id: 'bad id', kind: 'definition', title: 'Заголовок', text: 'Какой-то текст.' }] }] }));
  assert.throws(() => loadTheory(dir), /algebra-7\.json: topics\.0\.items\.0\.id/);
});

// ── HTTP API ───────────────────────────────────────────────────────────────────

const web = mkdtempSync(join(tmpdir(), 'solvex-web-'));
mkdirSync(join(web, 'assets'));
writeFileSync(join(web, 'index.html'), '<!doctype html><title>SOLVEX</title><div id="root"></div>');

async function boot(theoryDir?: string) {
  const config = loadConfig({}, { dbPath: ':memory:', logLevel: 'silent', webDir: web, ...(theoryDir ? { theoryDir } : {}) });
  const ctx = buildContext(config, { log: createLogger('silent') });
  const server = createServer((rq, rs) => ctx.app.handle(rq, rs));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  after(async () => {
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
    ctx.close();
  });
  return {
    get: async (p: string) => {
      const res = await fetch(base + p, { headers: { 'x-requested-with': 'solvex' } });
      const text = await res.text();
      let json: any = null;
      try {
        json = JSON.parse(text);
      } catch {
        json = text;
      }
      return { status: res.status, json, headers: res.headers };
    },
  };
}

test('API: /api/theory lists the sets, /api/theory/:subject/:grade returns one with its proofs', async () => {
  const h = await boot();
  const list = await h.get('/api/theory');
  assert.equal(list.status, 200);
  const sets = list.json.sets as Array<{ subject: string; grade: number; items: number; proofs: number }>;
  assert.ok(sets.some((s) => s.subject === 'geometry' && s.grade === 8));
  assert.ok(sets.some((s) => s.subject === 'algebra' && s.grade === 9));
  assert.ok(sets.every((s) => s.items > 0 && s.proofs > 0));

  const g8 = await h.get('/api/theory/geometry/8');
  assert.equal(g8.status, 200);
  assert.equal(g8.json.subject, 'geometry');
  assert.equal(g8.json.grade, 8);
  const pyth = (g8.json.topics as TheorySet['topics']).flatMap((t) => t.items).find((i) => /Пифагора/.test(i.title) && i.kind === 'theorem');
  assert.ok(pyth, 'the Pythagorean theorem is in grade 8');
  assert.ok((pyth.proof?.length ?? 0) >= 2, 'with a proof');
  assert.match(g8.headers.get('cache-control') ?? '', /./);

  assert.equal((await h.get('/api/theory/geometry/3')).status, 404);
  assert.equal((await h.get('/api/theory/physics/8')).status, 404);
  assert.equal((await h.get('/api/theory/geometry/abc')).status, 404);
});

test('API: /api/theory/search validates input and filters', async () => {
  const h = await boot();
  const found = await h.get('/api/theory/search?q=' + encodeURIComponent('Виета'));
  assert.equal(found.status, 200);
  assert.ok(found.json.total >= 2);
  assert.ok(found.json.items.every((x: { subject: string }) => x.subject === 'algebra'));

  const onlyG = await h.get('/api/theory/search?q=' + encodeURIComponent('треугольник') + '&subject=geometry&grade=7&limit=5');
  assert.equal(onlyG.status, 200);
  assert.ok(onlyG.json.items.length <= 5);
  assert.ok(onlyG.json.items.every((x: { grade: number }) => x.grade === 7));

  assert.equal((await h.get('/api/theory/search')).status, 400, 'q is required');
  assert.equal((await h.get('/api/theory/search?q=x&subject=chemistry')).status, 400);
  assert.deepEqual((await h.get('/api/theory/search?q=' + encodeURIComponent('абракадабра'))).json, { items: [], total: 0 });
});

test('API: an empty theory directory gives an empty list, not an error', async () => {
  const empty = mkdtempSync(join(tmpdir(), 'solvex-theory-empty-'));
  const h = await boot(empty);
  assert.deepEqual((await h.get('/api/theory')).json, { sets: [] });
  assert.equal((await h.get('/api/theory/geometry/7')).status, 404);
});
