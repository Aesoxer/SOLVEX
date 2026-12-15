/**
 * Merges data/catalog/covers-raw/*.json (cover addresses found by the research batches, one file per batch) into
 * data/covers.json. An entry is accepted only when its id is a textbook of the catalog, both addresses are https on an
 * allowed host and the shape is right. Entries that are already in covers.json are never changed.
 *
 *   node scripts/merge-covers.ts           add what is valid
 *   node scripts/merge-covers.ts --dry-run only report
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from '../src/server/config.ts';
import { hostAllowed } from '../src/server/covers.ts';
import { coverEntrySchema, coverFileSchema } from '../src/shared/schemas.ts';
import type { CoverEntry } from '../src/shared/schemas.ts';

const config = loadConfig({}, {});
const RAW = join(config.root, 'data/catalog/covers-raw');
const dry = process.argv.includes('--dry-run');

const file = coverFileSchema.parse(JSON.parse(readFileSync(config.covers.file, 'utf8')));
const catalogRaw: unknown = JSON.parse(readFileSync(config.catalogFile, 'utf8'));
const ids = new Set(((Array.isArray(catalogRaw) ? catalogRaw : (catalogRaw as { textbooks: unknown[] }).textbooks) as Array<{ id: string }>).map((b) => b.id));

const added: string[] = [];
const problems: string[] = [];
const files = existsSync(RAW) ? readdirSync(RAW).filter((f) => f.endsWith('.json')).sort() : [];

for (const name of files) {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(join(RAW, name), 'utf8'));
  } catch (e) {
    problems.push(`${name}: not valid JSON (${(e as Error).message})`);
    continue;
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    problems.push(`${name}: expected an object {id: {url, small, source, pageTitle}}`);
    continue;
  }
  for (const [id, value] of Object.entries(data as Record<string, unknown>)) {
    const where = `${name}#${id}`;
    if (!ids.has(id)) {
      problems.push(`${where}: no such textbook in data/textbooks.json (the id was changed or the book was skipped)`);
      continue;
    }
    if (file.items[id] || file.missing[id]) continue;
    const parsed = coverEntrySchema.safeParse(value);
    if (!parsed.success) {
      problems.push(`${where}: ${parsed.error.issues[0]?.path.join('.')} ${parsed.error.issues[0]?.message}`);
      continue;
    }
    const e: CoverEntry = parsed.data;
    const bad = [e.url, e.small].find((u) => u && !hostAllowed(u, config.covers.hosts));
    if (bad) {
      problems.push(`${where}: address is not https on an allowed host (${config.covers.hosts.join(', ')}): ${bad}`);
      continue;
    }
    file.items[id] = e;
    added.push(id);
  }
}

if (added.length > 0 && !dry) {
  const sorted = Object.fromEntries(Object.entries(file.items).sort(([a], [b]) => a.localeCompare(b)));
  const out = { ...file, items: sorted, retrieved: new Date().toISOString().slice(0, 10) };
  writeFileSync(config.covers.file, `${JSON.stringify(out, null, 2)}\n`);
}
console.log(`covers: ${added.length} added${dry ? ' (dry run, nothing written)' : ''} · ${Object.keys(file.items).length} known in total · ${files.length} batch file(s)`);
if (problems.length) {
  console.log(`\n${problems.length} note(s):`);
  for (const p of problems) console.log(' - ' + p);
}
