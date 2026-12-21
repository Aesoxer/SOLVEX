// Starts the app (the built web files in dist/web) with a FAKE cover source, so that covers can be checked in a
// browser without internet access: pictures are generated here, some books have none, some "fail".
// This is test infrastructure only. The real server (dist/server/index.js) fetches covers from the sites in
// data/covers.json.
//
//   node scripts/build.ts && PORT=3100 DATABASE_PATH=/tmp/e2e.sqlite node --disable-warning=ExperimentalWarning e2e/server.mjs
import { createServer } from 'node:http';
import { crc32, deflateSync } from 'node:zlib';
import { loadConfig } from '../src/server/config.ts';
import { createCoverService } from '../src/server/covers.ts';
import { createLogger } from '../src/server/logger.ts';
import { buildContext, loadCatalog } from '../src/server/main.ts';
import { createStorage } from '../src/server/storage.ts';

const config = loadConfig(process.env, {});
const log = createLogger(config.logLevel);

function hsl(h, s, l) {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))));
  return [f(0), f(8), f(4)];
}

function png(w, h, pixel) {
  const stride = w * 3 + 1;
  const raw = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b] = pixel(x / w, y / h);
      const o = y * stride + 1 + x * 3;
      raw[o] = r;
      raw[o + 1] = g;
      raw[o + 2] = b;
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head[8] = 8;
  head[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** a made-up "textbook cover": coloured field, white title band, a big round emblem, dark footer */
function fakeCover(n, w) {
  const hue = (n * 47) % 360;
  const h = Math.round(w * 1.36);
  return png(w, h, (u, v) => {
    if (v < 0.13) return [245, 245, 247];
    if (v > 0.9) return hsl(hue, 0.5, 0.14);
    const d = Math.hypot((u - 0.5) * 1.0, (v - 0.52) * 0.74);
    if (d < 0.2) return hsl((hue + 40) % 360, 0.7, 0.86);
    if (d < 0.23) return hsl(hue, 0.6, 0.22);
    return hsl(hue, 0.55, 0.36 + 0.12 * (1 - v));
  });
}

const catalog = loadCatalog(config.catalogFile);
const entries = new Map();
const number = new Map();
catalog.forEach((b, i) => {
  if (i % 11 === 5) return; // no cover known at all → the drawn one stays
  const n = 100000 + i;
  number.set(n, i % 13 === 7 ? 'broken' : 'ok'); // some answer 404 → the drawn one stays too
  entries.set(b.id, { url: `https://imo10.labirint.ru/books/${n}/cover.jpg/484-0`, small: `https://imo10.labirint.ru/books/${n}/cover.jpg/242-0`, source: `https://www.labirint.ru/books/${n}/`, pageTitle: b.title });
});

const covers = createCoverService({
  config,
  log,
  entries,
  fetchImpl: async (url) => {
    const m = /books\/(\d+)\/cover\.jpg\/(\d+)-0/.exec(url);
    await new Promise((r) => setTimeout(r, 120 + Math.random() * 500)); // like a real network
    if (!m || number.get(Number(m[1])) !== 'ok') return new Response('gone', { status: 404 });
    return new Response(fakeCover(Number(m[1]), Number(m[2]) > 300 ? 484 : 242), { status: 200, headers: { 'content-type': 'image/png' } });
  },
});

// The copy of the data is wired like in src/server/index.ts. Without STORAGE_* in the environment it is not wanted (the server is "ephemeral", as before);
// run.sh gives the second server a folder to copy to and the third one a folder whose copy cannot be read.
const storage = createStorage(config, { log });
try {
  await storage.prepare();
} catch (e) {
  log.error('the copy of the data could not be prepared', { err: e instanceof Error ? e.message : String(e) }); // as in index.ts: the server goes on, the copy writes nothing
}
const ctx = buildContext(config, { covers, log, storage });
const server = createServer((req, res) => ctx.app.handle(req, res));
server.listen(config.port, config.host, () => log.info('SOLVEX (fake covers) started', { url: `http://${config.host}:${config.port}`, covers: covers.count }));
const stop = () =>
  server.close(() => {
    storage
      .flush()
      .catch(() => undefined)
      .finally(() => {
        ctx.close();
        process.exit(0);
      });
  });
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
