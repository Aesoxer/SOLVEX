import type { SubjectId, Textbook, TextbookLevel } from './types.ts';
import { SUBJECTS } from './subjects.ts';
import { fixKeyboardLayout, foldCase, hasCyrillic, hasLatin, latinToCyrillic, levenshtein, tokenize } from './normalize.ts';

export interface CatalogFilters {
  subjects?: SubjectId[];
  grade?: number | null;
  author?: string | null;
  publisher?: string | null;
  yearFrom?: number | null;
  yearTo?: number | null;
  /** When a year range is set, books with an unknown year are hidden unless this is true */
  includeUnknownYear?: boolean;
  level?: TextbookLevel | null;
}

export type CatalogSort = 'relevance' | 'title' | 'grade' | 'year-desc' | 'year-asc' | 'publisher';

export interface CatalogQuery {
  q?: string;
  filters?: CatalogFilters;
  sort?: CatalogSort;
  page?: number;
  pageSize?: number;
}

export interface Facet {
  value: string;
  label: string;
  count: number;
}

export interface CatalogFacets {
  subjects: Facet[];
  grades: Facet[];
  publishers: Facet[];
  authors: Facet[];
  years: Facet[];
}

export interface CatalogPage {
  items: Textbook[];
  total: number;
  page: number;
  pages: number;
  pageSize: number;
  facets: CatalogFacets;
  /** Set when the query returned nothing as typed and a transliterated / re-keyed version did */
  correctedQuery: string | null;
}

interface IndexedBook {
  book: Textbook;
  order: number;
  title: string[];
  subject: string[];
  authors: string[];
  publisher: string[];
  series: string[];
  isbn: string;
  foldedAuthors: string[];
  foldedPublisher: string;
}

export interface CatalogIndex {
  books: IndexedBook[];
  byId: Map<string, Textbook>;
  subjectOrder: Map<SubjectId, number>;
}

export function buildCatalogIndex(books: readonly Textbook[]): CatalogIndex {
  const subjectWords = new Map<SubjectId, string[]>();
  const subjectOrder = new Map<SubjectId, number>();
  SUBJECTS.forEach((s, i) => {
    subjectOrder.set(s.id, i);
    subjectWords.set(s.id, [...tokenize(s.name), ...s.aliases.flatMap(tokenize)]);
  });
  const indexed: IndexedBook[] = books.map((book, order) => ({
    book,
    order,
    title: tokenize(`${book.title} ${book.subtitle ?? ''}`),
    subject: subjectWords.get(book.subject) ?? [],
    authors: book.authors.flatMap(tokenize),
    publisher: tokenize(book.publisher ?? ''),
    series: tokenize(book.series ?? ''),
    isbn: (book.isbn ?? '').replace(/\D/g, ''),
    foldedAuthors: book.authors.map(foldCase),
    foldedPublisher: foldCase(book.publisher ?? ''),
  }));
  return { books: indexed, byId: new Map(books.map((b) => [b.id, b])), subjectOrder };
}

export function getTextbook(index: CatalogIndex, id: string): Textbook | undefined {
  return index.byId.get(id);
}

const STOP = new Set(['класс', 'классы', 'классе', 'кл', 'учебник', 'учебники', 'учебника', 'гдз', 'по', 'для', 'и', 'в', 'на', 'номер', 'упражнение']);

interface ParsedQuery {
  words: string[];
  grades: number[];
  years: number[];
  digits: string[];
  empty: boolean;
}

function parseQuery(q: string): ParsedQuery {
  const words: string[] = [];
  const grades: number[] = [];
  const years: number[] = [];
  const digits: string[] = [];
  for (const t of tokenize(q)) {
    if (STOP.has(t)) continue;
    const gradeLike = /^(\d{1,2})(?:кл|класс|к)?$/.exec(t);
    if (gradeLike) {
      const n = Number(gradeLike[1]);
      if (n >= 1 && n <= 11) {
        grades.push(n);
        continue;
      }
    }
    if (/^\d+$/.test(t)) {
      const n = Number(t);
      if (t.length === 4 && n >= 1990 && n <= 2100) years.push(n);
      else digits.push(t);
      continue;
    }
    words.push(t);
  }
  return { words, grades, years, digits, empty: words.length + grades.length + years.length + digits.length === 0 };
}

function matchStrength(q: string, words: readonly string[]): number {
  let best = 0;
  for (const w of words) {
    if (w === q) return 3;
    if (q.length >= 2 && w.startsWith(q)) best = Math.max(best, 2);
    else if (q.length >= 5 && Math.abs(w.length - q.length) <= 1 && levenshtein(q, w, 1) <= 1) best = Math.max(best, 1);
  }
  return best;
}

function scoreBook(ib: IndexedBook, pq: ParsedQuery): number {
  if (pq.empty) return 1;
  let total = 0;
  for (const w of pq.words) {
    const best = Math.max(
      matchStrength(w, ib.title) * 5,
      matchStrength(w, ib.subject) * 4,
      matchStrength(w, ib.authors) * 4,
      matchStrength(w, ib.series) * 3,
      matchStrength(w, ib.publisher) * 2,
    );
    if (best === 0) return 0;
    total += best;
  }
  if (pq.grades.length > 0) {
    if (!pq.grades.some((g) => ib.book.grades.includes(g))) return 0;
    total += 6;
  }
  if (pq.years.length > 0) {
    if (ib.book.year == null || !pq.years.includes(ib.book.year)) return 0;
    total += 4;
  }
  for (const d of pq.digits) {
    if (!ib.isbn.includes(d)) return 0;
    total += 8;
  }
  return total;
}

type FilterKey = 'subjects' | 'grade' | 'author' | 'publisher' | 'year' | 'level';

function passes(ib: IndexedBook, f: CatalogFilters, skip?: FilterKey): boolean {
  const b = ib.book;
  if (skip !== 'subjects' && f.subjects && f.subjects.length > 0 && !f.subjects.includes(b.subject)) return false;
  if (skip !== 'grade' && f.grade != null && !b.grades.includes(f.grade)) return false;
  if (skip !== 'author' && f.author) {
    const a = foldCase(f.author);
    if (!ib.foldedAuthors.some((x) => x.includes(a))) return false;
  }
  if (skip !== 'publisher' && f.publisher) {
    if (!ib.foldedPublisher.includes(foldCase(f.publisher))) return false;
  }
  if (skip !== 'year' && (f.yearFrom != null || f.yearTo != null)) {
    if (b.year == null) {
      if (!f.includeUnknownYear) return false;
    } else {
      if (f.yearFrom != null && b.year < f.yearFrom) return false;
      if (f.yearTo != null && b.year > f.yearTo) return false;
    }
  }
  if (skip !== 'level' && f.level && b.level !== f.level) return false;
  return true;
}

function countFacet<T>(items: readonly IndexedBook[], pick: (b: Textbook) => T[], label: (v: T) => string, key: (v: T) => string): Facet[] {
  const map = new Map<string, Facet>();
  for (const ib of items) {
    for (const v of pick(ib.book)) {
      const k = key(v);
      const cur = map.get(k);
      if (cur) cur.count++;
      else map.set(k, { value: k, label: label(v), count: 1 });
    }
  }
  return [...map.values()];
}

function compareTitle(a: Textbook, b: Textbook): number {
  return a.title.localeCompare(b.title, 'ru') || (a.grades[0] ?? 0) - (b.grades[0] ?? 0);
}

function runSearch(index: CatalogIndex, q: string, filters: CatalogFilters, sort: CatalogSort) {
  const pq = parseQuery(q);
  const scored: Array<{ ib: IndexedBook; score: number }> = [];
  for (const ib of index.books) {
    const score = scoreBook(ib, pq);
    if (score > 0) scored.push({ ib, score });
  }
  const matched = scored.map((s) => s.ib);
  const scoreOf = new Map(scored.map((s) => [s.ib, s.score]));
  const filtered = matched.filter((ib) => passes(ib, filters));

  const sorted = [...filtered];
  const subj = (ib: IndexedBook) => index.subjectOrder.get(ib.book.subject) ?? 99;
  switch (sort) {
    case 'title':
      sorted.sort((a, b) => compareTitle(a.book, b.book));
      break;
    case 'grade':
      sorted.sort((a, b) => (a.book.grades[0] ?? 0) - (b.book.grades[0] ?? 0) || subj(a) - subj(b) || compareTitle(a.book, b.book));
      break;
    case 'year-desc':
      sorted.sort((a, b) => (b.book.year ?? -1) - (a.book.year ?? -1) || compareTitle(a.book, b.book));
      break;
    case 'year-asc':
      sorted.sort((a, b) => (a.book.year ?? 9999) - (b.book.year ?? 9999) || compareTitle(a.book, b.book));
      break;
    case 'publisher':
      sorted.sort((a, b) => (a.book.publisher ?? '￿').localeCompare(b.book.publisher ?? '￿', 'ru') || compareTitle(a.book, b.book));
      break;
    default:
      sorted.sort(
        (a, b) =>
          (scoreOf.get(b) ?? 0) - (scoreOf.get(a) ?? 0) ||
          subj(a) - subj(b) ||
          (a.book.grades[0] ?? 0) - (b.book.grades[0] ?? 0) ||
          a.order - b.order,
      );
  }
  return { matched, sorted };
}

export function searchCatalog(index: CatalogIndex, query: CatalogQuery = {}): CatalogPage {
  const filters = query.filters ?? {};
  const sort: CatalogSort = query.sort ?? (query.q && query.q.trim() ? 'relevance' : 'grade');
  const pageSize = Math.min(100, Math.max(1, Math.floor(query.pageSize ?? 20)));
  let q = (query.q ?? '').trim();
  let correctedQuery: string | null = null;

  let { matched, sorted } = runSearch(index, q, filters, sort);
  if (sorted.length === 0 && q && hasLatin(q) && !hasCyrillic(q)) {
    for (const alt of [latinToCyrillic(q), fixKeyboardLayout(q)]) {
      const r = runSearch(index, alt, filters, sort);
      if (r.sorted.length > 0) {
        matched = r.matched;
        sorted = r.sorted;
        correctedQuery = alt;
        q = alt;
        break;
      }
    }
  }

  const pages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const page = Math.min(pages, Math.max(1, Math.floor(query.page ?? 1)));
  const items = sorted.slice((page - 1) * pageSize, page * pageSize).map((ib) => ib.book);

  const without = (key: FilterKey) => matched.filter((ib) => passes(ib, filters, key));
  const subjectNames = new Map(SUBJECTS.map((s) => [s.id as string, s.name]));
  const facets: CatalogFacets = {
    subjects: countFacet(without('subjects'), (b) => [b.subject as string], (v) => subjectNames.get(v) ?? v, (v) => v),
    grades: countFacet(without('grade'), (b) => b.grades, (v) => `${v} класс`, (v) => String(v)).sort((a, b) => Number(a.value) - Number(b.value)),
    publishers: countFacet(without('publisher'), (b) => (b.publisher ? [b.publisher] : []), (v) => v, (v) => v).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'ru')),
    authors: countFacet(without('author'), (b) => b.authors, (v) => v, (v) => v).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'ru')),
    years: countFacet(without('year'), (b) => (b.year != null ? [b.year] : []), (v) => String(v), (v) => String(v)).sort((a, b) => Number(b.value) - Number(a.value)),
  };
  facets.subjects.sort((a, b) => SUBJECTS.findIndex((s) => s.id === a.value) - SUBJECTS.findIndex((s) => s.id === b.value));

  return { items, total: sorted.length, page, pages, pageSize, facets, correctedQuery };
}
