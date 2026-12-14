import { z } from 'zod';
import { normalizeExerciseNumber } from '../shared/normalize.ts';
import type { SubjectId, Textbook } from '../shared/types.ts';
import type { Repos } from './repo.ts';

/**
 * Operator import of exercise texts (scripts/import-exercises.ts). The app ships with NO exercise texts: they are
 * copyrighted, so the operator brings only texts they are allowed to use (their own, licensed, or openly licensed).
 * The file is a JSON array or JSON Lines, one object per exercise:
 *   { "textbookId": "<id from data/textbooks.json>", "number": "245", "text": "...", "grade": 7?, "verified": true? }
 */

const rowSchema = z.object({
  textbookId: z.string().min(3).max(100),
  number: z.string().trim().min(1).max(24),
  text: z.string().trim().min(5),
  grade: z.number().int().min(1).max(11).optional(),
  verified: z.boolean().optional(),
});

export interface ImportRow {
  textbookId: string;
  number: string;
  text: string;
  subject: SubjectId;
  grade: number | null;
  verified: boolean;
}

export interface ParseResult {
  rows: ImportRow[];
  problems: string[];
  /** rows dropped because the same textbook, number and text appeared earlier in the same file */
  duplicates: number;
}

export function parseExerciseFile(raw: string, catalog: Textbook[], opts: { maxTextChars?: number; verified?: boolean } = {}): ParseResult {
  const maxChars = opts.maxTextChars ?? 6000;
  const byId = new Map(catalog.map((b) => [b.id, b]));
  const problems: string[] = [];
  let items: Array<{ where: string; value: unknown }> = [];

  const body = raw.replace(/^﻿/, '').trim();
  if (body.startsWith('[')) {
    try {
      const list: unknown = JSON.parse(body);
      items = (list as unknown[]).map((value, i) => ({ where: `#${i + 1}`, value }));
    } catch (e) {
      return { rows: [], problems: [`not valid JSON: ${(e as Error).message}`], duplicates: 0 };
    }
  } else {
    body.split(/\r?\n/).forEach((line, i) => {
      if (!line.trim()) return;
      try {
        items.push({ where: `line ${i + 1}`, value: JSON.parse(line) });
      } catch {
        problems.push(`line ${i + 1}: not valid JSON`);
      }
    });
  }

  const rows: ImportRow[] = [];
  const seen = new Set<string>();
  let duplicates = 0;
  for (const { where, value } of items) {
    const parsed = rowSchema.safeParse(value);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      problems.push(`${where}: ${issue?.path.join('.') || 'row'} ${issue?.message ?? 'is invalid'}`);
      continue;
    }
    const r = parsed.data;
    const book = byId.get(r.textbookId);
    if (!book) {
      problems.push(`${where}: unknown textbookId “${r.textbookId}” (ids are listed in data/textbooks.json)`);
      continue;
    }
    if (r.text.length > maxChars) {
      problems.push(`${where}: text is longer than ${maxChars} characters`);
      continue;
    }
    if (!normalizeExerciseNumber(r.number)) {
      problems.push(`${where}: number “${r.number}” has no digits or letters`);
      continue;
    }
    if (r.grade !== undefined && !book.grades.includes(r.grade)) {
      problems.push(`${where}: grade ${r.grade} is not one of the textbook's grades (${book.grades.join(', ')})`);
      continue;
    }
    const key = `${r.textbookId}|${normalizeExerciseNumber(r.number)}|${r.text.replace(/\s+/g, ' ').toLowerCase()}`;
    if (seen.has(key)) {
      duplicates++;
      continue;
    }
    seen.add(key);
    rows.push({ textbookId: r.textbookId, number: r.number, text: r.text, subject: book.subject, grade: r.grade ?? (book.grades.length === 1 ? (book.grades[0] as number) : null), verified: r.verified ?? opts.verified ?? false });
  }
  return { rows, problems, duplicates };
}

export interface ImportCounts {
  created: number;
  alreadyThere: number;
}

/** Writes the rows through the same repository call the app uses; running it twice does not create copies. */
export function importExercises(repos: Repos, rows: ImportRow[]): ImportCounts {
  const counts: ImportCounts = { created: 0, alreadyThere: 0 };
  for (const r of rows) {
    const { created } = repos.exercises.upsert({ textbookId: r.textbookId, number: r.number, subject: r.subject, grade: r.grade, text: r.text, source: 'import', verified: r.verified, voter: 'import' });
    if (created) counts.created++;
    else counts.alreadyThere++;
  }
  return counts;
}
