/**
 * Loads exercise texts into the database, so that “textbook + number” finds the exact task.
 *
 *   node scripts/import-exercises.ts exercises.json [--dry-run] [--verified] [--db ./data/solvex.sqlite]
 *
 * The file is a JSON array or JSON Lines:
 *   { "textbookId": "moro-math-3-part1-prosv", "number": "12", "text": "Реши задачу: …", "grade": 3, "verified": false }
 *
 * IMPORTANT: SOLVEX ships without any exercise texts because textbook exercises are protected by copyright. Import
 * only texts you have the right to use: your own, licensed ones, or ones under an open licence. The script does
 * not fetch anything from the internet. It is safe to run while the server is up and safe to run twice (the same
 * textbook, number and text is never stored twice).
 *   --dry-run   only checks the file and prints what would happen
 *   --verified  mark every row without its own "verified" value as checked (the app then shows “проверено”)
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadConfig } from '../src/server/config.ts';
import { openDb } from '../src/server/db.ts';
import { importExercises, parseExerciseFile } from '../src/server/exerciseImport.ts';
import { loadCatalog } from '../src/server/main.ts';
import { createRepos } from '../src/server/repo.ts';

const args = process.argv.slice(2);
const flag = (name: string): boolean => args.includes(name);
const dbArg = args.indexOf('--db');
const dbPath = dbArg >= 0 ? args[dbArg + 1] : undefined;
const file = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--db');
if (!file) {
  console.error('usage: node scripts/import-exercises.ts <exercises.json|.jsonl> [--dry-run] [--verified] [--db path]');
  process.exit(2);
}

const config = loadConfig();
const catalog = loadCatalog(config.catalogFile);
let raw: string;
try {
  raw = readFileSync(resolve(file), 'utf8');
} catch (e) {
  console.error(`${file}: cannot be read — ${(e as Error).message}`);
  process.exit(1);
}

const { rows, problems, duplicates } = parseExerciseFile(raw, catalog, { maxTextChars: config.limits.maxTextChars, verified: flag('--verified') });
console.log(`${file}: ${rows.length} usable row(s)${duplicates ? `, ${duplicates} repeated inside the file` : ''}${problems.length ? `, ${problems.length} problem(s)` : ''}`);
for (const p of problems.slice(0, 30)) console.error(`  ✗ ${p}`);
if (problems.length > 30) console.error(`  … and ${problems.length - 30} more`);

if (flag('--dry-run')) {
  console.log('dry run: nothing was written');
  process.exit(problems.length ? 1 : 0);
}
if (rows.length === 0) process.exit(problems.length ? 1 : 0);

const target = dbPath ? resolve(dbPath) : config.dbPath;
const db = openDb(target);
const counts = importExercises(createRepos(db), rows);
db.close();
console.log(`${target.replace(`${config.root}/`, '')}: ${counts.created} added, ${counts.alreadyThere} were already there`);
process.exit(problems.length ? 1 : 0);
