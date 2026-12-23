import type { IncomingMessage, ServerResponse } from 'node:http';
import type { TheoryIndex } from '../shared/theory.ts';
import type { Textbook } from '../shared/types.ts';
import type { Engine } from './ai/engine.ts';
import type { OcrService } from './ai/ocr.ts';
import { SESSION_COOKIE, hashToken } from './auth.ts';
import type { Monitor } from './monitor.ts';
import { OWNER_COOKIE } from './owner.ts';
import type { OwnerService } from './owner.ts';
import type { Config } from './config.ts';
import type { Ctx } from './http.ts';
import { ApiError, RateLimiter, RawReply, Router, StreamReply, applySecurityHeaders, badRequest, checkCsrf, clientIp, hashIp, parseCookies, readJson, sendError, sendJson, serializeCookie, serveStatic, storageDown, unauthorized } from './http.ts';
import type { CoverService } from './covers.ts';
import type { Logger } from './logger.ts';
import type { Repos } from './repo.ts';
import { registerRoutes } from './routes.ts';
import type { Storage } from './storage.ts';

/**
 * What still works while the copy of the database cannot be reached (storage.ts): looking things up and asking the AI (a guest's request writes
 * nothing that matters), and the owner's own sign-in, so that the panel can say what is wrong. Everything else would be lost at the next restart.
 */
const OPEN_WHILE_BLOCKED = new Set(['/api/exercises/lookup', '/api/solve', '/api/solve/stream', '/api/ocr', '/api/auth/login', '/api/auth/logout', '/api/owner/login', '/api/owner/logout', '/api/owner/status/ai-check']);

export interface AppDeps {
  config: Config;
  repos: Repos;
  engine: Engine;
  ocr: OcrService;
  catalog: Textbook[];
  /** definitions, theorems and proofs (data/theory); without it the theory section is simply empty */
  theory?: TheoryIndex;
  covers: CoverService;
  log: Logger;
  /** the owner (key sign-in, sessions); without it the owner's panel does not exist */
  owner: OwnerService;
  monitor: Monitor;
  /** the copy of the database outside the server (see storage.ts); absent when there is none */
  storage?: Storage;
}

export interface App {
  handle(req: IncomingMessage, res: ServerResponse): void;
  /** the server is about to stop: answers that are still being written are ended, so that stopping does not wait for them */
  stopStreams(): void;
  close(): void;
  router: Router;
}

export function createApp(deps: AppDeps): App {
  const { config, repos, log, monitor } = deps;
  const router = new Router();
  const limiter = new RateLimiter();
  registerRoutes(router, { ...deps, limiter });
  const streams = new Set<AbortController>();

  /** Server-sent events: the answer of the AI while it is being written. */
  async function writeStream(res: ServerResponse, reply: StreamReply): Promise<void> {
    const leave = new AbortController();
    streams.add(leave);
    res.on('close', () => {
      if (!res.writableFinished) leave.abort('gone');
    });
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    const write = (text: string): void => {
      if (!res.destroyed && !res.writableEnded) res.write(text);
    };
    const send = (event: string, data: unknown): void => write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    // a comment now and then, so that nothing on the way closes a connection that is only waiting for a model to think
    const beat = setInterval(() => write(': wait\n\n'), 15_000);
    try {
      await reply.run({ send }, leave.signal);
      if (leave.signal.reason === 'stopping') send('error', { status: 503, code: 'starting', message: 'Сервер перезапускается: повторите через минуту.', retryAfterSec: 30 });
    } finally {
      clearInterval(beat);
      streams.delete(leave);
      res.end();
    }
  }

  async function dispatch(req: IncomingMessage, res: ServerResponse): Promise<void> {
    applySecurityHeaders(res, config);
    const method = (req.method ?? 'GET').toUpperCase();
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://localhost');
    } catch {
      res.writeHead(400);
      res.end();
      return;
    }
    const pathname = url.pathname;
    if (!pathname.startsWith('/api/')) {
      if (!serveStatic(req, res, config.webDir, pathname)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
      }
      return;
    }

    const started = Date.now();
    const ip = clientIp(req, config.trustProxy);
    const ipHash = hashIp(ip);
    let status = 500;
    let who = 'guest';
    try {
      // covers are many small cacheable images with a limit of their own, they must not eat the general budget
      const wait = pathname.startsWith('/api/covers/') ? 0 : limiter.check(`global:${ipHash}`, config.limits.globalPerMin, 60_000);
      if (wait) throw new ApiError(429, 'rate_limited', 'Слишком много запросов. Подождите немного.', { retryAfterSec: wait });
      const m = router.match(method, pathname);
      if (m === null) throw new ApiError(404, 'not_found', 'Такого адреса нет');
      if (m === 'method') throw new ApiError(405, 'bad_request', 'Этот метод здесь не поддерживается');
      if (method !== 'GET' && method !== 'HEAD') checkCsrf(req, config);
      if (method !== 'GET' && method !== 'HEAD' && deps.storage?.blocked() && !OPEN_WHILE_BLOCKED.has(pathname)) throw storageDown();

      const cookies: string[] = [];
      const opts = m.route.opts;
      const ctx: Ctx = {
        req,
        res,
        url,
        method,
        params: m.params,
        query: url.searchParams,
        ip,
        ipHash,
        userAgent: String(req.headers['user-agent'] ?? '').slice(0, 200),
        cookies: parseCookies(req.headers.cookie),
        user: null,
        sessionId: null,
        owner: null,
        status: 200,
        headers: {},
        async body(schema) {
          const raw = await readJson(req, opts.bodyLimit ?? 64_000);
          const parsed = schema.safeParse(raw);
          if (!parsed.success) {
            throw badRequest(parsed.error.issues[0]?.message ?? 'Некорректные данные', parsed.error.issues.slice(0, 5).map((i) => ({ path: i.path.join('.'), message: i.message })));
          }
          return parsed.data;
        },
        setCookie: (name, value, o) => void cookies.push(serializeCookie(name, value, config, o)),
        clearCookie: (name, o) => void cookies.push(serializeCookie(name, '', config, { ...o, maxAgeSec: 0 })),
      };

      const token = ctx.cookies[SESSION_COOKIE];
      if (token && token.length <= 128) {
        const idHash = hashToken(token);
        const s = repos.sessions.get(idHash);
        // a blocked account has no sessions (blocking ends them), and one that somehow survives is not accepted either
        if (s && s.user.status !== 'blocked') {
          ctx.user = repos.users.toPublic(s.user);
          ctx.sessionId = idHash;
          who = 'user';
          if (Date.now() - s.lastSeenAt > 600_000) repos.sessions.touch(idHash);
        }
      }
      // the owner's cookie is read only for the owner's own addresses, and only there does it mean anything
      if (pathname.startsWith('/api/owner/')) ctx.owner = deps.owner.session(ctx.cookies[OWNER_COOKIE]);
      // the owner's cookie alone is not enough when the panel is tied to an account: that account must be signed in as well
      if (opts.auth === 'owner' && (!ctx.owner || !deps.owner.accountOk(ctx.user?.login ?? null))) throw new ApiError(401, 'owner_required', 'Нужен вход владельца');
      if (opts.auth === 'required' && !ctx.user) throw unauthorized();
      if (opts.rate) {
        const key = `${opts.rate.key}:${opts.rate.perUser && ctx.user ? `u:${ctx.user.id}` : `ip:${ipHash}`}`;
        const w = limiter.check(key, opts.rate.max, opts.rate.windowMs);
        if (w) throw new ApiError(429, 'rate_limited', `Слишком много запросов. Повторите через ${w} с.`, { retryAfterSec: w });
      }

      const out = await m.route.handler(ctx);
      if (cookies.length) res.setHeader('Set-Cookie', cookies);
      status = ctx.status;
      if (out instanceof RawReply) {
        status = out.status;
        res.writeHead(out.status, out.headers);
        res.end(out.body ?? undefined);
      } else if (out instanceof StreamReply) {
        status = 200;
        await writeStream(res, out);
      } else if (out === undefined) {
        status = 204;
        res.writeHead(204, ctx.headers);
        res.end();
      } else sendJson(res, ctx.status, out, ctx.headers);
    } catch (e) {
      const err = e instanceof ApiError ? e : new ApiError(500, 'internal', 'Внутренняя ошибка сервера');
      if (!(e instanceof ApiError)) log.error('unhandled error', { path: pathname, err: e instanceof Error ? `${e.name}: ${e.message}` : String(e) });
      status = err.status;
      // what the owner sees under "recent errors": only server-side failures, with the address and never with what the person sent
      if (err.status >= 500) repos.errors.note('api', err.code, err.message, `${method} ${pathname}`);
      if (!res.headersSent) sendError(res, err);
      else res.end();
    } finally {
      const ms = Date.now() - started;
      monitor.request(status, ms);
      log.info('api', { m: method, p: pathname, s: status, ms, who });
    }
  }

  return {
    router,
    handle(req, res) {
      dispatch(req, res).catch((e: unknown) => {
        log.error('dispatch failed', { err: e instanceof Error ? e.message : String(e) });
        if (!res.headersSent) {
          res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Internal error');
        } else res.end();
      });
    },
    stopStreams: () => {
      for (const s of streams) s.abort('stopping');
    },
    close: () => limiter.stop(),
  };
}
