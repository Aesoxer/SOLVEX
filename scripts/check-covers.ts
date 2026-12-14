// Checks data/covers.json: the shape, that every id is a textbook of the catalog, that every address is https on an
// allowed host. With --online it also asks every address (HEAD) whether it still answers with a picture.
//
//   node scripts/check-covers.ts            offline check
//   node scripts/check-covers.ts --online   + the addresses are requested (needs internet access)
import { readFileSync } from 'node:fs';
import { loadConfig } from '../src/server/config.ts';
import { hostAllowed } from '../src/server/covers.ts';
import { coverFileSchema } from '../src/shared/schemas.ts';

const config = loadConfig({}, {});
const online = process.argv.includes('--online');
const problems: string[] = [];

const parsed = coverFileSchema.safeParse(JSON.parse(readFileSync(config.covers.file, 'utf8')));
if (!parsed.success) {
  console.error(`${config.covers.file}: wrong shape — ${parsed.error.issues[0]?.path.join('.')} ${parsed.error.issues[0]?.message}`);
  process.exit(1);
}
const { items, missing } = parsed.data;

const raw: unknown = JSON.parse(readFileSync(config.catalogFile, 'utf8'));
const books = (Array.isArray(raw) ? raw : (raw as { textbooks: unknown[] }).textbooks) as Array<{ id: string; title: string }>;
const ids = new Set(books.map((b) => b.id));

for (const [id, e] of Object.entries(items)) {
  if (!ids.has(id)) problems.push(`${id}: no such textbook in the catalog`);
  if (missing[id]) problems.push(`${id}: listed both as having a cover and as missing`);
  for (const u of [e.url, e.small]) if (u && !hostAllowed(u, config.covers.hosts)) problems.push(`${id}: address is not https on an allowed host (${config.covers.hosts.join(', ')}): ${u}`);
  if (!e.source.startsWith('https://')) problems.push(`${id}: source page is not https: ${e.source}`);
}
for (const id of Object.keys(missing)) if (!ids.has(id)) problems.push(`${id}: (missing list) no such textbook in the catalog`);

const without = books.filter((b) => !items[b.id]);
console.log(`catalog: ${books.length} textbooks · covers known: ${Object.keys(items).length} · marked as having no real cover: ${Object.keys(missing).length} · not looked up yet: ${without.length - Object.keys(missing).length}`);
for (const b of without) console.log(`  no cover: ${b.id}${missing[b.id] ? ` (${missing[b.id]})` : ''}`);

if (online) {
  const urls = [...new Set(Object.values(items).flatMap((e) => (e.small ? [e.url, e.small] : [e.url])))];
  let next = 0;
  let ok = 0;
  const worker = async (): Promise<void> => {
    for (let i = next++; i < urls.length; i = next++) {
      const url = urls[i] as string;
      try {
        const res = await fetch(url, { method: 'HEAD', redirect: 'follow', signal: AbortSignal.timeout(10_000) });
        const type = res.headers.get('content-type') ?? '';
        if (res.ok && type.startsWith('image/')) ok++;
        else problems.push(`${url}: answered ${res.status} ${type}`);
      } catch (e) {
        problems.push(`${url}: ${(e as Error).message}${(e as Error & { cause?: { code?: string } }).cause?.code ? ` (${(e as Error & { cause?: { code?: string } }).cause?.code})` : ''}`);
      }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  console.log(`online: ${ok} of ${urls.length} addresses answered with a picture`);
}

if (problems.length) {
  console.error(`\n${problems.length} problem(s):`);
  for (const p of problems.slice(0, 40)) console.error(`  - ${p}`);
  if (problems.length > 40) console.error(`  … and ${problems.length - 40} more`);
  process.exit(1);
}
console.log('covers.json: OK');
