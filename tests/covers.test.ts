import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CoverEntry } from '../src/shared/schemas.ts';
import { loadConfig } from '../src/server/config.ts';
import { createCoverService, hostAllowed, sniffImage } from '../src/server/covers.ts';
import type { FetchLike } from '../src/server/covers.ts';
import { createLogger } from '../src/server/logger.ts';
import { buildContext } from '../src/server/main.ts';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const ID = 'geydman-math-1-part1-mcnmo'; // a real id from data/textbooks.json
const BIG = 'https://imo10.labirint.ru/books/1/cover.jpg/484-0';
const SMALL = 'https://imo10.labirint.ru/books/1/cover.jpg/242-0';
const entry: CoverEntry = { url: BIG, small: SMALL, source: 'https://www.labirint.ru/books/1/', pageTitle: 'test' };
const silent = createLogger('silent');
const web = mkdtempSync(join(tmpdir(), 'solvex-web-'));
writeFileSync(join(web, 'index.html'), '<!doctype html><title>x</title>');

type Handler = (url: string, init: { signal: AbortSignal }) => Response | Promise<Response>;

function setup(handler: Handler, over: Record<string, unknown> = {}) {
  const cacheDir = mkdtempSync(join(tmpdir(), 'solvex-covers-'));
  const calls: string[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push(url);
    return handler(url, init);
  };
  const config = loadConfig({}, { dbPath: ':memory:', logLevel: 'silent', webDir: web, covers: { ...loadConfig({}).covers, cacheDir, ...over } });
  const svc = createCoverService({ config, log: silent, fetchImpl, entries: new Map([[ID, entry]]) });
  return { svc, calls, cacheDir, config };
}
const png = (headers: Record<string, string> = {}): Response => new Response(PNG, { status: 200, headers: { 'content-type': 'image/png', ...headers } });

test('host allow-list: https, no credentials, exact domain or its subdomain only', () => {
  const hosts = ['labirint.ru', 'img-gorod.ru'];
  assert.equal(hostAllowed('https://imo10.labirint.ru/books/1/cover.jpg/484-0', hosts), true);
  assert.equal(hostAllowed('https://labirint.ru/x', hosts), true);
  assert.equal(hostAllowed('https://content.img-gorod.ru/a.jpg', hosts), true);
  assert.equal(hostAllowed('http://imo10.labirint.ru/x', hosts), false, 'plain http');
  assert.equal(hostAllowed('https://labirint.ru.evil.example/x', hosts), false, 'look-alike suffix');
  assert.equal(hostAllowed('https://evil.example/labirint.ru', hosts), false, 'name only in the path');
  assert.equal(hostAllowed('https://notlabirint.ru/x', hosts), false, 'not a subdomain');
  assert.equal(hostAllowed('https://user:pw@imo10.labirint.ru/x', hosts), false, 'credentials');
  assert.equal(hostAllowed('https://imo10.labirint.ru:8443/x', hosts), false, 'other port');
  assert.equal(hostAllowed('not a url', hosts), false);
});

test('image type comes from the first bytes, not from what the other server says', () => {
  assert.equal(sniffImage(PNG), 'image/png');
  assert.equal(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1])), 'image/jpeg');
  assert.equal(sniffImage(Buffer.from('RIFF\u0000\u0000\u0000\u0000WEBPVP8 ', 'latin1')), 'image/webp');
  assert.equal(sniffImage(Buffer.from('GIF89a\u0001\u0000\u0001\u0000\u0000\u0000\u0000', 'latin1')), 'image/gif');
  assert.equal(sniffImage(Buffer.from('<html><script>alert(1)</script></html>')), null);
  assert.equal(sniffImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null, 'svg can carry scripts and is refused');
  assert.equal(sniffImage(Buffer.alloc(3)), null);
});

test('fetches once, keeps a copy on disk, picks the size, answers parallel requests with one download', async () => {
  const { svc, calls, cacheDir } = setup(() => png());
  assert.equal(svc.enabled, true);
  assert.equal(svc.count, 1);
  assert.equal(svc.has(ID), true);
  assert.equal(svc.has('nope'), false);
  const [a, b, c] = await Promise.all([svc.get(ID, 'small'), svc.get(ID, 'small'), svc.get(ID, 'small')]);
  assert.equal(calls.length, 1, 'three parallel requests, one download');
  assert.deepEqual(calls, [SMALL], 'the small picture is taken for lists');
  assert.equal(a?.type, 'image/png');
  assert.ok(a && b && c && a.etag === b.etag && b.etag === c.etag && /^"[0-9a-f]{20}"$/.test(a.etag));
  const again = await svc.get(ID, 'small');
  assert.equal(calls.length, 1, 'second time it comes from the disk copy');
  assert.equal(again?.body.equals(PNG), true);
  await svc.get(ID, 'large');
  assert.deepEqual(calls, [SMALL, BIG], 'the large one is another file');
  assert.equal(readdirSync(cacheDir).length, 2);
  assert.equal(await svc.get('unknown-id', 'small'), null);
});

test('refuses what is not an image, remembers the failure for a while', async () => {
  const html = '<html><script>alert(1)</script></html>';
  const { svc, calls } = setup(() => new Response(html, { status: 200, headers: { 'content-type': 'image/jpeg' } }));
  assert.equal(await svc.get(ID, 'large'), null, 'a page that pretends to be a jpeg');
  assert.equal(await svc.get(ID, 'large'), null);
  assert.equal(calls.length, 1, 'no hammering of the other site after a failure');
});

test('limits: size, redirects to other hosts, upstream errors, timeouts', async () => {
  const big = setup(() => new Response(Buffer.concat([PNG, Buffer.alloc(80_000)]), { status: 200 }), { maxBytes: 50_000 });
  assert.equal(await big.svc.get(ID, 'large'), null, 'too large (stream cut off)');

  const declared = setup(() => new Response(PNG, { status: 200, headers: { 'content-length': '9999999' } }));
  assert.equal(await declared.svc.get(ID, 'large'), null, 'too large by its own header');

  const off = setup(() => new Response(null, { status: 302, headers: { location: 'https://evil.example/x.png' } }));
  assert.equal(await off.svc.get(ID, 'large'), null, 'redirect to a host that is not allowed');
  assert.equal(off.calls.length, 1, 'the second hop is never requested');

  const insecure = setup(() => new Response(null, { status: 302, headers: { location: 'http://imo10.labirint.ru/x.png' } }));
  assert.equal(await insecure.svc.get(ID, 'large'), null, 'redirect to plain http');

  const ok = setup((url) => (url === BIG ? new Response(null, { status: 301, headers: { location: '/books/1/final.png' } }) : png()));
  assert.equal((await ok.svc.get(ID, 'large'))?.type, 'image/png', 'a redirect inside the allowed host is followed');

  const loop = setup(() => new Response(null, { status: 302, headers: { location: BIG } }));
  assert.equal(await loop.svc.get(ID, 'large'), null, 'redirect loop');

  const gone = setup(() => new Response('no', { status: 404 }));
  assert.equal(await gone.svc.get(ID, 'large'), null);

  // like the real fetch, the mock gives up when the abort signal fires
  const slow = setup((_u, init) => new Promise<Response>((_ok, fail) => init.signal.addEventListener('abort', () => fail(new Error('aborted')))), { timeoutMs: 300 });
  // AbortSignal.timeout() does not keep the process alive by itself (a real socket would), so hold the loop open here
  const hold = setTimeout(() => undefined, 5000);
  const t0 = Date.now();
  assert.equal(await slow.svc.get(ID, 'large'), null, 'a server that never answers');
  clearTimeout(hold);
  assert.ok(Date.now() - t0 < 3000);
});

test('an old copy is served when the source is down', async () => {
  let up = true;
  const { svc, calls, cacheDir } = setup(() => (up ? png() : new Response('down', { status: 503 })));
  assert.ok(await svc.get(ID, 'large'));
  // make the copy older than the time-to-live
  const [file] = readdirSync(cacheDir);
  const old = new Date(Date.now() - 40 * 86400_000);
  utimesSync(join(cacheDir, file as string), old, old);
  up = false;
  const stale = await svc.get(ID, 'large');
  assert.equal(stale?.body.equals(PNG), true, 'stale copy is better than a gap');
  assert.equal(calls.length, 2, 'it did try the source');
});

test('disabled service has no covers and never fetches', async () => {
  const { svc, calls } = setup(() => png(), { enabled: false });
  assert.equal(svc.enabled, false);
  assert.equal(svc.has(ID), false);
  assert.equal(await svc.get(ID, 'small'), null);
  assert.equal(calls.length, 0);
});

test('HTTP: image route, ETag/304, hardening headers, 404 for no cover, catalog carries the source', async () => {
  const { svc } = setup(() => png());
  const config = loadConfig({}, { dbPath: ':memory:', logLevel: 'silent', webDir: web });
  const ctx = buildContext(config, { log: silent, covers: svc });
  const server = createServer((rq, rs) => ctx.app.handle(rq, rs));
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  after(async () => {
    server.closeAllConnections();
    await new Promise<void>((ok) => server.close(() => ok()));
    ctx.close();
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const res = await fetch(`${base}/api/covers/${ID}`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/png');
  assert.match(res.headers.get('cache-control') ?? '', /max-age=\d+/);
  assert.match(res.headers.get('content-security-policy') ?? '', /sandbox/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.equal(Buffer.from(await res.arrayBuffer()).equals(PNG), true);
  const etag = res.headers.get('etag') as string;
  assert.ok(etag);

  const again = await fetch(`${base}/api/covers/${ID}?s=l`, { headers: { 'if-none-match': 'something else' } });
  assert.equal(again.status, 200);
  const notModified = await fetch(`${base}/api/covers/${ID}`, { headers: { 'if-none-match': etag } });
  assert.equal(notModified.status, 304);

  const none = await fetch(`${base}/api/covers/no-such-book`);
  assert.equal(none.status, 404);
  assert.match(none.headers.get('content-type') ?? '', /json/);

  const cfg = (await (await fetch(`${base}/api/config`)).json()) as { features: { covers: boolean } };
  assert.equal(cfg.features.covers, true);
  const card = (await (await fetch(`${base}/api/catalog/${ID}`)).json()) as { textbook: { cover: { source: string } | null } };
  assert.equal(card.textbook.cover?.source, entry.source);
  const other = (await (await fetch(`${base}/api/catalog?pageSize=60`)).json()) as { items: Array<{ id: string; cover: unknown }> };
  assert.equal(other.items.find((b) => b.id !== ID)?.cover, null, 'a book without an entry says so');
});

test('the real data/covers.json: every id exists in the catalog, every address is allowed, https', async () => {
  const { loadCoverEntries } = await import('../src/server/covers.ts');
  const { loadCatalog } = await import('../src/server/main.ts');
  const config = loadConfig({}, {});
  const entries = loadCoverEntries(config.covers.file, config.covers.hosts, silent);
  const ids = new Set(loadCatalog(config.catalogFile).map((b) => b.id));
  assert.ok(entries.size >= 50, `expected the shipped covers, got ${entries.size}`);
  for (const [id, e] of entries) {
    assert.ok(ids.has(id), `cover for an unknown textbook: ${id}`);
    assert.ok(hostAllowed(e.url, config.covers.hosts), `host not allowed: ${e.url}`);
  }
});
