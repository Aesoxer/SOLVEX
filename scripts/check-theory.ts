/**
 * Checks the theory material (data/theory/*.json): schema, unique ids, every theorem has a proof or an honest note,
 * every formula renders in KaTeX (the same library and options as the app). Prints what there is.
 *
 *   node scripts/check-theory.ts
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import katex from 'katex';
import { THEORY_SUBJECT_NAME, buildTheoryIndex, checkTheory, theoryFileSchema } from '../src/shared/theory.ts';
import type { TheorySet } from '../src/shared/theory.ts';

const dir = resolve(import.meta.dirname, '../data/theory');
const sets: TheorySet[] = [];
let bad = 0;
for (const name of readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(join(dir, name), 'utf8'));
  } catch (e) {
    console.error(`✗ ${name}: не JSON (${(e as Error).message})`);
    bad++;
    continue;
  }
  const r = theoryFileSchema.safeParse(raw);
  if (!r.success) {
    for (const i of r.error.issues.slice(0, 8)) console.error(`✗ ${name}: ${i.path.join('.')} — ${i.message}`);
    bad++;
    continue;
  }
  sets.push(r.data as TheorySet);
}

const warnings: string[] = [];
const renderTex = (tex: string): string | null => {
  warnings.length = 0;
  try {
    katex.renderToString(tex, {
      throwOnError: true,
      trust: false,
      maxSize: 30,
      maxExpand: 500,
      strict: (code: string, msg: string) => {
        warnings.push(`${code}: ${msg}`);
        return 'ignore';
      },
    });
  } catch (e) {
    return (e as Error).message;
  }
  return warnings.length ? warnings.join('; ') : null;
};

try {
  const index = buildTheoryIndex(sets);
  for (const s of index.summaries) console.log(`${THEORY_SUBJECT_NAME[s.subject].padEnd(9)} ${String(s.grade).padStart(2)} класс: тем ${String(s.topics).padStart(2)}, записей ${String(s.items).padStart(3)}, доказательств ${String(s.proofs).padStart(3)}`);
} catch (e) {
  console.error(`✗ ${(e as Error).message}`);
  bad++;
}
const problems = checkTheory(sets, renderTex);
for (const p of problems) console.error(`✗ ${p}`);
if (bad || problems.length) {
  console.error(`\nОшибок: ${bad + problems.length}`);
  process.exit(1);
}
console.log('\nТеория: ошибок нет');
