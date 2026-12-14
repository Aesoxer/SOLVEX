import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Textbook } from '../src/shared/types.ts';
import { openDb } from '../src/server/db.ts';
import { importExercises, parseExerciseFile } from '../src/server/exerciseImport.ts';
import { createRepos } from '../src/server/repo.ts';

const ROOT = new URL('..', import.meta.url).pathname;
const catalog = JSON.parse(readFileSync(`${ROOT}data/textbooks.json`, 'utf8')) as Textbook[];
const single = catalog.find((b) => b.grades.length === 1) as Textbook;
const multi = catalog.find((b) => b.grades.length > 1);

test('parseExerciseFile: JSON array, subject and grade come from the catalog', () => {
  const { rows, problems } = parseExerciseFile(JSON.stringify([{ textbookId: single.id, number: '№ 12', text: 'Найди значение выражения 2 + 2' }]), catalog);
  assert.deepEqual(problems, []);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.subject, single.subject);
  assert.equal(rows[0]?.grade, single.grades[0]);
  assert.equal(rows[0]?.verified, false);
});

test('parseExerciseFile: JSON Lines work and the --verified default applies only where a row says nothing', () => {
  const lines = [
    JSON.stringify({ textbookId: single.id, number: '1', text: 'Первое задание' }),
    '',
    JSON.stringify({ textbookId: single.id, number: '2', text: 'Второе задание', verified: false }),
  ].join('\n');
  const { rows } = parseExerciseFile(lines, catalog, { verified: true });
  assert.deepEqual(rows.map((r) => r.verified), [true, false]);
});

test('parseExerciseFile: reports what is wrong and keeps the rest', () => {
  const bad = [
    { textbookId: 'no-such-book', number: '1', text: 'Какое-то задание' },
    { textbookId: single.id, number: '', text: 'Без номера' },
    { textbookId: single.id, number: '7', text: 'abc' },
    { textbookId: single.id, number: '8', text: 'x'.repeat(50), grade: 11 === single.grades[0] ? 2 : 11 },
    { textbookId: single.id, number: '###', text: 'Номер без букв и цифр' },
    { textbookId: single.id, number: '9', text: 'Это нормальное задание' },
    { textbookId: single.id, number: '9', text: '  это   нормальное задание ' },
  ];
  const { rows, problems, duplicates } = parseExerciseFile(JSON.stringify(bad), catalog);
  assert.equal(rows.length, 1);
  assert.equal(duplicates, 1);
  assert.equal(problems.length, 5);
  assert.match(problems.join('\n'), /unknown textbookId/);
  assert.match(problems.join('\n'), /not one of the textbook's grades/);
});

test('parseExerciseFile: a textbook for several grades needs the grade or leaves it empty', () => {
  if (!multi) return;
  const { rows } = parseExerciseFile(JSON.stringify([{ textbookId: multi.id, number: '1', text: 'Задание без класса' }, { textbookId: multi.id, number: '2', text: 'Задание с классом', grade: multi.grades[1] }]), catalog);
  assert.equal(rows[0]?.grade, null);
  assert.equal(rows[1]?.grade, multi.grades[1]);
});

test('parseExerciseFile: broken JSON is a problem, not a crash', () => {
  assert.match(parseExerciseFile('[{"a":', catalog).problems[0] ?? '', /not valid JSON/);
  assert.equal(parseExerciseFile('{"a":1}\nnot json', catalog).problems.length, 2);
});

test('importExercises: the exact task is found by textbook and number; a second run adds nothing', () => {
  const repos = createRepos(openDb(':memory:'));
  const { rows } = parseExerciseFile(JSON.stringify([{ textbookId: single.id, number: 'упр. 245', text: 'Спишите, вставляя пропущенные буквы.', verified: true }]), catalog);
  assert.deepEqual(importExercises(repos, rows), { created: 1, alreadyThere: 0 });
  assert.deepEqual(importExercises(repos, rows), { created: 0, alreadyThere: 1 });
  const found = repos.exercises.byNumber(single.id, '245');
  assert.equal(found.length, 1);
  assert.equal(found[0]?.source, 'import');
  assert.equal(found[0]?.verified, true);
  assert.equal(found[0]?.confirmations, 1);
});

test('scripts/import-exercises.ts: dry run writes nothing, a real run fills the chosen database', () => {
  const dir = mkdtempSync(join(tmpdir(), 'solvex-imp-'));
  const file = join(dir, 'ex.json');
  const dbFile = join(dir, 'test.sqlite');
  writeFileSync(file, JSON.stringify([{ textbookId: single.id, number: '5', text: 'Вычисли значение выражения 7 · 8' }]));
  const run = (...a: string[]) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'scripts/import-exercises.ts', file, '--db', dbFile, ...a], { cwd: ROOT, encoding: 'utf8' });
  const dry = run('--dry-run');
  assert.equal(dry.status, 0, dry.stdout + dry.stderr);
  assert.match(dry.stdout, /nothing was written/);
  const real = run();
  assert.equal(real.status, 0, real.stdout + real.stderr);
  assert.match(real.stdout, /1 added/);
  const again = run();
  assert.match(again.stdout, /0 added, 1 were already there/);
  const db = openDb(dbFile);
  assert.equal(createRepos(db).exercises.byNumber(single.id, '5').length, 1);
  db.close();
  assert.equal(spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'scripts/import-exercises.ts'], { cwd: ROOT, encoding: 'utf8' }).status, 2);
});
