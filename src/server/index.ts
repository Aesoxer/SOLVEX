import { createServer } from 'node:http';
import { loadConfig } from './config.ts';
import { buildContext } from './main.ts';

const config = loadConfig();
const ctx = buildContext(config);
const { log } = ctx;

const server = createServer((req, res) => ctx.app.handle(req, res));
server.requestTimeout = 60_000;
server.headersTimeout = 20_000;
server.keepAliveTimeout = 5_000;
server.maxHeadersCount = 60;

server.listen(config.port, config.host, () => {
  const providers = ctx.engine.listProviders().map((p) => `${p.id}:${p.available ? 'on' : 'off'}`).join(' ');
  log.info('SOLVEX started', { url: `http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port}`, env: config.env, providers, ocr: ctx.ocr.available(), catalog: ctx.catalog.length });
  if (config.env === 'production' && !config.cookieSecure) log.warn('COOKIE_SECURE is off in production: serve the app over HTTPS and set COOKIE_SECURE=true');
  if (!ctx.engine.listProviders().some((p) => p.id !== 'local' && p.available)) log.warn('No AI provider is configured: only the built-in solver works. Set GROQ_API_KEY, GEMINI_API_KEY or CLOUDFLARE_API_TOKEN (see .env.example)');
});

let closing = false;
function shutdown(signal: string): void {
  if (closing) return;
  closing = true;
  log.info('shutting down', { signal });
  server.close(() => {
    ctx.close();
    process.exit(0);
  });
  server.closeIdleConnections();
  setTimeout(() => process.exit(1), 8000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (e) => log.error('unhandled rejection', { err: e instanceof Error ? e.message : String(e) }));
