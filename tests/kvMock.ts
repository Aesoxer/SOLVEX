/**
 * A stand-in for the part of Cloudflare's KV REST API that storage.ts uses, on a random local port. It is written from Cloudflare's published
 * description of the API (paths, bearer token, JSON envelope, 404 for a key that is not there, 25 MiB values, 512-byte keys, one write per
 * second to the same key, 429 when a limit is hit). It is a MOCK: it proves how the code behaves against that description, not that Cloudflare
 * accepts the requests today. The first run against a real account is what proves that.
 */
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface KvMock {
  /** the API base to give the server: STORAGE_KV_API_BASE */
  url: string;
  token: string;
  accountId: string;
  /** every namespace by id */
  spaces: Map<string, { title: string; values: Map<string, string> }>;
  /** the namespace that was made at the start (its id), or null */
  namespaceId: string | null;
  stats: { reads: number; writes: number; deletes: number; lists: number; creates: number; failed: number };
  /** every request as "METHOD key" for values, "METHOD list" for namespaces */
  calls: string[];
  /** answer the next `count` requests (of the method, when given) with this status instead of doing them */
  failNext(count: number, status: number, method?: string): void;
  /** every request is refused with 503 (true) or served again (false) */
  down: boolean;
  /** after this many writes the answer is 429, until reset */
  writeLimit: number | null;
  /** real Cloudflare refuses a second write to one key within a second: turn the rule on to check that the code keeps its distance */
  sameKeyRule: boolean;
  /** change what a read of this key returns (a damaged copy) */
  corrupt(match: RegExp, how: (value: string) => string): void;
  /** the keys of the namespace, sorted */
  keys(ns?: string): string[];
  get(key: string, ns?: string): string | undefined;
  set(key: string, value: string, ns?: string): void;
  close(): Promise<void>;
}

/** The environment that points a server at this mock: what a person would set in Render → Environment, with short waits so that a test does not take minutes. */
export const kvEnv = (kv: KvMock, extra: Record<string, string> = {}): Record<string, string> => ({
  STORAGE_PROVIDER: 'cloudflare-kv',
  CLOUDFLARE_ACCOUNT_ID: kv.accountId,
  STORAGE_KV_API_TOKEN: kv.token,
  STORAGE_KV_NAMESPACE_ID: kv.namespaceId ?? '',
  STORAGE_KV_API_BASE: kv.url,
  STORAGE_SNAPSHOT_MIN_SEC: '5',
  STORAGE_KV_DAILY_WRITES: '100000',
  STORAGE_BOOT_WAIT_SEC: '8',
  ...extra,
});

const envelope = (success: boolean, result: unknown, errors: Array<{ code: number; message: string }> = []): string => JSON.stringify({ success, errors, messages: [], result });

export async function startKvMock(o: { token?: string; accountId?: string; namespaceId?: string | null; namespaceTitle?: string } = {}): Promise<KvMock> {
  const token = o.token ?? 'cfut_test_0123456789abcdefABCDEFghij';
  const accountId = o.accountId ?? 'a'.repeat(32);
  const spaces = new Map<string, { title: string; values: Map<string, string> }>();
  let namespaceId: string | null = null;
  if (o.namespaceId !== null) {
    namespaceId = o.namespaceId ?? 'b'.repeat(32);
    spaces.set(namespaceId, { title: o.namespaceTitle ?? 'solvex-data', values: new Map() });
  }
  const lastWrite = new Map<string, number>();
  const damage: Array<{ match: RegExp; how: (v: string) => string }> = [];
  const pending: Array<{ left: number; status: number; method: string | undefined }> = [];
  let totalWrites = 0;

  const mock: KvMock = {
    url: '',
    token,
    accountId,
    spaces,
    namespaceId,
    stats: { reads: 0, writes: 0, deletes: 0, lists: 0, creates: 0, failed: 0 },
    calls: [],
    failNext: (count, status, method) => void pending.push({ left: count, status, method: method?.toUpperCase() }),
    down: false,
    writeLimit: null,
    sameKeyRule: false,
    corrupt: (match, how) => void damage.push({ match, how }),
    keys: (ns) => [...(spaces.get(ns ?? (namespaceId as string))?.values.keys() ?? [])].sort(),
    get: (key, ns) => spaces.get(ns ?? (namespaceId as string))?.values.get(key),
    set: (key, value, ns) => void spaces.get(ns ?? (namespaceId as string))?.values.set(key, value),
    close: () => new Promise<void>((ok) => { server.closeAllConnections(); server.close(() => ok()); }),
  };

  const send = (res: ServerResponse, status: number, body: string, type = 'application/json'): void => {
    res.writeHead(status, { 'Content-Type': type });
    res.end(body);
  };
  const body = (req: IncomingMessage): Promise<string> => new Promise((ok) => {
    const parts: Buffer[] = [];
    req.on('data', (c: Buffer) => parts.push(c));
    req.on('end', () => ok(Buffer.concat(parts).toString('utf8')));
  });

  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const method = (req.method ?? 'GET').toUpperCase();
      const text = await body(req);
      const m = /^\/client\/v4\/accounts\/([^/]+)\/storage\/kv\/namespaces(?:\/([^/]+)\/values\/(.+))?$/.exec(url.pathname);
      const key = m?.[3] ? decodeURIComponent(m[3]) : null;
      mock.calls.push(key !== null ? `${method} ${key}` : `${method} namespaces`);
      if (mock.down) {
        mock.stats.failed++;
        return send(res, 503, envelope(false, null, [{ code: 10000, message: 'Service unavailable' }]));
      }
      const forced = pending.find((p) => p.left > 0 && (p.method === undefined || p.method === method));
      if (forced) {
        forced.left--;
        mock.stats.failed++;
        return send(res, forced.status, envelope(false, null, [{ code: forced.status === 429 ? 10000 : forced.status === 403 ? 10000 : 9999, message: forced.status === 429 ? 'Too many requests' : forced.status === 403 ? 'Authentication error' : 'Internal error' }]));
      }
      if (req.headers.authorization !== `Bearer ${token}`) {
        mock.stats.failed++;
        return send(res, 403, envelope(false, null, [{ code: 10000, message: 'Authentication error' }]));
      }
      if (!m || decodeURIComponent(m[1] ?? '') !== accountId) return send(res, 404, envelope(false, null, [{ code: 7003, message: 'No route for that URI' }]));

      // namespaces: list and make
      if (m[2] === undefined) {
        if (method === 'GET') {
          mock.stats.lists++;
          const all = [...spaces.entries()].map(([id, s]) => ({ id, title: s.title }));
          const per = Math.max(1, Number(url.searchParams.get('per_page') ?? 20));
          const page = Math.max(1, Number(url.searchParams.get('page') ?? 1));
          return send(res, 200, JSON.stringify({ success: true, errors: [], messages: [], result: all.slice((page - 1) * per, page * per), result_info: { page, per_page: per, count: Math.min(per, all.length), total_count: all.length, total_pages: Math.max(1, Math.ceil(all.length / per)) } }));
        }
        if (method === 'POST') {
          mock.stats.creates++;
          const title = String((JSON.parse(text || '{}') as { title?: string }).title ?? '');
          if (!title) return send(res, 400, envelope(false, null, [{ code: 10001, message: 'title is required' }]));
          if ([...spaces.values()].some((s) => s.title === title)) return send(res, 400, envelope(false, null, [{ code: 10014, message: 'a namespace with this title already exists' }]));
          const id = [...Array(32)].map(() => Math.floor(Math.random() * 16).toString(16)).join('');
          spaces.set(id, { title, values: new Map() });
          mock.namespaceId = mock.namespaceId ?? id;
          return send(res, 200, envelope(true, { id, title }));
        }
        return send(res, 405, envelope(false, null, [{ code: 10000, message: 'method not allowed' }]));
      }

      // values
      const space = spaces.get(m[2]);
      if (!space) return send(res, 404, envelope(false, null, [{ code: 10013, message: 'namespace not found' }]));
      if (key === null || Buffer.byteLength(key) > 512) return send(res, 414, envelope(false, null, [{ code: 10000, message: 'key too long' }]));
      if (method === 'GET') {
        mock.stats.reads++;
        const v = space.values.get(key);
        if (v === undefined) return send(res, 404, envelope(false, null, [{ code: 10009, message: "get: 'key not found'" }]));
        let out = v;
        for (const d of damage) if (d.match.test(key)) out = d.how(out);
        return send(res, 200, out, 'application/octet-stream');
      }
      if (method === 'PUT') {
        if (mock.writeLimit !== null && totalWrites >= mock.writeLimit) {
          mock.stats.failed++;
          return send(res, 429, envelope(false, null, [{ code: 10000, message: 'KV put() limit exceeded for the day' }]));
        }
        if (mock.sameKeyRule && Date.now() - (lastWrite.get(key) ?? 0) < 1000) {
          mock.stats.failed++;
          return send(res, 429, envelope(false, null, [{ code: 10000, message: 'Too many requests: one write per second to the same key' }]));
        }
        if (Buffer.byteLength(text) > 25 * 1024 * 1024) return send(res, 413, envelope(false, null, [{ code: 10000, message: 'value too large' }]));
        lastWrite.set(key, Date.now());
        totalWrites++;
        mock.stats.writes++;
        space.values.set(key, text);
        return send(res, 200, envelope(true, null));
      }
      if (method === 'DELETE') {
        mock.stats.deletes++;
        space.values.delete(key);
        return send(res, 200, envelope(true, null));
      }
      return send(res, 405, envelope(false, null, [{ code: 10000, message: 'method not allowed' }]));
    })().catch(() => {
      res.writeHead(500);
      res.end();
    });
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  mock.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/client/v4`;
  return mock;
}
