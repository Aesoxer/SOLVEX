/**
 * Merges data/catalog/raw/*.json (research output, one file per batch) into data/textbooks.json:
 * cleans bookstore-style titles, validates every entry against the schema, removes duplicates,
 * checks that sources are not answer-key sites and sorts the result.
 *
 *   node scripts/build-catalog.ts
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { textbookSchema } from '../src/shared/schemas.ts';
import type { Textbook, TextbookLevel } from '../src/shared/types.ts';
import { SUBJECTS } from '../src/shared/subjects.ts';
import { forbiddenHost } from './catalog-rules.ts';

const ROOT = new URL('..', import.meta.url).pathname;
const RAW = join(ROOT, 'data/catalog/raw');
const OUT = join(ROOT, 'data/textbooks.json');

const L = '(?<![\\p{L}\\p{N}])';
const R = '(?![\\p{L}\\p{N}])';
const NOISE: RegExp[] = [
  /\(\s*CD\s*mp3\s*\)/giu,
  new RegExp(`${L}ФГОС${R}`, 'giu'),
  new RegExp(`${L}ФП${R}`, 'gu'),
  /В\s*\d+\s*-?\s*х?\s*частях\.?/giu,
  /Учебное\s+пособие(\s+с\s+приложением)?\.?/giu,
  /Учебник(\s+с\s+приложением)?\.?/giu,
  new RegExp(`${L}\\d{1,2}(\\s*[-–]\\s*\\d{1,2})?\\s*класс(ы|е)?${R}\\.?`, 'giu'),
];

function detectLevel(text: string): TextbookLevel | null {
  if (/базов\S*\s+и\s+углубл/i.test(text)) return null;
  if (/углубл/i.test(text)) return 'advanced';
  if (/базов/i.test(text)) return 'basic';
  return null;
}

function tidy(s: string): string {
  return s
    .replace(/\s+/g, ' ')
    .replace(/(^|\s)[.,;:]+(?=\s|$)/g, ' ')
    .replace(/^[\s.,;:–-]+|[\s.,;:–-]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanTitle(rawTitle: string, rawSubtitle: string | null): { title: string; subtitle: string | null; level: TextbookLevel | null } {
  let title = rawTitle.trim();
  let tail = rawSubtitle ?? '';
  const cut = /\.\s+(?=\d{1,2}\s*класс|Учебник|Учебное|Углубл|Базов)/i.exec(title);
  if (cut) {
    tail = `${title.slice(cut.index + 1)} ${tail}`;
    title = title.slice(0, cut.index);
  }
  const level = detectLevel(tail);
  let sub = tail;
  for (const re of NOISE) sub = sub.replace(re, ' ');
  sub = sub.replace(/(Базов\S*\s+и\s+углубл\S*|Базов\S*|Углубл\S*)\s+уровн\S*/gi, ' ');
  sub = tidy(sub);
  return { title: tidy(title), subtitle: sub ? sub : null, level };
}

function slug(s: string): string {
  const map: Record<string, string> = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };
  return s.toLowerCase().split('').map((c) => map[c] ?? c).join('').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

const files = readdirSync(RAW).filter((f) => f.endsWith('.json')).sort();
const accepted: Textbook[] = [];
const problems: string[] = [];
const seen = new Set<string>();
const usedIds = new Set<string>();

for (const file of files) {
  const raw: unknown = JSON.parse(readFileSync(join(RAW, file), 'utf8'));
  if (!Array.isArray(raw)) {
    problems.push(`${file}: not an array`);
    continue;
  }
  raw.forEach((entry, i) => {
    const where = `${file}#${i}`;
    const e = entry as Record<string, unknown>;
    const { title, subtitle, level } = cleanTitle(String(e.title ?? ''), (e.subtitle as string | null) ?? null);
    const candidate = {
      ...e,
      title,
      subtitle,
      level: (e.level as TextbookLevel | null) ?? level,
      grades: [...new Set((e.grades as number[]) ?? [])].sort((a, b) => a - b),
      authors: ((e.authors as string[]) ?? []).map((a) => a.trim()).filter(Boolean),
      publisher: e.publisher ? String(e.publisher).trim() : null,
      id: 'tmp-0000',
    };
    const parsed = textbookSchema.safeParse(candidate);
    if (!parsed.success) {
      problems.push(`${where}: ${parsed.error.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('; ')}`);
      return;
    }
    const book = parsed.data;
    const bad = book.sources.find((s) => forbiddenHost(s.url));
    if (bad) {
      problems.push(`${where}: source on a forbidden host (${bad.url})`);
      return;
    }
    const subj = SUBJECTS.find((s) => s.id === book.subject);
    if (subj && book.grades.some((g) => g < Math.max(1, subj.gradeFrom - 1) || g > subj.gradeTo)) {
      problems.push(`${where}: grade ${book.grades.join(',')} is outside the usual range for ${book.subject} (kept, please review)`);
    }
    if (book.authors.length === 0 && !book.publisher) {
      problems.push(`${where}: no authors and no publisher, the book cannot be identified, skipped`);
      return;
    }
    const key = [book.subject, book.grades.join('-'), foldKey(book.title), foldKey(book.authors[0] ?? ''), foldKey(book.subtitle ?? ''), foldKey(book.publisher ?? ''), book.level ?? ''].join('|');
    if (seen.has(key)) {
      problems.push(`${where}: duplicate of an earlier entry, skipped`);
      return;
    }
    seen.add(key);
    let id = String(e.id ?? '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
    if (!/^[a-z0-9][a-z0-9-]{2,80}$/.test(id)) id = slug(`${book.authors[0]?.split(' ')[0] ?? 'book'}-${book.subject}-${book.grades.join('-')}-${book.publisher ?? ''}`);
    let unique = id;
    for (let n = 2; usedIds.has(unique); n++) unique = `${id}-${n}`;
    usedIds.add(unique);
    accepted.push({ ...book, id: unique });
  });
}

function foldKey(s: string): string {
  return s.toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/g, '');
}

const subjectOrder = new Map<string, number>(SUBJECTS.map((s, i) => [s.id, i]));
accepted.sort(
  (a, b) =>
    (subjectOrder.get(a.subject) ?? 99) - (subjectOrder.get(b.subject) ?? 99) ||
    (a.grades[0] ?? 0) - (b.grades[0] ?? 0) ||
    a.title.localeCompare(b.title, 'ru') ||
    (a.authors[0] ?? '').localeCompare(b.authors[0] ?? '', 'ru'),
);

writeFileSync(OUT, `${JSON.stringify(accepted, null, 2)}\n`);
console.log(`catalog: ${accepted.length} textbooks from ${files.length} files -> data/textbooks.json`);
const bySubject = new Map<string, number>();
for (const b of accepted) bySubject.set(b.subject, (bySubject.get(b.subject) ?? 0) + 1);
console.log([...bySubject].map(([k, v]) => `${k}:${v}`).join('  '));
if (problems.length) {
  console.log(`\n${problems.length} note(s):`);
  for (const p of problems) console.log(' - ' + p);
}
