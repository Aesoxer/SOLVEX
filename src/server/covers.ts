import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { coverFileSchema } from '../shared/schemas.ts';
import type { CoverEntry } from '../shared/schemas.ts';
import type { Textbook } from '../shared/types.ts';
import type { Config } from './config.ts';
import type { Logger } from './logger.ts';

/**
 * Covers of the textbooks. The images belong to the publishers, so nothing is stored in the repository:
 * data/covers.json only says where each cover can be fetched from. This service fetches an image on demand
 * from an allowed host, checks that it really is an image, keeps a copy on disk for a while and serves it from
 * the app's own address. The browser therefore never talks to the other site (no third-party requests, the
 * page security policy stays strict).
 */

export type CoverSize = 'small' | 'large';
export interface CoverImage {
  body: Buffer;
  type: string;
  etag: string;
}
export interface CoverService {
  enabled: boolean;
  /** how many textbooks have a known cover */
  count: number;
  has(id: string): boolean;
  /** adds `cover: { source }` to a textbook when its cover is known (and `cover: null` otherwise) */
  decorate(book: Textbook): Textbook;
  get(id: string, size: CoverSize): Promise<CoverImage | null>;
}

export type FetchLike = (url: string, init: { redirect: 'manual'; signal: AbortSignal; headers: Record<string, string> }) => Promise<Response>;

/** https only, no credentials, standard port, and the host (or its parent domain) is in the allow-list. */
export function hostAllowed(raw: string, hosts: string[]): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return false;
  const h = u.hostname.toLowerCase();
  return hosts.some((d) => h === d || h.endsWith(`.${d}`));
}

/** The type is decided by the first bytes, never by what the other server claims. */
export function sniffImage(b: Buffer): string | null {
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  const gif = b.subarray(0, 6).toString('latin1');
  if (gif === 'GIF87a' || gif === 'GIF89a') return 'image/gif';
  return null;
}

const NEGATIVE_MS = 10 * 60_000;
const MAX_HOPS = 3;
const PARALLEL = 4;

export function loadCoverEntries(file: string, hosts: string[], log: Logger): Map<string, CoverEntry> {
  const out = new Map<string, CoverEntry>();
  if (!existsSync(file)) {
    log.warn('covers file not found, the app will draw its own covers', { file });
    return out;
  }
  let parsed;
  try {
    parsed = coverFileSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')));
  } catch (e) {
    log.error('covers file is not valid JSON', { err: (e as Error).message });
    return out;
  }
  if (!parsed.success) {
    log.error('covers file does not match the expected shape', { issue: parsed.error.issues[0]?.message ?? '' });
    return out;
  }
  for (const [id, e] of Object.entries(parsed.data.items)) {
    if (!hostAllowed(e.url, hosts) || (e.small && !hostAllowed(e.small, hosts))) {
      log.warn('cover skipped: host is not allowed', { id });
      continue;
    }
    out.set(id, e);
  }
  return out;
}

export function createCoverService(opts: { config: Config; log: Logger; fetchImpl?: FetchLike; entries?: Map<string, CoverEntry> }): CoverService {
  const { config, log } = opts;
  const c = config.covers;
  const fetchImpl: FetchLike = opts.fetchImpl ?? ((url, init) => fetch(url, init));
  const entries = c.enabled ? (opts.entries ?? loadCoverEntries(c.file, c.hosts, log)) : new Map<string, CoverEntry>();
  const inflight = new Map<string, Promise<CoverImage | null>>();
  const failedUntil = new Map<string, number>();
  let active = 0;
  const waiting: Array<() => void> = [];

  async function slot<T>(fn: () => Promise<T>): Promise<T> {
    if (active >= PARALLEL) await new Promise<void>((r) => waiting.push(r));
    active++;
    try {
      return await fn();
    } finally {
      active--;
      waiting.shift()?.();
    }
  }

  async function download(url: string): Promise<Buffer> {
    let current = url;
    for (let hop = 0; hop <= MAX_HOPS; hop++) {
      if (!hostAllowed(current, c.hosts)) throw new Error('host is not allowed');
      const res = await fetchImpl(current, {
        redirect: 'manual',
        signal: AbortSignal.timeout(c.timeoutMs),
        headers: { Accept: 'image/*', 'User-Agent': `SOLVEX/${config.version} (textbook cover cache)` },
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) throw new Error('redirect without a location');
        current = new URL(loc, current).toString();
        continue;
      }
      if (!res.ok) throw new Error(`upstream answered ${res.status}`);
      if (Number(res.headers.get('content-length') ?? 0) > c.maxBytes) throw new Error('image is too large');
      const reader = res.body?.getReader();
      if (!reader) throw new Error('empty body');
      const chunks: Buffer[] = [];
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > c.maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw new Error('image is too large');
        }
        chunks.push(Buffer.from(value));
      }
      return Buffer.concat(chunks);
    }
    throw new Error('too many redirects');
  }

  const fileFor = (url: string): string => join(c.cacheDir, createHash('sha256').update(url).digest('hex').slice(0, 32));
  const pack = (body: Buffer, type: string): CoverImage => ({ body, type, etag: `"${createHash('sha1').update(body).digest('hex').slice(0, 20)}"` });

  function readCached(url: string): { image: CoverImage; fresh: boolean } | null {
    const f = fileFor(url);
    try {
      const st = statSync(f);
      const body = readFileSync(f);
      const type = sniffImage(body);
      if (!type) return null;
      return { image: pack(body, type), fresh: Date.now() - st.mtimeMs < c.ttlDays * 86400_000 };
    } catch {
      return null;
    }
  }

  async function load(url: string): Promise<CoverImage | null> {
    const cached = readCached(url);
    if (cached?.fresh) return cached.image;
    if ((failedUntil.get(url) ?? 0) > Date.now()) return cached?.image ?? null;
    try {
      const body = await slot(() => download(url));
      const type = sniffImage(body);
      if (!type) throw new Error('the answer is not an image');
      try {
        mkdirSync(c.cacheDir, { recursive: true });
        const f = fileFor(url);
        writeFileSync(`${f}.tmp`, body);
        renameSync(`${f}.tmp`, f);
      } catch (e) {
        log.warn('cover cache is not writable', { err: (e as Error).message });
      }
      failedUntil.delete(url);
      return pack(body, type);
    } catch (e) {
      failedUntil.set(url, Date.now() + NEGATIVE_MS);
      if (failedUntil.size > 500) failedUntil.delete(failedUntil.keys().next().value as string);
      log.warn('cover fetch failed', { err: (e as Error).message, host: safeHost(url) });
      return cached?.image ?? null; // an old copy is better than none
    }
  }

  return {
    enabled: c.enabled && entries.size > 0,
    count: entries.size,
    has: (id) => entries.has(id),
    decorate(book) {
      const e = entries.get(book.id);
      return { ...book, cover: e ? { source: e.source } : null };
    },
    get(id, size) {
      const e = entries.get(id);
      if (!e) return Promise.resolve(null);
      const url = size === 'small' ? (e.small ?? e.url) : e.url;
      let p = inflight.get(url);
      if (!p) {
        p = load(url).finally(() => inflight.delete(url));
        inflight.set(url, p);
      }
      return p;
    },
  };
}

function safeHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '?';
  }
}
