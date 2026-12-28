/**
 * Re-checks the finished catalog (data/textbooks.json) without touching the network.
 *
 *   node scripts/check-catalog.ts            errors → exit code 1, warnings are only printed
 *   node scripts/check-catalog.ts --strict   warnings count as errors too
 *   node scripts/check-catalog.ts --table    + prints which grades each subject covers
 *   node scripts/check-catalog.ts --file x.json   checks another file (used by the tests)
 *
 * What it guards: every entry has the right shape and at least one https source, no source is an answer-key
 * site, ids are unique, no entry is listed twice, an ISBN (when given) has a valid check digit, the title is the
 * bare name from the cover (not a bookstore headline) and the notes are written in Russian. What it cannot do is
 * prove that a fact is true: that is why every entry carries the address of the page it was read from, and why
 * a field that no page confirmed is null.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { textbookSchema } from '../src/shared/schemas.ts';
import { SUBJECTS } from '../src/shared/subjects.ts';
import type { Textbook } from '../src/shared/types.ts';
import { cyrillicShare, forbiddenHost, isbnChecksumOk, TITLE_NOISE } from './catalog-rules.ts';

const ROOT = new URL('..', import.meta.url).pathname;
const fileArg = process.argv.indexOf('--file');
const FILE = fileArg > 0 && process.argv[fileArg + 1] ? resolve(process.argv[fileArg + 1] as string) : join(ROOT, 'data/textbooks.json');
const strict = process.argv.includes('--strict');
const table = process.argv.includes('--table');

const errors: string[] = [];
const warnings: string[] = [];
const fail = (id: string, msg: string): void => void errors.push(`${id}: ${msg}`);
const warn = (id: string, msg: string): void => void warnings.push(`${id}: ${msg}`);

let rawList: unknown;
try {
  const raw: unknown = JSON.parse(readFileSync(FILE, 'utf8'));
  rawList = Array.isArray(raw) ? raw : (raw as { textbooks?: unknown }).textbooks;
} catch (e) {
  console.error(`${FILE}: cannot be read — ${(e as Error).message}`);
  process.exit(1);
}
if (!Array.isArray(rawList) || rawList.length === 0) {
  console.error(`${FILE}: expected a non-empty array of textbooks`);
  process.exit(1);
}

const books: Textbook[] = [];
rawList.forEach((entry, i) => {
  const parsed = textbookSchema.safeParse(entry);
  const label = typeof (entry as { id?: unknown })?.id === 'string' ? (entry as { id: string }).id : `#${i}`;
  if (!parsed.success) {
    for (const issue of parsed.error.issues.slice(0, 3)) fail(label, `${issue.path.join('.') || '(entry)'}: ${issue.message}`);
    return;
  }
  books.push(parsed.data as Textbook);
});

const foldKey = (s: string): string => s.toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/g, '');
const ids = new Set<string>();
const keys = new Map<string, string>();

for (const b of books) {
  if (ids.has(b.id)) fail(b.id, 'id is used twice');
  ids.add(b.id);

  for (const s of b.sources) {
    if (!s.url.startsWith('https://')) fail(b.id, `source is not https: ${s.url}`);
    if (forbiddenHost(s.url)) fail(b.id, `source is a site with ready-made answers: ${s.url}`);
  }
  if (new Set(b.sources.map((s) => s.url)).size !== b.sources.length) warn(b.id, 'the same source address is listed twice');

  if (b.authors.length === 0 && !b.publisher) fail(b.id, 'neither authors nor publisher: the book cannot be identified');
  if (b.authors.length === 0) warn(b.id, 'no authors listed (fine for a team-authored book, but the notes should say so)');
  if (b.authors.some((a) => !/\p{L}/u.test(a) || /\bи др\b/i.test(a))) warn(b.id, `an author looks incomplete: ${b.authors.join('; ')}`);

  if (TITLE_NOISE.test(b.title)) fail(b.id, `title carries a bookstore headline instead of the bare name: “${b.title}”`);
  if (b.subtitle && TITLE_NOISE.test(b.subtitle)) warn(b.id, `subtitle carries a bookstore headline: “${b.subtitle}”`);

  if (b.isbn !== null) {
    if (!isbnChecksumOk(b.isbn)) fail(b.id, `ISBN ${b.isbn} has a wrong check digit (a typo on the source page or in the catalog: set it to null rather than guess)`);
  }
  if (b.year !== null && (b.year < 1990 || b.year > new Date().getFullYear() + 1)) warn(b.id, `year ${b.year} looks implausible for a school textbook`);

  const subject = SUBJECTS.find((s) => s.id === b.subject);
  if (subject && b.grades.some((g) => g < Math.max(1, subject.gradeFrom - 1) || g > subject.gradeTo)) warn(b.id, `grade ${b.grades.join(',')} is outside the usual range for «${subject.name}»`);
  if (b.grades.some((g, i) => i > 0 && g <= (b.grades[i - 1] as number))) fail(b.id, 'grades must be sorted and unique');

  if (b.notes !== null) {
    if (b.notes.trim() === '') fail(b.id, 'notes is an empty string (use null when there is nothing to say)');
    else if (cyrillicShare(b.notes) < 0.6) fail(b.id, `notes must be written in Russian: “${b.notes.slice(0, 70)}…”`);
  }

  const key = [b.subject, b.grades.join('-'), foldKey(b.title), foldKey(b.authors[0] ?? ''), foldKey(b.subtitle ?? ''), foldKey(b.publisher ?? ''), b.level ?? ''].join('|');
  const twin = keys.get(key);
  if (twin) fail(b.id, `looks like a duplicate of ${twin}`);
  else keys.set(key, b.id);
}

// ── report ──────────────────────────────────────────────────────────────────
const n = books.length;
const count = (f: (b: Textbook) => boolean): number => books.filter(f).length;
console.log(`catalog: ${n} textbooks in ${FILE.replace(ROOT, '')}`);
console.log(`  with ISBN: ${count((b) => b.isbn !== null)} · with year: ${count((b) => b.year !== null)} · series: ${count((b) => b.series !== null)} · level stated: ${count((b) => b.level !== null)} · confirmed in the federal list: ${count((b) => b.inFederalList === true)} · with notes: ${count((b) => b.notes !== null)}`);
console.log(`  (a missing value means “no retrieved page confirmed it”, never “invented”: ISBN is unknown for ${n - count((b) => b.isbn !== null)} books)`);

const grades = Array.from({ length: 11 }, (_, i) => i + 1);
const gradesCovered = grades.filter((g) => books.some((b) => b.grades.includes(g)));
const subjectsCovered = SUBJECTS.filter((s) => books.some((b) => b.subject === s.id));
console.log(`  grades with at least one textbook: ${gradesCovered.join(', ')} (${gradesCovered.length}/11) · subjects: ${subjectsCovered.length}/${SUBJECTS.length}`);
for (const g of grades) if (!gradesCovered.includes(g)) warn(`grade ${g}`, 'no textbook in the catalog');
for (const s of SUBJECTS) if (!subjectsCovered.includes(s)) warn(`subject ${s.id}`, 'no textbook in the catalog');

if (table) {
  console.log('\n          ' + grades.map((g) => String(g).padStart(3)).join(''));
  for (const s of SUBJECTS) {
    const row = grades.map((g) => {
      const c = books.filter((b) => b.subject === s.id && b.grades.includes(g)).length;
      return (c ? String(c) : '·').padStart(3);
    });
    console.log(`${s.id.padEnd(10)}${row.join('')}`);
  }
}

if (warnings.length) {
  console.log(`\n${warnings.length} warning(s):`);
  for (const w of warnings) console.log(`  ! ${w}`);
}
if (errors.length) {
  console.error(`\n${errors.length} error(s):`);
  for (const e of errors) console.error(`  ✗ ${e}`);
}
if (errors.length || (strict && warnings.length)) process.exit(1);
console.log(errors.length === 0 && warnings.length === 0 ? '\nall checks passed' : '\nno errors');
