import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { textbookSchema } from '../src/shared/schemas.ts';
import { cyrillicShare, forbiddenHost, isbnChecksumOk, TITLE_NOISE } from '../scripts/catalog-rules.ts';

const ROOT = new URL('..', import.meta.url).pathname;

test('isbnChecksumOk: ISBN-13 and ISBN-10 check digits', () => {
  assert.equal(isbnChecksumOk('978-5-09-113566-4'), true);
  assert.equal(isbnChecksumOk('9785091135664'), true);
  assert.equal(isbnChecksumOk('978-5-09-113566-5'), false); // one digit off
  assert.equal(isbnChecksumOk('0-306-40615-2'), true); // ISBN-10
  assert.equal(isbnChecksumOk('0-306-40615-3'), false);
  assert.equal(isbnChecksumOk('080442957X'), true); // X as the check digit
  assert.equal(isbnChecksumOk('not an isbn'), false);
  assert.equal(isbnChecksumOk(''), false);
});

test('cyrillicShare tells Russian notes from English ones', () => {
  assert.ok(cyrillicShare('ISBN не указан: на странице несколько номеров.') > 0.8);
  assert.ok(cyrillicShare('Only part 1 was retrieved; ISBN unknown.') < 0.1);
  assert.equal(cyrillicShare('978-5-09-113566-4'), 1); // no letters at all: nothing to complain about
});

test('forbiddenHost: answer-key sites are rejected, bookstores and publishers are not', () => {
  assert.equal(forbiddenHost('https://gdz.ru/class-7/algebra/'), true);
  assert.equal(forbiddenHost('https://www.reshak.ru/x'), true);
  assert.equal(forbiddenHost('https://spishy.ru/x'), true);
  assert.equal(forbiddenHost('https://www.labirint.ru/books/810045/'), false);
  assert.equal(forbiddenHost('https://prosv.ru/'), false);
  assert.equal(forbiddenHost('nonsense'), false);
});

test('TITLE_NOISE spots a bookstore headline but not a plain title', () => {
  assert.ok(TITLE_NOISE.test('Русский язык. 2 класс. Учебник. В 2 частях'));
  assert.ok(TITLE_NOISE.test('Алгебра ФГОС'));
  assert.ok(!TITLE_NOISE.test('Русский язык'));
  assert.ok(!TITLE_NOISE.test('Информатика и ИКТ'));
});

test('the shipped catalog: every entry passes the schema and has at least one https source', () => {
  const list = JSON.parse(readFileSync(`${ROOT}data/textbooks.json`, 'utf8')) as unknown[];
  assert.ok(list.length >= 50);
  for (const entry of list) {
    const r = textbookSchema.safeParse(entry);
    assert.ok(r.success, `${(entry as { id?: string }).id}: ${r.success ? '' : r.error.issues[0]?.message}`);
    assert.ok(r.data.sources.every((s) => s.url.startsWith('https://')));
  }
});

const run = (...args: string[]) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'scripts/check-catalog.ts', ...args], { cwd: ROOT, encoding: 'utf8' });

test('scripts/check-catalog.ts --strict passes on the shipped catalog', () => {
  const ok = run('--strict');
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /all checks passed/);
});

test('scripts/check-catalog.ts fails on a broken catalog and says what is wrong', () => {
  const good = (JSON.parse(readFileSync(`${ROOT}data/textbooks.json`, 'utf8')) as Array<Record<string, unknown>>)[0] as Record<string, unknown>;
  const broken = [
    { ...good, id: 'dup-id-1', isbn: '978-5-09-113566-5', notes: 'Only part 1 was retrieved.' }, // wrong check digit + English note
    { ...good, id: 'dup-id-1', title: 'Математика. 1 класс. Учебник', authors: ['Другой А. А.'], sources: [{ title: 'answers', url: 'https://gdz.ru/x/' }] }, // same id, bookstore headline, answer-key source
  ];
  const file = join(mkdtempSync(join(tmpdir(), 'solvex-cat-')), 'broken.json');
  writeFileSync(file, JSON.stringify(broken));
  const r = run('--file', file);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  for (const re of [/wrong check digit/, /must be written in Russian/, /id is used twice/, /bookstore headline/, /ready-made answers/]) assert.match(r.stderr, re);
});

test('scripts/check-catalog.ts reports an unreadable file instead of crashing', () => {
  const r = run('--file', '/nonexistent/catalog.json');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /cannot be read/);
});
