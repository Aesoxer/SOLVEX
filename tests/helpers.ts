/**
 * Shared test harness: the real server on a random port over an in-memory database, and an HTTP client with a cookie jar that
 * honours the Path attribute (the owner's cookie must travel only to /api/owner, and a client that sends every cookie everywhere
 * would hide a mistake there).
 */
import assert from 'node:assert/strict';
import { after } from 'node:test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hashPasswordSync } from '../src/server/auth.ts';
import { loadConfig } from '../src/server/config.ts';
import type { Config } from '../src/server/config.ts';
import { createLogger } from '../src/server/logger.ts';
import type { Logger } from '../src/server/logger.ts';
import { buildContext } from '../src/server/main.ts';
import type { Context } from '../src/server/main.ts';
import type { Storage } from '../src/server/storage.ts';
import type { AiProvider } from '../src/server/ai/types.ts';

let webDir: string | null = null;
function web(): string {
  if (webDir) return webDir;
  webDir = mkdtempSync(join(tmpdir(), 'solvex-web-'));
  mkdirSync(join(webDir, 'assets'));
  writeFileSync(join(webDir, 'index.html'), '<!doctype html><title>SOLVEX</title><div id="root"></div>');
  writeFileSync(join(webDir, 'assets', 'app.js'), 'console.log(1)');
  return webDir;
}

export interface Harness {
  ctx: Context;
  base: string;
  close(): Promise<void>;
}

export interface BootOptions {
  /** the process environment the server is configured from (OWNER_KEY and so on) */
  env?: Record<string, string>;
  over?: Partial<Config>;
  providers?: AiProvider[];
  /** a logger that is not silent: for the tests that read what the server writes to its log */
  log?: Logger;
  /** the copy of the database outside the server (storage.ts), when the test is about it */
  storage?: Storage;
}

/** A running server. The general per-minute limit is lifted so that a test can make many requests; the specific limits stay as they are. */
export async function boot(o: BootOptions = {}): Promise<Harness> {
  const base0 = loadConfig(o.env ?? {});
  const config = loadConfig(o.env ?? {}, { dbPath: ':memory:', logLevel: 'silent', webDir: web(), ...o.over, limits: { ...base0.limits, globalPerMin: 100_000, ...(o.over?.limits ?? {}) } });
  const ctx = buildContext(config, { log: o.log ?? createLogger('silent'), ...(o.providers ? { providers: o.providers } : {}), ...(o.storage ? { storage: o.storage } : {}) });
  const server = createServer((rq, rs) => ctx.app.handle(rq, rs));
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const h: Harness = {
    ctx,
    base,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((ok) => server.close(() => ok()));
      ctx.close();
    },
  };
  after(() => h.close().catch(() => undefined));
  return h;
}

export interface Reply {
  status: number;
  json: any;
  headers: Headers;
  /** the raw Set-Cookie lines of this answer */
  setCookies: string[];
}

interface Cookie {
  name: string;
  value: string;
  path: string;
}

export class Client {
  base: string;
  jar = new Map<string, Cookie>();
  constructor(base: string) {
    this.base = base;
  }

  /** What a browser would send to this address: only the cookies whose Path covers it. */
  cookieFor(path: string): string {
    const pathname = path.split('?')[0] ?? '/';
    return [...this.jar.values()]
      .filter((c) => c.path === '/' || pathname === c.path || pathname.startsWith(`${c.path}/`))
      .map((c) => `${c.name}=${c.value}`)
      .join('; ');
  }
  has(name: string): boolean {
    return [...this.jar.values()].some((c) => c.name === name);
  }
  value(name: string): string | undefined {
    return [...this.jar.values()].find((c) => c.name === name)?.value;
  }
  /** a cookie planted by hand (a forged or copied one) */
  plant(name: string, value: string, path = '/'): void {
    this.jar.set(`${name}@${path}`, { name, value, path });
  }

  async call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Reply> {
    const h: Record<string, string> = { 'x-requested-with': 'solvex', ...headers };
    if (!Object.keys(h).some((k) => k.toLowerCase() === 'cookie')) {
      const ck = this.cookieFor(path);
      if (ck) h.cookie = ck;
    }
    let payload: string | undefined;
    if (body !== undefined) {
      h['content-type'] ??= 'application/json';
      payload = typeof body === 'string' ? body : JSON.stringify(body);
    }
    const res = await fetch(this.base + path, { method, headers: h, ...(payload !== undefined ? { body: payload } : {}) });
    const setCookies = res.headers.getSetCookie();
    for (const line of setCookies) {
      const parts = line.split(';').map((p) => p.trim());
      const [pair, ...attrs] = parts;
      const eq = (pair ?? '').indexOf('=');
      if (eq < 1) continue;
      const name = (pair as string).slice(0, eq);
      const value = (pair as string).slice(eq + 1);
      const cookiePath = attrs.find((a) => /^path=/i.test(a))?.slice(5) ?? '/';
      const gone = attrs.some((a) => /^max-age=0$/i.test(a)) || value === '';
      if (gone) this.jar.delete(`${name}@${cookiePath}`);
      else this.jar.set(`${name}@${cookiePath}`, { name, value, path: cookiePath });
    }
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = text;
    }
    return { status: res.status, json, headers: res.headers, setCookies };
  }
  get = (p: string, headers?: Record<string, string>): Promise<Reply> => this.call('GET', p, undefined, headers);
  post = (p: string, b?: unknown, headers?: Record<string, string>): Promise<Reply> => this.call('POST', p, b ?? {}, headers);
  put = (p: string, b?: unknown, headers?: Record<string, string>): Promise<Reply> => this.call('PUT', p, b ?? {}, headers);
  patch = (p: string, b?: unknown, headers?: Record<string, string>): Promise<Reply> => this.call('PATCH', p, b ?? {}, headers);
  del = (p: string, b?: unknown, headers?: Record<string, string>): Promise<Reply> => this.call('DELETE', p, b, headers);
}

export const PASSWORD = 'Tr0ub4dor-and-3-horses';

/** An account made directly in the database (registration is limited to a few per hour and an address). */
export function addUser(h: Harness, login: string, password = PASSWORD): { id: string; login: string; password: string } {
  const { salt, hash, params } = hashPasswordSync(password);
  const row = h.ctx.repos.users.create(login, null, salt, hash, params);
  return { id: row.id, login, password };
}

/** A client signed in to an existing account through the real endpoint. */
export async function signIn(h: Harness, login: string, password = PASSWORD): Promise<Client> {
  const c = new Client(h.base);
  const r = await c.post('/api/auth/login', { login, password });
  if (r.status !== 200) throw new Error(`sign-in as ${login} failed: ${r.status} ${JSON.stringify(r.json)}`);
  return c;
}

/** Every table of the database as one string (blobs as text and as hex): to prove that a secret is nowhere in it. */
export function dumpDatabase(h: Harness): string {
  const tables = (h.ctx.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as Array<{ name: string }>).map((t) => t.name);
  const out: string[] = [];
  for (const t of tables) {
    for (const row of h.ctx.db.prepare(`SELECT * FROM "${t}"`).all() as Array<Record<string, unknown>>) {
      for (const v of Object.values(row)) {
        if (v instanceof Uint8Array) out.push(Buffer.from(v).toString('latin1'), Buffer.from(v).toString('hex'));
        else out.push(String(v));
      }
    }
  }
  return out.join('\n');
}

export const OWNER_KEY = 'quartz-lantern-47-harbor-moss';

/** A client signed in as the owner through the real endpoint. */
export async function ownerIn(h: Harness, key = OWNER_KEY): Promise<Client> {
  const c = new Client(h.base);
  const r = await c.post('/api/owner/login', { key });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return c;
}

/** One number out of the database: `SELECT COUNT(*) AS n ...`. */
export const count = (h: Harness, sql: string, ...args: Array<string | number>): number => Number((h.ctx.db.prepare(sql).get(...args) as { n: number }).n);
