import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { loadConfig } from './config.ts';
import { applySecurityHeaders, serveStatic } from './http.ts';
import { createLogger, registerSecret } from './logger.ts';
import { buildContext } from './main.ts';
import type { Context } from './main.ts';
import { createStorage } from './storage.ts';

const config = loadConfig();
const log = createLogger(config.logLevel);
registerSecret(config.storage.kv.token);

/**
 * The server listens first and gets ready afterwards: a start may have to wait for the previous run to hand its data over, and Render must
 * see a healthy service meanwhile (otherwise it would never stop the old run, and the two would wait for each other).
 * The page itself needs no data, so it is served; the API says "starting".
 */
function starting(req: IncomingMessage, res: ServerResponse): void {
  applySecurityHeaders(res, config);
  const path = (req.url ?? '/').split('?')[0] ?? '/';
  if (path === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ ok: true, starting: true, version: config.version, commit: config.platform.commit, time: new Date().toISOString() }));
    return;
  }
  if (path.startsWith('/api/')) {
    res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': '3' });
    res.end(JSON.stringify({ error: { code: 'starting', message: 'Сервер запускается и забирает сохранённые данные. Подождите несколько секунд.', retryAfterSec: 3 } }));
    return;
  }
  if (!serveStatic(req, res, config.webDir, path)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }
}

let handler: (req: IncomingMessage, res: ServerResponse) => void = starting;
const server = createServer((req, res) => handler(req, res));
server.requestTimeout = 60_000;
server.headersTimeout = 20_000;
server.keepAliveTimeout = 5_000;
server.maxHeadersCount = 60;

let ctx: Context | null = null;
let closing = false;

/** A service that is told to stop has 30 seconds on Render: the last changes are copied within 25, then the process ends. */
function shutdown(signal: string): void {
  if (closing) return;
  closing = true;
  log.info('shutting down', { signal });
  setTimeout(() => process.exit(1), 25_000).unref();
  const finish = async (): Promise<void> => {
    try {
      await storage.flush();
    } catch (e) {
      log.error('the last copy could not be saved', { err: e instanceof Error ? e.message : String(e) });
    }
    ctx?.close();
    process.exit(0);
  };
  // an answer that is still being written would keep the server open, and the last copy of the data waits for it to close
  ctx?.app.stopStreams();
  server.close(() => void finish());
  server.closeIdleConnections();
}

const storage = createStorage(config, { log, onRestartNeeded: (why) => { log.warn('restarting', { why }); shutdown('storage'); } });

// from the first moment: a stop that comes while the start is still waiting for the previous run must end the process properly
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (e) => log.error('unhandled rejection', { err: e instanceof Error ? e.message : String(e) }));

await new Promise<void>((listening) => server.listen(config.port, config.host, listening));
log.info('listening', { port: config.port, copy: storage.wanted ? config.storage.provider : 'none' });

try {
  await storage.prepare();
} catch (e) {
  // prepare() reports what it can on its own; whatever got through leaves the copy without a verified starting point, and then it writes nothing
  log.error('the copy of the data could not be prepared', { err: e instanceof Error ? e.message : String(e) });
}
if (!closing) {
  ctx = buildContext(config, { log, storage });
  const ready = ctx;
  handler = (req, res) => ready.app.handle(req, res);
  const providers = ready.engine.listProviders().map((p) => `${p.id}:${p.available ? 'on' : 'off'}`).join(' ');
  log.info('SOLVEX started', { url: `http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port}`, env: config.env, providers, ocr: ready.ocr.available(), catalog: ready.catalog.length, storage: storage.wanted ? storage.status().note ?? storage.status().kind : 'none' });
  if (config.env === 'production' && !config.cookieSecure) log.warn('COOKIE_SECURE is off in production: serve the app over HTTPS and set COOKIE_SECURE=true');
  if (!ready.engine.listProviders().some((p) => p.id !== 'local' && p.available)) log.warn('No AI provider is configured: only the built-in solver works. Set GROQ_API_KEY, GEMINI_API_KEY or CLOUDFLARE_API_TOKEN (see .env.example)');
}
