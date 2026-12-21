/**
 * Keeping the data through restarts.
 *
 * Render's free plan wipes the server's disk whenever the service restarts, sleeps or is redeployed, so a SQLite file on that disk loses every
 * account and every history entry. This module keeps a COPY of the database outside the server (Cloudflare KV: free, and the account is already
 * there for Workers AI) and puts it back when the server starts.
 *
 *   start    prepare(): read the copy's manifest, decide (see `decide`), restore the database file from it before the database is opened;
 *            when the copy cannot be read the server never starts "fresh" on top of it (that would overwrite the data at the next copy):
 *            it runs in a blocked mode (nothing is written for people) and tries again, and restarts itself once the copy can be read
 *   running  attach(db): every few minutes, when something changed, a consistent snapshot (VACUUM INTO) is gzipped and uploaded; the manifest
 *            is written last, so a copy is either whole or invisible; the current and the previous copy are kept
 *   stop     flush(): the last changes are saved when the service is told to stop (SIGTERM), and the manifest says "clean" so that the next
 *            run, which may already be starting while this one stops, knows that it can restore without losing anything
 *
 * Rules this file keeps:
 *   - a copy is never overwritten by something that does not descend from it (lineage + sequence number + the id of the copy that this run saw last);
 *   - nothing is written to the storage in a loop: a daily budget of writes (Cloudflare's free plan allows 1,000 a day, one per second per key);
 *   - a failure is shown to the owner (status()), never swallowed, and never makes the server delete or replace what it cannot verify.
 *
 * The copy is not encrypted: it holds what the database holds (password hashes, hashed session tokens, history). It lives in the owner's own
 * Cloudflare account and is as private as the API token that can read it.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';
import { z } from 'zod';
import type { Health, StorageStatus } from '../shared/owner.ts';
import type { Config } from './config.ts';
import { SCHEMA_VERSION } from './db.ts';
import type { Db } from './db.ts';
import type { Logger } from './logger.ts';

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);

// ── the places a copy can live ───────────────────────────────────────────────

export type StoreErrorKind = 'auth' | 'config' | 'rate' | 'network' | 'server' | 'other';

export class StoreError extends Error {
  kind: StoreErrorKind;
  status: number | null;
  constructor(message: string, kind: StoreErrorKind, status: number | null = null) {
    super(message);
    this.name = 'StoreError';
    this.kind = kind;
    this.status = status;
  }
  /** another try may work */
  get transient(): boolean {
    return this.kind === 'rate' || this.kind === 'network' || this.kind === 'server';
  }
}

/** A key-value place for text. `get` answers null for a key that is not there and throws a StoreError for anything else. */
export interface BlobStore {
  readonly kind: 'cloudflare-kv' | 'file';
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface KvOptions {
  apiBase: string;
  accountId: string;
  namespaceId: string;
  token: string;
  prefix?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

/** What Cloudflare said, in words the owner can act on. The token is never part of a message. */
function kvFailure(status: number, text: string): StoreError {
  let detail = '';
  try {
    const j = JSON.parse(text) as { errors?: Array<{ message?: string }> };
    detail = String(j.errors?.[0]?.message ?? '').slice(0, 200);
  } catch {
    /* not JSON */
  }
  const tail = detail ? `: ${detail}` : '';
  if (status === 401 || status === 403) return new StoreError(`Cloudflare не принял токен (${status})${tail}. Токену нужно право «Workers KV Storage: Edit».`, 'auth', status);
  if (status === 404) return new StoreError(`Cloudflare не нашёл пространство KV (404)${tail}. Проверьте STORAGE_KV_NAMESPACE_ID и CLOUDFLARE_ACCOUNT_ID.`, 'config', status);
  if (status === 429) return new StoreError(`Cloudflare просит подождать (429)${tail}`, 'rate', status);
  if (status >= 500) return new StoreError(`Cloudflare отвечает ошибкой ${status}${tail}`, 'server', status);
  return new StoreError(`Cloudflare ответил ${status}${tail}`, 'other', status);
}

async function kvCall(f: typeof fetch, token: string, method: string, url: string, body: string | undefined, timeoutMs: number): Promise<{ status: number; text: string }> {
  try {
    const res = await f(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { 'Content-Type': 'application/octet-stream' } : {}) },
      ...(body !== undefined ? { body } : {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
    return { status: res.status, text: await res.text() };
  } catch (e) {
    const name = e instanceof Error ? e.name : '';
    throw new StoreError(name === 'TimeoutError' || name === 'AbortError' ? 'Cloudflare не ответил вовремя' : 'нет связи с Cloudflare', 'network');
  }
}

export function cloudflareKvStore(o: KvOptions): BlobStore {
  const f = o.fetchFn ?? fetch;
  const prefix = o.prefix ?? '';
  const timeoutMs = o.timeoutMs ?? 60_000;
  const url = (key: string): string => `${o.apiBase}/accounts/${encodeURIComponent(o.accountId)}/storage/kv/namespaces/${encodeURIComponent(o.namespaceId)}/values/${encodeURIComponent(prefix + key)}`;
  return {
    kind: 'cloudflare-kv',
    async get(key) {
      const r = await kvCall(f, o.token, 'GET', url(key), undefined, timeoutMs);
      if (r.status === 200) return r.text;
      if (r.status === 404) return null;
      throw kvFailure(r.status, r.text);
    },
    async put(key, value) {
      const r = await kvCall(f, o.token, 'PUT', url(key), value, timeoutMs);
      if (r.status !== 200) throw kvFailure(r.status, r.text);
      try {
        if ((JSON.parse(r.text) as { success?: boolean }).success === false) throw kvFailure(400, r.text);
      } catch (e) {
        if (e instanceof StoreError) throw e;
      }
    },
    async delete(key) {
      const r = await kvCall(f, o.token, 'DELETE', url(key), undefined, timeoutMs);
      if (r.status !== 200 && r.status !== 404) throw kvFailure(r.status, r.text);
    },
  };
}

/**
 * The id of the KV namespace called `title`, made when it does not exist yet. Needs a token with «Workers KV Storage: Edit».
 * It saves the owner from copying a 32-character id on a phone.
 */
export async function resolveKvNamespace(o: { apiBase: string; accountId: string; token: string; title: string; fetchFn?: typeof fetch; timeoutMs?: number }): Promise<string> {
  const f = o.fetchFn ?? fetch;
  const t = o.timeoutMs ?? 30_000;
  const base = `${o.apiBase}/accounts/${encodeURIComponent(o.accountId)}/storage/kv/namespaces`;
  for (let page = 1; page <= 20; page++) {
    const r = await kvCall(f, o.token, 'GET', `${base}?per_page=100&page=${page}`, undefined, t);
    if (r.status !== 200) throw kvFailure(r.status, r.text);
    let j: { result?: Array<{ id?: string; title?: string }>; result_info?: { total_pages?: number } };
    try {
      j = JSON.parse(r.text) as typeof j;
    } catch {
      throw new StoreError('Cloudflare прислал непонятный список пространств KV', 'other', r.status);
    }
    const hit = (j.result ?? []).find((n) => n.title === o.title && typeof n.id === 'string');
    if (hit?.id) return hit.id;
    if (page >= (j.result_info?.total_pages ?? 1)) break;
  }
  const made = await kvCall(f, o.token, 'POST', base, JSON.stringify({ title: o.title }), t);
  // the same title is refused when a parallel start has just made it: look once more
  if (made.status === 400 || made.status === 409) {
    const again = await kvCall(f, o.token, 'GET', `${base}?per_page=100`, undefined, t);
    if (again.status === 200) {
      const hit = ((JSON.parse(again.text) as { result?: Array<{ id?: string; title?: string }> }).result ?? []).find((n) => n.title === o.title && typeof n.id === 'string');
      if (hit?.id) return hit.id;
    }
  }
  if (made.status !== 200 && made.status !== 201) throw kvFailure(made.status, made.text);
  const id = (JSON.parse(made.text) as { result?: { id?: string } }).result?.id;
  if (!id) throw new StoreError('Cloudflare не вернул id нового пространства KV', 'other', made.status);
  return id;
}

/** A folder: for a mounted volume or for tests. Files are written whole (temp file, then rename). */
export function fileStore(dir: string): BlobStore {
  const path = (key: string): string => join(dir, encodeURIComponent(key));
  return {
    kind: 'file',
    async get(key) {
      try {
        return await readFile(path(key), 'utf8');
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw new StoreError(`не удалось прочитать файл копии: ${(e as Error).message}`, 'other');
      }
    },
    async put(key, value) {
      try {
        await mkdir(dir, { recursive: true });
        const tmp = `${path(key)}.${randomBytes(4).toString('hex')}.tmp`;
        await writeFile(tmp, value, 'utf8');
        await rename(tmp, path(key));
      } catch (e) {
        throw new StoreError(`не удалось записать файл копии: ${(e as Error).message}`, 'other');
      }
    },
    async delete(key) {
      await rm(path(key), { force: true });
    },
  };
}

// ── what is written ──────────────────────────────────────────────────────────

const copySchema = z.object({
  gen: z.string().min(4).max(40),
  chunks: z.number().int().min(1).max(500),
  bytes: z.number().int().min(0),
  rawBytes: z.number().int().min(1),
  sha256: z.string().length(64),
  at: z.string(),
  seq: z.number().int().min(0),
});
export type CopyInfo = z.infer<typeof copySchema>;

const manifestSchema = z.object({
  v: z.literal(1),
  /** one id for the whole life of the data: copies of the same life belong together, copies of another life do not */
  lineage: z.string().min(8).max(64),
  /** how many copies this life has made; every copy is one more than the one before */
  seq: z.number().int().min(0),
  current: copySchema,
  prev: copySchema.nullable(),
  /** the run that wrote this manifest */
  instance: z.string().min(4).max(40),
  /** true: that run has handed everything over (it was told to stop and saved its changes); false: it may hold changes the copy does not have */
  clean: z.boolean(),
  schema: z.number().int().min(1),
  writes: z.object({ day: z.string(), n: z.number().int().min(0) }),
});
export type Manifest = z.infer<typeof manifestSchema>;

/** What the database file on this disk says about itself (null: there is none, or it holds nothing). */
export interface LocalMeta {
  lineage: string | null;
  seq: number;
  schema: number;
}

export type Decision = { action: 'fresh' } | { action: 'restore' } | { action: 'adopt-local' } | { action: 'keep-local' } | { action: 'conflict'; why: string };

/**
 * The one place that decides what a start does. The copy in the storage is `remote`, the database file on this disk is `local`.
 *   nothing anywhere ......... fresh
 *   only the copy ............ restore it
 *   only the disk ............ the disk becomes the first copy
 *   both, one life ........... the disk stays when it is as new as the copy (its sequence number is not lower), otherwise the copy is newer: conflict
 *   both, two lives .......... conflict (unless STORAGE_CONFLICT says who wins)
 */
export function decide(local: LocalMeta | null, remote: Manifest | null, conflict: 'stop' | 'remote' | 'local'): Decision {
  if (remote === null) return local === null ? { action: 'fresh' } : { action: 'adopt-local' };
  if (local === null) return { action: 'restore' };
  if (local.schema > SCHEMA_VERSION) return { action: 'conflict', why: `база на диске сделана более новой версией приложения (схема ${local.schema}, у этой сборки ${SCHEMA_VERSION})` };
  let why: string | null = null;
  if (local.lineage === null || local.lineage !== remote.lineage) why = 'база на диске и копия в хранилище — это разные данные (у них разное происхождение)';
  else if (local.seq < remote.seq) why = `копия в хранилище новее базы на диске (копия №${remote.seq}, на диске №${local.seq})`;
  if (why === null) return { action: 'keep-local' };
  if (conflict === 'remote') return { action: 'restore' };
  if (conflict === 'local') return { action: 'adopt-local' };
  return { action: 'conflict', why };
}

// ── the service ──────────────────────────────────────────────────────────────

export interface SnapshotResult {
  generation: string;
  bytes: number;
  rawBytes: number;
  chunks: number;
  writes: number;
  at: string;
  verified: boolean;
}

export interface Storage {
  /** a copy outside the server was asked for (even when something is still missing for it) */
  readonly wanted: boolean;
  /** before the database is opened: put the copy back when the disk has none */
  prepare(): Promise<void>;
  /** after the database is open: start watching it */
  attach(db: Db): void;
  status(): StorageStatus;
  /** the copy cannot be reached or restored: nothing that people write is accepted (it could not be kept) */
  blocked(): boolean;
  /** a copy outside the server exists and is in working order */
  durable(): boolean;
  /** the owner's "save a copy now": always makes one, and (with verify) reads it back and compares */
  snapshotNow(opts?: { verify?: boolean }): Promise<SnapshotResult>;
  /** when the service is told to stop: save the last changes and hand over */
  flush(): Promise<void>;
  close(): void;
  /** one round of what the timer does (tests call it by hand) */
  tick(): Promise<void>;
}

export interface StorageDeps {
  log: Logger;
  /** tests give their own place */
  store?: BlobStore;
  fetchFn?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** the server cannot go on with what it holds (a newer copy appeared, or the copy became readable after a blocked start): it should restart */
  onRestartNeeded?: (why: string) => void;
  /** tests drive the rounds by hand */
  autoStart?: boolean;
}

const CHUNK_CHARS = 3_000_000;
const MAX_RAW_BYTES = 80 * 1024 * 1024;
/** Cloudflare allows one write per second to the same key */
const SAME_KEY_GAP_MS = 1100;
const FIRST_COPY_DELAY_MS = 8000;
const RETRY_AFTER_FAILURE_MS = 60_000;
const RETRY_AFTER_CONFIG_FAILURE_MS = 300_000;
const TICK_MS = 30_000;
const FLUSH_OVER_BUDGET = 200;

const utcDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const nextUtcMidnight = (ms: number): number => Date.parse(`${utcDay(ms)}T00:00:00Z`) + 86_400_000;
const sha256 = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const defaultSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function readMeta(db: DatabaseSync): LocalMeta | null {
  const tables = (db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'").get() as { n: number }).n;
  if (tables === 0) return null;
  const get = (k: string): string | undefined => {
    try {
      return (db.prepare('SELECT value FROM meta WHERE key = ?').get(k) as { value: string } | undefined)?.value;
    } catch {
      return undefined;
    }
  };
  let schema = 0;
  try {
    schema = Number((db.prepare('SELECT MAX(version) AS v FROM schema_version').get() as { v: number | null }).v ?? 0);
  } catch {
    schema = 0;
  }
  return { lineage: get('storage_lineage') ?? null, seq: Number(get('storage_seq') ?? 0) || 0, schema };
}

export function createStorage(config: Config, deps: StorageDeps): Storage {
  return new StorageService(config, deps);
}

class StorageService implements Storage {
  private readonly cfg: Config['storage'];
  private readonly dbPath: string;
  private readonly log: Logger;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly fetchFn: typeof fetch | undefined;
  private readonly onRestartNeeded: ((why: string) => void) | undefined;
  private readonly autoStart: boolean;
  private readonly instance = randomBytes(6).toString('hex');
  private readonly prefix: string;

  readonly wanted: boolean;
  private store: BlobStore | null;
  /** what is missing for a copy that was asked for (empty: nothing) */
  private missing: string[] = [];

  private db: Db | null = null;
  private timer: NodeJS.Timeout | null = null;
  private busy: Promise<unknown> | null = null;

  /** the manifest as this run last saw it in the storage (read, or written by this run) */
  private manifest: Manifest | null = null;
  /** the id of the copy that this run expects to find in the storage: a string, null (none yet), or undefined (not known: the storage has not been read) */
  private expected: string | null | undefined = undefined;
  private lineage: string | null = null;
  private seq = 0;
  private claimed = false;
  private forceDirty = false;
  private baseline = 0;

  private blockedReason: string | null = null;
  /** unreadable: the copy could not be read at start (tried again later); conflict / newer: it must not be retried, a person or a restart decides */
  private blockKind: 'unreadable' | 'conflict' | 'newer' | null = null;
  private restored: StorageStatus['restored'] = 'none';
  private note: string | null = null;
  private lastError: string | null = null;
  private lastErrorKind: StoreErrorKind | null = null;
  private lastSnapshotAt: number | null = null;
  private lastSnapshotBytes: number | null = null;
  private snapshots = 0;
  private lastAttemptAt = 0;
  private attachedAt = 0;
  private lastManifestPutAt = 0;
  private lastBootTryAt = 0;
  private lastWritesPerSnapshot = 2;
  private writes: { day: string; n: number } = { day: '', n: 0 };
  private restartAsked = false;

  constructor(config: Config, deps: StorageDeps) {
    this.cfg = config.storage;
    this.dbPath = config.dbPath;
    this.log = deps.log;
    this.now = deps.now ?? Date.now;
    this.sleep = deps.sleep ?? defaultSleep;
    this.fetchFn = deps.fetchFn;
    this.onRestartNeeded = deps.onRestartNeeded;
    this.autoStart = deps.autoStart ?? true;
    this.prefix = `${config.storage.kv.prefix}:`;
    this.wanted = deps.store !== undefined || config.storage.provider !== 'none';
    this.store = deps.store ?? null;
    if (!this.store && this.cfg.provider === 'file') {
      if (this.cfg.dir) this.store = fileStore(this.cfg.dir);
      else this.missing.push('STORAGE_DIR');
    }
    if (!this.store && this.cfg.provider === 'cloudflare-kv') {
      if (!this.cfg.kv.accountId) this.missing.push('CLOUDFLARE_ACCOUNT_ID');
      if (!this.cfg.kv.token) this.missing.push('STORAGE_KV_API_TOKEN (или CLOUDFLARE_API_TOKEN)');
      // the namespace is looked up (and made) in prepare(), so only the account and the token are needed to begin with
    }
  }

  private get manifestKey(): string {
    return `${this.prefix}manifest`;
  }
  private chunkKey(gen: string, i: number): string {
    return `${this.prefix}g:${gen}:${i}`;
  }
  private get configured(): boolean {
    return this.store !== null || (this.cfg.provider === 'cloudflare-kv' && this.missing.length === 0);
  }

  // ── start ────────────────────────────────────────────────────────────────

  async prepare(): Promise<void> {
    if (!this.wanted) return;
    if (this.missing.length) {
      this.note = `Копия вне сервера включена, но не хватает: ${this.missing.join(', ')}. Пока копия не делается.`;
      this.log.warn('storage: not configured', { missing: this.missing.join(', ') });
      return;
    }
    await this.boot();
  }

  /** The place itself. For Cloudflare the namespace is looked up by its title (and made when there is none) unless its id was given. */
  private async buildStore(): Promise<void> {
    if (this.store) return;
    const kv = this.cfg.kv;
    const f = this.fetchFn ? { fetchFn: this.fetchFn } : {};
    const id = kv.namespaceId || (await resolveKvNamespace({ apiBase: kv.apiBase, accountId: kv.accountId, token: kv.token, title: kv.namespaceTitle, ...f }));
    this.store = cloudflareKvStore({ apiBase: kv.apiBase, accountId: kv.accountId, namespaceId: id, token: kv.token, ...f });
  }

  /**
   * The database file on this disk, looked at without opening it for the app. 'notadb' = a file that is not a database (or is damaged beyond
   * reading); it is kept aside, never replaced silently. Any other trouble (locked, no permission) throws: the file may be perfectly good.
   */
  private readLocal(): LocalMeta | null | 'notadb' {
    if (this.dbPath === ':memory:' || !existsSync(this.dbPath) || statSync(this.dbPath).size === 0) return null;
    let probe: DatabaseSync | null = null;
    try {
      probe = new DatabaseSync(this.dbPath, { readOnly: true });
      return readMeta(probe);
    } catch (e) {
      const code = (e as { errcode?: number }).errcode;
      if (code === 26 || code === 11 || /not a database|malformed/i.test(messageOf(e))) return 'notadb';
      throw new StoreError(`не удалось прочитать базу на диске: ${messageOf(e)}`, 'other');
    } finally {
      try {
        probe?.close();
      } catch {
        /* nothing to close */
      }
    }
  }

  private async readManifest(): Promise<Manifest | null> {
    const store = this.store as BlobStore;
    const text = await this.retry(() => store.get(this.manifestKey));
    if (text === null) return null;
    try {
      return manifestSchema.parse(JSON.parse(text));
    } catch {
      // a manifest that is there but cannot be understood is NOT "no copy": starting fresh over it would destroy the data
      throw new StoreError('в хранилище лежит повреждённый или непонятный манифест копии', 'other');
    }
  }

  private async retry<T>(fn: () => Promise<T>, tries = 3): Promise<T> {
    let last: unknown;
    for (let i = 0; i < tries; i++) {
      try {
        return await fn();
      } catch (e) {
        last = e;
        if (!(e instanceof StoreError) || !e.transient || i === tries - 1) break;
        await this.sleep(700 * 2 ** i);
      }
    }
    throw last;
  }

  /** Proves that the storage can be written and read back: a 404 for the manifest means "no copy" only when the place itself works. */
  private async probe(): Promise<void> {
    const store = this.store as BlobStore;
    const key = `${this.prefix}probe`;
    const value = randomBytes(6).toString('hex');
    await this.retry(() => store.put(key, value));
    this.countWrite(1);
    const back = await this.retry(() => store.get(key));
    if (back !== value) throw new StoreError('хранилище приняло запись, но прочитать её обратно не удалось', 'other');
  }

  private async boot(): Promise<void> {
    let local: LocalMeta | null | 'notadb';
    let remote: Manifest | null;
    try {
      await this.buildStore();
      local = this.readLocal();
      remote = await this.readManifest();
      if (remote === null) await this.probe();
    } catch (e) {
      await this.bootFailed(e);
      return;
    }
    if (remote !== null && remote.instance !== this.instance && !remote.clean) remote = await this.waitForHandover(remote);
    await this.apply(local, remote);
  }

  /** The previous run may still be running (a deploy starts the new one first). It saves its changes when it is told to stop: wait for that. */
  private async waitForHandover(first: Manifest): Promise<Manifest> {
    const until = this.now() + this.cfg.bootWaitSec * 1000;
    let cur = first;
    if (this.cfg.bootWaitSec > 0) this.log.info('storage: the previous run has not handed the data over yet, waiting', { upToSec: this.cfg.bootWaitSec });
    const poll = Math.max(50, Math.min(3000, (this.cfg.bootWaitSec * 1000) / 4));
    while (!cur.clean && this.now() < until) {
      await this.sleep(poll);
      try {
        cur = (await this.readManifest()) ?? cur;
      } catch {
        break;
      }
    }
    if (!cur.clean) this.log.warn('storage: the previous run did not hand the data over in time; the last saved copy is used');
    return cur;
  }

  private async apply(found: LocalMeta | null | 'notadb', remote: Manifest | null): Promise<void> {
    let local: LocalMeta | null = null;
    if (found === 'notadb') {
      // a file that is not a database: kept for a human, never read or replaced silently
      this.setAside(`не база данных: ${this.dbPath}`);
    } else local = found;
    const d = decide(local, remote, this.cfg.conflict);
    if (d.action === 'conflict') {
      this.block('conflict', `Конфликт копий: ${d.why}. Чтобы ничего не затереть, сервер ничего не сохраняет. Решите, какие данные верные: STORAGE_CONFLICT=remote (взять копию из хранилища) или local (взять базу с диска).`);
      this.restored = 'failed';
      this.log.error('storage: conflict', { why: d.why });
      return;
    }
    if (d.action === 'restore') {
      try {
        const copy = await this.restore(remote as Manifest, local !== null);
        this.restored = 'restored';
        this.note = `Данные восстановлены из копии от ${copy.at.slice(0, 16).replace('T', ' ')} UTC (№${copy.seq}).`;
        this.log.info('storage: restored from the copy', { gen: copy.gen, seq: copy.seq, bytes: copy.rawBytes });
      } catch (e) {
        await this.bootFailed(e);
        return;
      }
    }
    this.manifest = remote;
    this.expected = remote ? remote.current.gen : null;
    this.lineage = remote?.lineage ?? null;
    this.seq = remote?.seq ?? 0;
    // the probe write of a first start is already in today's count
    this.writes = remote && remote.writes.day === utcDay(this.now()) ? { ...remote.writes } : { day: utcDay(this.now()), n: this.writesToday() };
    if (d.action === 'fresh') {
      this.restored = 'fresh';
      this.note = 'Копии в хранилище ещё не было. Первая будет сделана после первого изменения данных.';
    } else if (d.action === 'adopt-local') {
      // the database on this disk goes into the storage as the first copy (or replaces the one of another life, when the owner said so)
      this.forceDirty = true;
      this.lineage = null;
      this.note = remote ? 'База на диске заменит копию в хранилище (STORAGE_CONFLICT=local).' : 'На диске есть база, копии в хранилище ещё нет: первая будет сделана сейчас.';
    } else if (d.action === 'keep-local') {
      this.forceDirty = true;
      this.note = 'База на диске не старше копии в хранилище, поэтому используется она; копия будет обновлена.';
    }
  }

  private block(kind: 'unreadable' | 'conflict' | 'newer', why: string): void {
    this.blockKind = kind;
    this.blockedReason = why;
    this.lastError = why;
  }

  private setAside(why: string): void {
    if (this.dbPath === ':memory:' || !existsSync(this.dbPath)) return;
    const aside = `${this.dbPath}.bak-${new Date(this.now()).toISOString().replace(/[:.]/g, '-')}`;
    try {
      // fold what the write-ahead log holds into the file first, so the kept file is whole
      try {
        const c = new DatabaseSync(this.dbPath);
        c.exec('PRAGMA wal_checkpoint(TRUNCATE)');
        c.close();
      } catch {
        /* a file that is not a database cannot be checkpointed */
      }
      renameSync(this.dbPath, aside);
      for (const ext of ['-wal', '-shm']) rmSync(`${this.dbPath}${ext}`, { force: true });
      this.log.warn('storage: the database file on the disk was set aside', { why, to: aside });
    } catch (e) {
      this.log.error('storage: could not set the database file aside', { err: messageOf(e) });
    }
  }

  private async bootFailed(e: unknown): Promise<void> {
    const err = e instanceof StoreError ? e : new StoreError(messageOf(e), 'other');
    this.lastError = err.message;
    this.lastErrorKind = err.kind;
    this.lastBootTryAt = this.now();
    let usableLocal = false;
    try {
      const l = this.readLocal();
      usableLocal = l !== null && l !== 'notadb';
    } catch {
      usableLocal = false;
    }
    this.log.error('storage: the copy could not be read at start', { err: err.message, kind: err.kind, localDb: usableLocal });
    if (usableLocal) {
      // there is a database on this disk (a volume): work with it, but make no copies until the storage can be read and the two compared
      this.expected = undefined;
      this.note = 'Хранилище сейчас недоступно: сервер работает с базой на диске и не делает копий, пока не сможет прочитать хранилище.';
      return;
    }
    this.restored = 'failed';
    this.block('unreadable', `Копию данных не удалось прочитать: ${err.message}`);
  }

  // ── bringing a copy back ─────────────────────────────────────────────────

  private async fetchCopy(c: CopyInfo): Promise<Buffer> {
    const store = this.store as BlobStore;
    const parts: string[] = [];
    for (let i = 0; i < c.chunks; i++) {
      const part = await this.retry(() => store.get(this.chunkKey(c.gen, i)));
      if (part === null) throw new StoreError(`в хранилище нет части ${i + 1} из ${c.chunks} копии ${c.gen}`, 'other');
      parts.push(part);
    }
    const raw = await gunzipAsync(Buffer.from(parts.join(''), 'base64'));
    if (raw.length !== c.rawBytes || sha256(raw) !== c.sha256) throw new StoreError(`копия ${c.gen} не прошла проверку контрольной суммы`, 'other');
    return raw;
  }

  /** Writes the database file from the newest copy that passes its checks (the current one, else the one before it). */
  private async restore(m: Manifest, hadLocal: boolean): Promise<CopyInfo> {
    if (this.dbPath === ':memory:') throw new StoreError('восстановить копию нельзя: база создаётся в памяти', 'config');
    let last: unknown = null;
    for (const c of [m.current, m.prev]) {
      if (!c) continue;
      try {
        const raw = await this.fetchCopy(c);
        await this.install(raw, hadLocal);
        return c;
      } catch (e) {
        last = e;
        this.log.warn('storage: a copy could not be used', { gen: c.gen, err: messageOf(e) });
      }
    }
    throw last instanceof Error ? last : new StoreError('копию восстановить не удалось', 'other');
  }

  private async install(raw: Buffer, hadLocal: boolean): Promise<void> {
    mkdirSync(dirname(this.dbPath), { recursive: true });
    const tmp = `${this.dbPath}.restore-${randomBytes(3).toString('hex')}`;
    await writeFile(tmp, raw);
    let check: DatabaseSync | null = null;
    try {
      check = new DatabaseSync(tmp, { readOnly: true });
      const q = check.prepare('PRAGMA quick_check').get() as { quick_check?: string } | undefined;
      if (q?.quick_check !== 'ok') throw new StoreError('копия не прошла проверку целостности SQLite', 'other');
      const meta = readMeta(check);
      if (meta === null) throw new StoreError('в копии нет данных', 'other');
      if (meta.schema > SCHEMA_VERSION) throw new StoreError(`копия сделана более новой версией приложения (схема ${meta.schema}, у этой сборки ${SCHEMA_VERSION})`, 'other');
    } catch (e) {
      try {
        check?.close();
      } catch {
        /* closed */
      }
      check = null;
      await rm(tmp, { force: true });
      throw e;
    }
    check.close();
    if (hadLocal) this.setAside('копия из хранилища заменяет базу на диске');
    for (const ext of ['-wal', '-shm']) rmSync(`${this.dbPath}${ext}`, { force: true });
    renameSync(tmp, this.dbPath);
  }

  // ── watching ─────────────────────────────────────────────────────────────

  attach(db: Db): void {
    this.db = db;
    this.attachedAt = this.now();
    if (!this.wanted || this.missing.length) return;
    const meta = {
      get: (k: string): string | undefined => (db.prepare('SELECT value FROM meta WHERE key = ?').get(k) as { value: string } | undefined)?.value,
      set: (k: string, v: string): void => void db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v),
    };
    // the life of the data: a restored database already carries it, a new one gets its own
    const own = meta.get('storage_lineage');
    if (this.lineage === null) this.lineage = own ?? randomUUID();
    if (own !== this.lineage) meta.set('storage_lineage', this.lineage);
    this.seq = Math.max(this.seq, Number(meta.get('storage_seq') ?? 0) || 0);
    this.baseline = this.changes();
    if (this.autoStart) {
      // the timer looks more often than copies are allowed, so that a copy is made when it falls due and not up to a round late
      this.timer = setInterval(() => void this.tick(), Math.min(TICK_MS, Math.max(1000, this.cfg.snapshotMinSec * 250)));
      this.timer.unref();
    }
  }

  private changes(): number {
    return Number((this.db?.prepare('SELECT total_changes() AS n').get() as { n: number } | undefined)?.n ?? 0);
  }

  private dirty(): boolean {
    return this.db !== null && (this.forceDirty || this.changes() > this.baseline);
  }

  private countWrite(n: number): void {
    const day = utcDay(this.now());
    if (this.writes.day !== day) this.writes = { day, n: 0 };
    this.writes.n += n;
  }

  private writesToday(): number {
    return this.writes.day === utcDay(this.now()) ? this.writes.n : 0;
  }

  private interval(): number {
    return Math.max(this.cfg.snapshotMinSec * 1000, Math.ceil((86_400_000 * this.lastWritesPerSnapshot) / this.cfg.dailyWrites));
  }

  /** When the next copy may be made (null: nothing is waiting for one). */
  private nextAt(): number | null {
    if (!this.dirty() || this.blockedReason !== null || this.expected === undefined || !this.store) return null;
    const afterFailure = this.lastAttemptAt && this.lastError ? this.lastAttemptAt + (this.lastErrorKind === 'auth' || this.lastErrorKind === 'config' ? RETRY_AFTER_CONFIG_FAILURE_MS : RETRY_AFTER_FAILURE_MS) : 0;
    const paced = this.lastSnapshotAt === null ? this.attachedAt + Math.min(FIRST_COPY_DELAY_MS, this.cfg.snapshotMinSec * 1000) : this.lastSnapshotAt + this.interval();
    let at = Math.max(paced, afterFailure);
    if (this.writesToday() + this.lastWritesPerSnapshot > this.cfg.dailyWrites) at = Math.max(at, nextUtcMidnight(this.now()));
    return at;
  }

  async tick(): Promise<void> {
    if (!this.db || this.busy || !this.wanted || this.missing.length > 0) return;
    if (this.blockedReason !== null || this.expected === undefined) {
      if ((this.blockKind === null || this.blockKind === 'unreadable') && this.now() - this.lastBootTryAt >= RETRY_AFTER_FAILURE_MS) await this.retryBoot();
      return;
    }
    if (!this.dirty()) return;
    const run = (async () => {
      try {
        // the first change of this run: say so in the storage, so that a run that starts now waits for ours instead of restoring an old copy
        if (!this.claimed && this.manifest?.clean !== false) await this.claim();
        const at = this.nextAt();
        if (at !== null && this.now() >= at) await this.snapshot({ clean: false, verify: false });
      } catch (e) {
        this.fail(e);
      }
    })();
    this.busy = run;
    try {
      await run;
    } finally {
      this.busy = null;
    }
  }

  private fail(e: unknown): void {
    const err = e instanceof StoreError ? e : new StoreError(messageOf(e), 'other');
    this.lastError = err.message;
    this.lastErrorKind = err.kind;
    this.lastAttemptAt = this.now();
    this.log.warn('storage: the copy was not saved', { err: err.message, kind: err.kind });
  }

  /** After a blocked (or disk-only) start: look at the storage again. */
  private async retryBoot(): Promise<void> {
    this.lastBootTryAt = this.now();
    const throwaway = this.blockKind === 'unreadable';
    let remote: Manifest | null;
    try {
      await this.buildStore();
      remote = await this.readManifest();
      if (remote === null) await this.probe();
    } catch (e) {
      const err = e instanceof StoreError ? e : new StoreError(messageOf(e), 'other');
      this.lastError = err.message;
      this.lastErrorKind = err.kind;
      if (this.blockedReason !== null) this.blockedReason = `Копию данных не удалось прочитать: ${err.message}`;
      return;
    }
    if (throwaway && remote !== null) {
      // the database that is open is a throwaway one (nothing was written to it for people): the copy has to be put back, which needs a fresh start
      this.askRestart('хранилище снова доступно: перезапуск, чтобы подхватить копию данных');
      return;
    }
    const local = throwaway || this.db === null ? null : readMeta(this.db as unknown as DatabaseSync);
    const d = decide(local, remote, this.cfg.conflict);
    if (d.action === 'conflict') {
      this.block('conflict', `Конфликт копий: ${d.why}. Чтобы ничего не затереть, сервер ничего не сохраняет.`);
      return;
    }
    if (d.action === 'restore') {
      this.askRestart('в хранилище лежит копия, которой нет на этом диске: перезапуск, чтобы подхватить её');
      return;
    }
    this.blockedReason = null;
    this.blockKind = null;
    this.lastError = null;
    this.lastErrorKind = null;
    this.manifest = remote;
    this.expected = remote ? remote.current.gen : null;
    if (remote && d.action !== 'adopt-local') this.lineage = remote.lineage;
    this.writes = remote && remote.writes.day === utcDay(this.now()) ? { ...remote.writes } : { day: utcDay(this.now()), n: this.writesToday() };
    this.restored = remote ? 'none' : 'fresh';
    this.forceDirty = this.forceDirty || d.action === 'adopt-local' || d.action === 'keep-local';
    this.note = remote ? 'Хранилище снова доступно, копии продолжены.' : 'Копии в хранилище ещё не было. Первая будет сделана после первого изменения данных.';
    this.log.info('storage: the copy is reachable again', { decision: d.action });
  }

  private askRestart(why: string): void {
    if (this.blockedReason === null) this.block('newer', why);
    if (this.restartAsked) return;
    this.restartAsked = true;
    this.log.warn('storage: restart needed', { why });
    this.onRestartNeeded?.(why);
  }

  // ── making a copy ────────────────────────────────────────────────────────

  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = (async () => {
      while (this.busy) await this.busy.catch(() => undefined);
      const p = fn();
      this.busy = p;
      try {
        return await p;
      } finally {
        this.busy = null;
      }
    })();
    return run;
  }

  /** The manifest says "someone is running and may hold changes". One write. */
  private async claim(): Promise<void> {
    if (!this.manifest || this.expected === undefined || this.blockedReason !== null) return;
    if (this.writesToday() + 1 > this.cfg.dailyWrites) return;
    await this.checkRemote();
    await this.putManifest({ ...this.manifest, instance: this.instance, clean: false, writes: this.nextWrites(1) });
    this.claimed = true;
  }

  private nextWrites(n: number): { day: string; n: number } {
    const day = utcDay(this.now());
    return { day, n: (this.writes.day === day ? this.writes.n : 0) + n };
  }

  /** Before anything is written: is the storage still as this run last saw it? Otherwise another run has written there, and ours must not overwrite it. */
  private async checkRemote(): Promise<void> {
    const now = await this.readManifest();
    const gen = now ? now.current.gen : null;
    if (gen === this.expected) return;
    this.block('newer', 'В хранилище появилась копия, которую записал другой запуск сервера. Этот запуск больше не пишет туда, чтобы её не затереть.');
    this.log.error('storage: another run has written to the copy', { expected: this.expected, found: gen });
    this.askRestart('в хранилище появилась более новая копия от другого запуска: перезапуск, чтобы подхватить её');
    throw new StoreError(this.blockedReason as string, 'other');
  }

  private async putManifest(m: Manifest): Promise<void> {
    const store = this.store as BlobStore;
    const wait = this.lastManifestPutAt + SAME_KEY_GAP_MS - this.now();
    if (wait > 0) await this.sleep(wait);
    this.lastManifestPutAt = this.now();
    await this.retry(() => store.put(this.manifestKey, JSON.stringify(m)));
    this.lastManifestPutAt = this.now();
    this.countWrite(1);
    this.manifest = m;
  }

  private async snapshot(o: { clean: boolean; verify: boolean; overBudget?: boolean }): Promise<SnapshotResult> {
    const store = this.store as BlobStore;
    const db = this.db;
    if (!db) throw new StoreError('копия пока невозможна: база не открыта', 'other');
    if (this.blockedReason !== null) throw new StoreError(this.blockedReason, 'other');
    if (this.expected === undefined) throw new StoreError('копия пока невозможна: хранилище ещё не прочитано', 'other');
    const cap = this.cfg.dailyWrites + (o.overBudget ? FLUSH_OVER_BUDGET : 0);
    if (this.writesToday() + this.lastWritesPerSnapshot > cap) throw new StoreError(`лимит записей в хранилище на сегодня исчерпан (${this.writesToday()} из ${this.cfg.dailyWrites}): копия будет сделана после 00:00 UTC`, 'rate');
    this.lastAttemptAt = this.now();
    await this.checkRemote();

    // 1. the bytes: a consistent snapshot of the live database
    this.seq += 1;
    db.prepare("INSERT INTO meta (key, value) VALUES ('storage_seq', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(this.seq));
    const changesAt = this.changes();
    const dir = await mkdtemp(join(tmpdir(), 'solvex-snap-'));
    let raw: Buffer;
    try {
      const file = join(dir, 'snapshot.sqlite');
      db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
      raw = await readFile(file);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
    if (raw.length > MAX_RAW_BYTES) throw new StoreError(`база слишком велика для копии (${Math.round(raw.length / 1048576)} МБ, предел ${MAX_RAW_BYTES / 1048576} МБ)`, 'other');
    const gz = await gzipAsync(raw, { level: 6 });
    const b64 = gz.toString('base64');
    const chunks: string[] = [];
    for (let i = 0; i < b64.length; i += CHUNK_CHARS) chunks.push(b64.slice(i, i + CHUNK_CHARS));
    const needed = chunks.length + 1;
    if (this.writesToday() + needed > cap) throw new StoreError(`лимит записей в хранилище на сегодня исчерпан (${this.writesToday()} из ${this.cfg.dailyWrites}): копия будет сделана после 00:00 UTC`, 'rate');

    // 2. the chunks first, the manifest last: until the manifest is written the new copy does not exist for anybody
    const gen = `${this.now().toString(36)}${randomBytes(3).toString('hex')}`;
    for (let i = 0; i < chunks.length; i++) {
      await this.retry(() => store.put(this.chunkKey(gen, i), chunks[i] as string));
      this.countWrite(1);
    }
    const at = new Date(this.now()).toISOString();
    const copy: CopyInfo = { gen, chunks: chunks.length, bytes: gz.length, rawBytes: raw.length, sha256: sha256(raw), at, seq: this.seq };
    const old = this.manifest;
    const sameLife = old !== null && old.lineage === this.lineage;
    const next: Manifest = {
      v: 1,
      lineage: this.lineage as string,
      seq: this.seq,
      current: copy,
      prev: sameLife && old ? old.current : null,
      instance: this.instance,
      clean: o.clean,
      schema: SCHEMA_VERSION,
      writes: this.nextWrites(1),
    };
    await this.putManifest(next);
    this.expected = gen;
    this.claimed = !o.clean;
    this.baseline = changesAt;
    this.forceDirty = false;
    this.lastSnapshotAt = this.now();
    this.lastSnapshotBytes = raw.length;
    this.lastWritesPerSnapshot = needed;
    this.snapshots += 1;
    this.lastError = null;
    this.lastErrorKind = null;
    this.restored = this.restored === 'failed' ? 'none' : this.restored;
    this.log.info('storage: copy saved', { gen, seq: this.seq, rawBytes: raw.length, bytes: gz.length, chunks: chunks.length, clean: o.clean });

    // 3. what is not needed any more: the copy before the previous one (and everything of another life)
    const drop: CopyInfo[] = [];
    if (old) {
      if (sameLife) {
        if (old.prev) drop.push(old.prev);
      } else {
        drop.push(old.current);
        if (old.prev) drop.push(old.prev);
      }
    }
    for (const c of drop) {
      for (let i = 0; i < c.chunks; i++) {
        try {
          await store.delete(this.chunkKey(c.gen, i));
        } catch (e) {
          this.log.warn('storage: an old part could not be deleted', { gen: c.gen, err: messageOf(e) });
          break;
        }
      }
    }

    let verified = false;
    if (o.verify) {
      try {
        await this.fetchCopy(copy);
        const back = await this.readManifest();
        if (!back || back.current.gen !== gen) throw new StoreError('после записи в хранилище лежит не та копия, которую только что записали', 'other');
        verified = true;
      } catch (e) {
        // the manifest already points at a copy that could not be read back: the next round makes a new one (the one before it is still kept)
        this.forceDirty = true;
        throw e;
      }
    }
    return { generation: gen, bytes: gz.length, rawBytes: raw.length, chunks: chunks.length, writes: needed, at, verified };
  }

  async snapshotNow(opts: { verify?: boolean } = {}): Promise<SnapshotResult> {
    if (!this.wanted || !this.store || !this.db) throw new StoreError(this.missing.length ? `Копия вне сервера не настроена: не хватает ${this.missing.join(', ')}` : 'Копия вне сервера не настроена', 'config');
    return this.exclusive(async () => {
      try {
        return await this.snapshot({ clean: false, verify: opts.verify ?? true });
      } catch (e) {
        this.fail(e);
        throw e;
      }
    });
  }

  // ── stop ─────────────────────────────────────────────────────────────────

  async flush(): Promise<void> {
    if (!this.db || !this.store || this.blockedReason !== null || this.expected === undefined) return;
    await this.exclusive(async () => {
      try {
        if (this.dirty()) await this.snapshot({ clean: true, verify: false, overBudget: true });
        else if (this.manifest && !this.manifest.clean) {
          await this.checkRemote();
          await this.putManifest({ ...this.manifest, instance: this.instance, clean: true, writes: this.nextWrites(1) });
        }
        this.claimed = false;
        this.log.info('storage: handed over');
      } catch (e) {
        this.fail(e);
      }
    });
  }

  close(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  // ── what the owner sees ──────────────────────────────────────────────────

  blocked(): boolean {
    return this.blockedReason !== null;
  }

  durable(): boolean {
    return this.configured && this.store !== null && this.blockedReason === null && this.expected !== undefined;
  }

  status(): StorageStatus {
    const configured = this.configured;
    const blocked = this.blockedReason !== null;
    const pending = configured && this.db !== null && this.dirty();
    const next = this.nextAt();
    const age = this.lastSnapshotAt === null ? null : this.now() - this.lastSnapshotAt;
    let state: Health = 'ok';
    if (!this.wanted) state = 'warn';
    else if (!configured) state = 'warn';
    else if (blocked) state = 'error';
    else if (this.lastError) state = 'warn';
    else if (this.expected === undefined) state = 'warn';
    else if (pending && age !== null && age > 3 * this.interval()) state = 'warn';
    const kind = this.store?.kind ?? (this.cfg.provider === 'none' ? null : this.cfg.provider);
    return {
      mode: configured && (blocked || this.expected !== undefined) ? 'durable' : 'ephemeral',
      kind: kind === 'cloudflare-kv' || kind === 'file' ? kind : null,
      state,
      restored: this.restored,
      lastSnapshotAt: this.lastSnapshotAt === null ? (this.manifest ? this.manifest.current.at : null) : new Date(this.lastSnapshotAt).toISOString(),
      lastSnapshotBytes: this.lastSnapshotBytes ?? (this.manifest ? this.manifest.current.rawBytes : null),
      lastError: blocked ? (this.blockedReason as string) : this.lastError,
      pending,
      snapshots: this.snapshots,
      blocked,
      generation: this.manifest ? this.manifest.current.gen : null,
      writesToday: configured ? this.writesToday() : null,
      writeBudget: configured ? this.cfg.dailyWrites : null,
      nextSnapshotAt: next === null ? null : new Date(next).toISOString(),
      note: this.note,
    };
  }
}
