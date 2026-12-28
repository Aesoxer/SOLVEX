import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { loadNumbering } from '../src/server/main.ts';
import { buildExternalQuery } from '../src/shared/external.ts';
import { blocksOf, numberLabel, openGridFits, rangesFor } from '../src/shared/numbering.ts';
import { numberingFileSchema } from '../src/shared/schemas.ts';
import type { Textbook } from '../src/shared/types.ts';

const ROOT = new URL('..', import.meta.url).pathname;
const books = JSON.parse(readFileSync(`${ROOT}data/textbooks.json`, 'utf8')) as Textbook[];
const file = numberingFileSchema.parse(JSON.parse(readFileSync(`${ROOT}data/numbering.json`, 'utf8')));

test('data/numbering.json: every entry belongs to a textbook and its parts fit that textbook', () => {
  for (const [id, item] of Object.entries(file.items)) {
    const book = books.find((b) => b.id === id);
    assert.ok(book, `${id} is not in the catalog`);
    for (const r of item.ranges) if (r.part !== null) assert.ok(r.part <= (book.parts ?? 1), `${id}: part ${r.part} of ${book.parts}`);
    // chapters and plain ranges are not mixed, and no range is listed twice
    assert.equal(new Set(item.ranges.map((r) => r.chapter === null)).size, 1, id);
    assert.equal(new Set(item.ranges.map((r) => `${r.part}-${r.chapter}-${r.from}`)).size, item.ranges.length, id);
    // every part of a book in several volumes has numbers of its own, unless the source did not split them
    if (book.parts && item.ranges.some((r) => r.part !== null)) for (let p = 1; p <= book.parts; p++) assert.ok(rangesFor(item.ranges, p).length > 0, `${id}: part ${p} is empty`);
  }
  assert.equal(loadNumbering(`${ROOT}data/numbering.json`).size, Object.keys(file.items).length);
  assert.equal(loadNumbering(`${ROOT}data/no-such-file.json`).size, 0);
});

test('the grid: blocks end at the hundreds, chapters give «3.41», unsplit ranges show in every part', () => {
  assert.deepEqual(blocksOf(1, 250), [{ from: 1, to: 100 }, { from: 101, to: 200 }, { from: 201, to: 250 }]);
  assert.deepEqual(blocksOf(391, 410), [{ from: 391, to: 400 }, { from: 401, to: 410 }]);
  assert.equal(numberLabel(3, 41), '3.41');
  assert.equal(numberLabel(null, 41), '41');
  const vilenkin = file.items['math-5-vilenkin-prosv']!.ranges;
  assert.deepEqual(rangesFor(vilenkin, 2).map((r) => r.chapter), [5, 6, 7]);
  assert.equal(rangesFor([{ part: null, chapter: null, from: 1, to: 9 }], 2).length, 1);
});

test('an unverified grid is offered only where numbers run through the book', () => {
  const b = (subject: Textbook['subject'], ...grades: number[]) => ({ subject, grades });
  assert.ok(openGridFits(b('algebra', 8)));
  assert.ok(openGridFits(b('math', 5)));
  assert.ok(!openGridFits(b('math', 2)), 'primary maths numbers start anew on every page');
  assert.ok(openGridFits(b('russian', 3)));
  assert.ok(!openGridFits(b('history', 6)));
});

test('the site search names the volume of a textbook', () => {
  const q = buildExternalQuery({ text: '', subject: 'math', grade: 5, textbook: { title: 'Математика', authors: ['Виленкин Н. Я.'] }, exerciseNumber: '5.12', part: 2 });
  assert.equal(q, 'Математика Виленкин 5 класс часть 2 номер 5.12');
});
