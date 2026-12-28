import type { NumberRange, Textbook } from './types.ts';

/** The grid of exercise numbers on the textbook page. Pure functions, so that they can be tested. */

/** How many numbers one block of the grid holds. */
export const BLOCK = 100;
/** Where the grid of a book with unknown numbering stops growing. */
export const OPEN_LIMIT = 2000;

export const numberLabel = (chapter: number | null, n: number): string => (chapter === null ? String(n) : `${chapter}.${n}`);

/** The ranges of one part. A range that the source did not split by part is shown in every part. */
export function rangesFor(ranges: readonly NumberRange[], part: number | null): NumberRange[] {
  return ranges.filter((r) => r.part === null || part === null || r.part === part);
}

/** A range cut at the hundreds: 1–100, 101–200, … */
export function blocksOf(from: number, to: number): Array<{ from: number; to: number }> {
  const out: Array<{ from: number; to: number }> = [];
  for (let start = from; start <= to; ) {
    const end = Math.min(to, Math.floor((start - 1) / BLOCK) * BLOCK + BLOCK);
    out.push({ from: start, to: end });
    start = end + 1;
  }
  return out;
}

export const numbersOf = (block: { from: number; to: number }): number[] => Array.from({ length: block.to - block.from + 1 }, (_, i) => block.from + i);

/**
 * Is a grid of plain numbers of any use for a book whose numbering we have not read?
 * Not where numbers start anew on every page (primary maths) and not where exercises have no running number.
 */
export function openGridFits(book: Pick<Textbook, 'subject' | 'grades'>): boolean {
  const grade = Math.min(...book.grades);
  if (book.subject === 'algebra' || book.subject === 'geometry') return true;
  if (book.subject === 'math') return grade >= 5;
  if (book.subject === 'russian') return grade >= 2;
  return false;
}
