import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildTheoryIndex, theoryFileSchema } from '../shared/theory.ts';
import type { TheoryIndex, TheorySet } from '../shared/theory.ts';

/**
 * Reads every `*.json` file of the directory (one per subject and grade). A broken file stops the start and the message
 * names the file and the exact place, so a typo in new material is found at once and never reaches the students.
 * A missing directory simply means "no theory yet".
 */
export function loadTheory(dir: string): TheoryIndex {
  if (!existsSync(dir)) return buildTheoryIndex([]);
  const sets: TheorySet[] = [];
  for (const name of readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(join(dir, name), 'utf8'));
    } catch (e) {
      throw new Error(`Теория ${name}: файл не читается как JSON (${(e as Error).message})`);
    }
    const parsed = theoryFileSchema.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new Error(`Теория ${name}: ${issue?.path.join('.') || 'файл'} — ${issue?.message ?? 'неверный формат'}`);
    }
    sets.push(parsed.data as TheorySet);
  }
  return buildTheoryIndex(sets);
}
