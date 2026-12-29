/** Small HTTP toolkit: routing, validated JSON bodies, cookies, CSRF check, security headers, rate limiter, static files. */
import { createHash } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { brotliCompressSync, constants as zc, gzipSync } from 'node:zlib';
import type { ZodType, ZodTypeDef } from 'zod';
import type { ApiErrorBody, ApiErrorCode, UserPublic } from '../shared/types.ts';
import type { Config } from './config.ts';

// ─── errors ─────────────────────────────────────────────────────────────────

export class ApiError extends Error {
  status: number;
  code: ApiErrorCode;
  retryAfterSec?: number;
  details?: unknown;
  constructor(status: number, code: ApiErrorCode, message: string, extra: { retryAfterSec?: number; details?: unknown } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    if (extra.retryAfterSec !== undefined) this.retryAfterSec = extra.retryAfterSec;
    if (extra.details !== undefined) this.details = extra.details;
  }
}
export const badRequest = (m: string, details?: unknown): ApiError => new ApiError(400, 'bad_request', m, { details });
export const unauthorized = (m = 'Нужно войти в аккаунт'): ApiError => new ApiError(401, 'unauthorized', m);
export const forbidden = (m = 'Нет доступа'): ApiError => new ApiError(403, 'forbidden', m);
export const notFound = (m = 'Не найдено'): ApiError => new ApiError(404, 'not_found', m);
export const conflict = (m: string): ApiError => new ApiError(409, 'conflict', m);
/** The copy of the database cannot be reached or restored, so nothing that people write could be kept (see storage.ts). */
export const storageDown = (): ApiError => new ApiError(503, 'storage_unavailable', 'Хранилище данных сейчас недоступно: вход, регистрация и сохранение временно отключены. Попробуйте через минуту.', { retryAfterSec: 60 });

// ─── rate limiter (sliding window, in memory) ───────────────────────────────

export class RateLimiter {
  private hits = new Map<string, number[]>();
  private timer: NodeJS.Timeout;
  constructor() {
    this.timer = setInterval(() => this.sweep(), 60_000);
    this.timer.unref();
  }
  /** Returns 0 when allowed, otherwise the number of seconds to wait. */
  check(key: string, max: number, windowMs: number, now = Date.now()): number {
    const arr = (this.hits.get(key) ?? []).filter((t) => now - t < windowMs);
    if (arr.length >= max) {
      this.hits.set(key, arr);
      return Math.max(1, Math.ceil((windowMs - (now - (arr[0] as number))) / 1000));
    }
    arr.push(now);
    this.hits.set(key, arr);
    return 0;
  }
  /** Seconds to wait when the key already has `max` hits in the window; does not record anything. */
  exceeded(key: string, max: number, windowMs: number, now = Date.now()): number {
    const arr = (this.hits.get(key) ?? []).filter((t) => now - t < windowMs);
    return arr.length >= max ? Math.max(1, Math.ceil((windowMs - (now - (arr[0] as number))) / 1000)) : 0;
  }
  record(key: string, now = Date.now()): void {
    const arr = this.hits.get(key) ?? [];
    arr.push(now);
    this.hits.set(key, arr);
  }
  private sweep(): void {
    const now = Date.now();
    for (const [k, arr] of this.hits) {
      const last = arr[arr.length - 1];
      if (last === undefined || now - last > 15 * 60_000) this.hits.delete(k);
    }
  }
  stop(): void {
    clearInterval(this.timer);
  }
}

// ─── request context ────────────────────────────────────────────────────────

export interface CookieOpts {
  maxAgeSec?: number;
  httpOnly?: boolean;
  /** where the cookie is sent: the default is the whole site */
  path?: string;
  /** Strict: not even a link from another site carries it (default Lax) */
  sameSite?: 'Lax' | 'Strict';
}

export interface Ctx {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  method: string;
  params: Record<string, string>;
  query: URLSearchParams;
  ip: string;
  ipHash: string;
  userAgent: string;
  cookies: Record<string, string>;
  user: UserPublic | null;
  sessionId: string | null;
  /** the owner's session (only filled on /api/owner/*, only from the owner's own cookie) */
  owner: { id: string; expiresAt: number } | null;
  body<T>(schema: ZodType<T, ZodTypeDef, unknown>): Promise<T>;
  setCookie(name: string, value: string, opts?: CookieOpts): void;
  clearCookie(name: string, opts?: Pick<CookieOpts, 'path' | 'sameSite'>): void;
  /** Overrides the status of the default JSON response */
  status: number;
  headers: Record<string, string>;
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 1) continue;
    const k = part.slice(0, i).trim();
    let v = part.slice(i + 1).trim();
    try {
      v = decodeURIComponent(v);
    } catch {
      /* keep raw */
    }
    if (!(k in out)) out[k] = v;
  }
  return out;
}

/**
 * The address of the person on the other end. Behind `hops` trusted reverse proxies every proxy appends the address it
 * received the request from to X-Forwarded-For, so the client is the `hops`-th address counted from the RIGHT. Whatever
 * stands to its left was written by the client itself (or by something we do not trust) and is ignored: taking the first
 * address instead would let anyone pick their own IP and walk around every per-IP limit. Without a proxy (hops = 0), or when the
 * header is too short or malformed, the connection's own address is used.
 */
export function clientIp(req: IncomingMessage, hops: number): string {
  if (hops > 0) {
    const raw = req.headers['x-forwarded-for'];
    const list = (Array.isArray(raw) ? raw.join(',') : (raw ?? '')).split(',').map((x) => x.trim()).filter(Boolean);
    const pick = list[list.length - hops];
    if (pick && /^[0-9a-fA-F:.]{3,45}$/.test(pick)) return pick;
  }
  return req.socket.remoteAddress ?? '0.0.0.0';
}

export const hashIp = (ip: string, salt = 'solvex'): string => createHash('sha256').update(`${salt}:${ip}`).digest('hex').slice(0, 24);

export async function readJson(req: IncomingMessage, limit: number): Promise<unknown> {
  const type = (req.headers['content-type'] ?? '').toLowerCase();
  if (!type.startsWith('application/json')) throw new ApiError(415, 'unsupported_media', 'Ожидается JSON (Content-Type: application/json)');
  const declared = Number(req.headers['content-length'] ?? 0);
  if (declared > limit) throw new ApiError(413, 'payload_too_large', 'Слишком большой запрос');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) {
      req.destroy();
      throw new ApiError(413, 'payload_too_large', 'Слишком большой запрос');
    }
    chunks.push(chunk as Buffer);
  }
  if (size === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw badRequest('Некорректный JSON');
  }
}

// ─── headers ────────────────────────────────────────────────────────────────

export function applySecurityHeaders(res: ServerResponse, cfg: Pick<Config, 'cookieSecure'>): void {
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(), payment=()');
  if (cfg.cookieSecure) res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
}

/** CSRF: unsafe API requests need the custom header (not sendable cross-site without CORS) and a same-origin Origin. */
export function checkCsrf(req: IncomingMessage, cfg: Pick<Config, 'publicUrl'>): void {
  if (req.headers['x-requested-with'] !== 'solvex') throw forbidden('Запрос отклонён (нет заголовка X-Requested-With)');
  const origin = req.headers.origin;
  if (origin === undefined) return;
  let host = '';
  try {
    host = new URL(origin).host;
  } catch {
    throw forbidden('Некорректный Origin');
  }
  const allowed = new Set<string>([String(req.headers.host ?? '')]);
  if (cfg.publicUrl) {
    try {
      allowed.add(new URL(cfg.publicUrl).host);
    } catch {
      /* ignore */
    }
  }
  if (!allowed.has(host)) throw forbidden('Запрос с чужого сайта отклонён');
}

// ─── response helpers ───────────────────────────────────────────────────────

export function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const data = Buffer.from(JSON.stringify(body));
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': data.length, 'Cache-Control': 'no-store', ...headers });
  res.end(data);
}

export function sendError(res: ServerResponse, err: ApiError): void {
  const body: ApiErrorBody = { error: { code: err.code, message: err.message, ...(err.retryAfterSec ? { retryAfterSec: err.retryAfterSec } : {}), ...(err.details !== undefined ? { details: err.details } : {}) } };
  sendJson(res, err.status, body, err.retryAfterSec ? { 'Retry-After': String(err.retryAfterSec) } : {});
}

export function serializeCookie(name: string, value: string, cfg: Pick<Config, 'cookieSecure'>, opts: CookieOpts = {}): string {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${opts.path ?? '/'}`, `SameSite=${opts.sameSite ?? 'Lax'}`];
  if (opts.httpOnly !== false) parts.push('HttpOnly');
  if (cfg.cookieSecure) parts.push('Secure');
  if (opts.maxAgeSec !== undefined) parts.push(`Max-Age=${opts.maxAgeSec}`);
  return parts.join('; ');
}

// ─── router ─────────────────────────────────────────────────────────────────

export interface RouteOpts {
  /** required: 401 without a session; optional: user filled when present; owner: only the owner's own session (the user's cookie does not count) */
  auth?: 'required' | 'optional' | 'owner';
  rate?: { key: string; max: number; windowMs: number; perUser?: boolean };
  /** Maximum JSON body size in bytes (default 64 KB) */
  bodyLimit?: number;
}
/** A response that is not JSON (an image, for example). A handler returns it and the app writes it as is. */
export class RawReply {
  status: number;
  headers: Record<string, string | number>;
  body: Buffer | null;
  constructor(status: number, headers: Record<string, string | number>, body: Buffer | null) {
    this.status = status;
    this.headers = headers;
    this.body = body;
  }
}
/** Server-sent events of one answer. Sending after the person has gone does nothing. */
export interface EventStream {
  send(event: string, data: unknown): void;
}
/** A response that is written while it is being made. `signal` aborts when the person leaves or the server stops. */
export class StreamReply {
  run: (events: EventStream, signal: AbortSignal) => Promise<void>;
  constructor(run: (events: EventStream, signal: AbortSignal) => Promise<void>) {
    this.run = run;
  }
}
export type Handler = (c: Ctx) => unknown | Promise<unknown>;
interface Route {
  method: string;
  re: RegExp;
  keys: string[];
  handler: Handler;
  opts: RouteOpts;
}

export class Router {
  routes: Route[] = [];
  add(method: string, path: string, handler: Handler, opts: RouteOpts = {}): void {
    const keys: string[] = [];
    const src = path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:([a-zA-Z]+)/g, (_m, k: string) => {
      keys.push(k);
      return '([^/]+)';
    });
    this.routes.push({ method, re: new RegExp(`^${src}$`), keys, handler, opts });
  }
  get = (p: string, h: Handler, o?: RouteOpts): void => this.add('GET', p, h, o);
  post = (p: string, h: Handler, o?: RouteOpts): void => this.add('POST', p, h, o);
  put = (p: string, h: Handler, o?: RouteOpts): void => this.add('PUT', p, h, o);
  patch = (p: string, h: Handler, o?: RouteOpts): void => this.add('PATCH', p, h, o);
  delete = (p: string, h: Handler, o?: RouteOpts): void => this.add('DELETE', p, h, o);
  /** Returns the matching route and params, or whether the path exists for another method. */
  match(method: string, pathname: string): { route: Route; params: Record<string, string> } | 'method' | null {
    let pathExists = false;
    for (const r of this.routes) {
      const m = r.re.exec(pathname);
      if (!m) continue;
      pathExists = true;
      if (r.method !== method) continue;
      const params: Record<string, string> = {};
      r.keys.forEach((k, i) => {
        try {
          params[k] = decodeURIComponent(m[i + 1] as string);
        } catch {
          params[k] = m[i + 1] as string;
        }
      });
      return { route: r, params };
    }
    return pathExists ? 'method' : null;
  }
}

// ─── static files ───────────────────────────────────────────────────────────

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.map': 'application/json', '.mesh': 'application/x-solvex-mesh',
};
const COMPRESSIBLE = /^(text\/|application\/(json|manifest\+json|x-solvex-mesh)|image\/svg)/;
const NO_CACHE = new Set(['/index.html', '/sw.js', '/manifest.webmanifest', '/version.json']);
const compressed = new Map<string, Buffer>();

export function serveStatic(req: IncomingMessage, res: ServerResponse, webDir: string, pathname: string): boolean {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  let rel: string;
  try {
    rel = decodeURIComponent(pathname);
  } catch {
    return false;
  }
  if (rel.includes('\0')) return false;
  rel = normalize(rel).replace(/^([/\\])+/, '');
  let file = resolve(webDir, rel || 'index.html');
  if (file !== webDir && !file.startsWith(webDir + sep)) return false;
  let servedPath = `/${rel}`;
  if (!existsSync(file) || !statSync(file).isFile()) {
    if (extname(rel) !== '' || rel.startsWith('api')) return false;
    file = join(webDir, 'index.html');
    servedPath = '/index.html';
    if (!existsSync(file)) return false;
  }
  const st = statSync(file);
  const type = MIME[extname(file).toLowerCase()] ?? 'application/octet-stream';
  const etag = `W/"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
  const immutable = servedPath.startsWith('/assets/');
  res.setHeader('ETag', etag);
  res.setHeader('Cache-Control', immutable ? 'public, max-age=31536000, immutable' : NO_CACHE.has(servedPath) || servedPath === '/' ? 'no-cache' : 'public, max-age=3600');
  res.setHeader('Content-Type', type);
  res.setHeader('Vary', 'Accept-Encoding');
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304);
    res.end();
    return true;
  }
  let body: Buffer = readFileSync(file);
  const accept = String(req.headers['accept-encoding'] ?? '');
  if (body.length > 1024 && COMPRESSIBLE.test(type)) {
    const enc = /\bbr\b/.test(accept) ? 'br' : /\bgzip\b/.test(accept) ? 'gzip' : '';
    if (enc) {
      const key = `${file}:${st.mtimeMs}:${enc}`;
      let buf = compressed.get(key);
      if (!buf) {
        buf = enc === 'br' ? brotliCompressSync(body, { params: { [zc.BROTLI_PARAM_QUALITY]: 5 } }) : gzipSync(body, { level: 6 });
        if (compressed.size > 200) compressed.clear();
        compressed.set(key, buf);
      }
      body = buf;
      res.setHeader('Content-Encoding', enc);
    }
  }
  res.setHeader('Content-Length', body.length);
  res.writeHead(200);
  res.end(req.method === 'HEAD' ? undefined : body);
  return true;
}
