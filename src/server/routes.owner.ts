/**
 * The owner's API. Every address here starts with /api/owner/. What is allowed is decided by the owner's own session cookie
 * (see owner.ts); nothing in a request body or in the page's code can make someone an owner.
 */
import { statSync } from 'node:fs';
import { z } from 'zod';
import { KEY_PRESETS } from '../shared/owner.ts';
import type { Health, OwnerKeyItem, OwnerLogItem, OwnerStats, OwnerStatus, OwnerUserItem, StorageStatus } from '../shared/owner.ts';
import { ApiError, badRequest, conflict, forbidden, notFound } from './http.ts';
import type { RouteOpts, Router } from './http.ts';
import { OWNER_COOKIE, OWNER_COOKIE_OPTS, generateAccessKey, generateOwnerKey, hashAccessKey, accessKeyHint, normalizeAccessKey, ownerGuessGuard, ownerKeyProblem } from './owner.ts';
import type { AccessKeyRow, AdminUserRow } from './repo.ts';
import type { RouteDeps } from './routes.ts';

const iso = (ms: number): string => new Date(ms).toISOString();
const isoOrNull = (ms: number | null): string | null => (ms === null ? null : iso(ms));

const COOKIE_PATH = OWNER_COOKIE_OPTS;
const DAY = 86400_000;

const paging = z.object({ limit: z.coerce.number().int().min(1).max(100).default(25), offset: z.coerce.number().int().min(0).max(100000).default(0) });
// the key is trimmed everywhere (the one from the environment and a chosen one are too), so a space a phone keyboard adds does no harm
const loginBody = z.object({ key: z.string().trim().min(1).max(200) });
const confirmBody = z.object({ confirm: z.literal(true) });
const deleteBody = z.object({ confirm: z.string().min(1).max(64) });
const rotateBody = z.object({ current: z.string().trim().min(1).max(200), next: z.string().max(200).optional() });
const pingBody = z.object({ provider: z.string().min(1).max(40) });
const createKeyBody = z.object({
  label: z.string().trim().max(60).optional(),
  preset: z.enum(KEY_PRESETS.map((p) => p.id) as [string, ...string[]]),
  /** exact end for the preset "custom" (ISO 8601) */
  expiresAt: z.string().max(40).optional(),
  maxActivations: z.number().int().min(1, 'Хотя бы одна активация').max(10000, 'Не больше 10 000 активаций'),
});

const keyItem = (k: AccessKeyRow): OwnerKeyItem => ({
  id: k.id, hint: k.hint, label: k.label, createdAt: iso(k.created_at), expiresAt: isoOrNull(k.expires_at), maxActivations: k.max_activations,
  activations: k.activations, revokedAt: isoOrNull(k.revoked_at), status: k.status,
});
const userItem = (u: AdminUserRow, isOwner: boolean): OwnerUserItem => ({
  id: u.id, login: u.login, displayName: u.displayName, createdAt: iso(u.createdAt), lastSeenAt: isoOrNull(u.lastSeenAt), status: u.status, blockedAt: isoOrNull(u.blockedAt),
  historyCount: u.historyCount, sessions: u.sessions, hasAccess: u.hasAccess, isOwner,
});

export function registerOwnerRoutes(r: Router, d: RouteDeps): void {
  const { config, repos, engine, owner, monitor, limiter, log } = d;
  const own = (path: string): string => {
    if (!path.startsWith('/api/owner/')) throw new Error(`owner route outside /api/owner/: ${path}`);
    return path;
  };
  // every owner address: signed in as the owner, and a limit per address on top of the general one
  const guarded: RouteOpts = { auth: 'owner', rate: { key: 'owner', max: 240, windowMs: 60_000 } };
  const tooMany = (wait: number): ApiError => new ApiError(429, 'rate_limited', 'Слишком много неудачных попыток. Подождите немного.', { retryAfterSec: wait });
  // wrong owner keys are counted per address and for the whole server (sign-in, the check of the current key and the registration
  // of the reserved login share the counters)
  const guess = ownerGuessGuard(limiter);
  const guessWait = guess.wait;
  const guessRecord = guess.record;

  // ── sign-in and sign-out ─────────────────────────────────────────────────
  r.get(own('/api/owner/state'), (c) => {
    const account = owner.accountState(c.user?.login ?? null);
    // a valid owner cookie counts only together with the right account (see the guard in app.ts)
    const loggedIn = c.owner !== null && account === 'ok';
    return { enabled: owner.enabled(), loggedIn, expiresAt: loggedIn && c.owner ? iso(c.owner.expiresAt) : null, account };
  });

  r.post(own('/api/owner/login'), async (c) => {
    if (!owner.enabled()) throw notFound('Не найдено');
    // tied to an account: asked before the key, so a stranger's attempt costs nothing and learns nothing about the key
    if (!owner.accountOk(c.user?.login ?? null)) throw forbidden('Панель открывается только из аккаунта владельца. Войдите в него и повторите.');
    const wait = guessWait(c.ipHash);
    if (wait) throw tooMany(wait);
    const b = await c.body(loginBody);
    if (!(await owner.verifyKey(b.key))) {
      guessRecord(c.ipHash);
      // the journal keeps a few of the failures, not thousands of them
      if (repos.admin.countSince('owner.login.fail', Date.now() - 3600_000) < 20) repos.admin.log('owner.login.fail', null, 'неверный ключ', c.ipHash);
      throw new ApiError(401, 'unauthorized', 'Неверный ключ владельца');
    }
    const s = owner.startSession({ ipHash: c.ipHash, userAgent: c.userAgent });
    c.setCookie(OWNER_COOKIE, s.token, { maxAgeSec: config.owner.sessionHours * 3600, ...COOKIE_PATH });
    repos.admin.log('owner.login', null, null, c.ipHash);
    return { ok: true, expiresAt: iso(s.expiresAt) };
  }, { rate: { key: 'ownerlogin', max: 60, windowMs: 3600_000 } });

  r.post(own('/api/owner/logout'), (c) => {
    if (c.owner) {
      owner.endSession(c.owner.id);
      repos.admin.log('owner.logout', null, null, c.ipHash);
    }
    c.clearCookie(OWNER_COOKIE, COOKIE_PATH);
    return { ok: true };
  });

  // ── numbers ──────────────────────────────────────────────────────────────
  r.get(own('/api/owner/stats'), (): OwnerStats => {
    const now = Date.now();
    const day = new Date(now).toISOString().slice(0, 10);
    const u = repos.users.counts(now);
    const k = repos.keys.stats(now);
    return {
      generatedAt: iso(now),
      users: { total: u.total, active: u.active, blocked: u.blocked, newToday: u.newToday, activeDays: 7 },
      keys: k,
      ai: { total: repos.counters.get('usage:solve') + repos.counters.get('usage:ocr'), today: repos.usage.dayTotal(day), solveTotal: repos.counters.get('usage:solve'), ocrTotal: repos.counters.get('usage:ocr') },
      errors24h: repos.errors.countSince(now - DAY),
    };
  }, guarded);

  // ── what the server knows about itself ───────────────────────────────────
  // a copy outside the server (storage.ts) when one was asked for; otherwise only what the operator says about the disk
  const storage = (): StorageStatus => d.storage?.wanted ? d.storage.status() : {
    mode: config.dataPersistent ? 'durable' : 'ephemeral', kind: config.dataPersistent ? 'disk' : null, state: config.dataPersistent ? 'ok' : 'warn',
    restored: 'none', lastSnapshotAt: null, lastSnapshotBytes: null, lastError: null, pending: false, snapshots: 0,
    blocked: false, generation: null, writesToday: null, writeBudget: null, nextSnapshotAt: null, note: null,
  };

  const dbSize = (): number | null => {
    if (config.dbPath === ':memory:') return null;
    let total = 0;
    for (const f of [config.dbPath, `${config.dbPath}-wal`]) {
      try {
        total += statSync(f).size;
      } catch {
        /* no such file */
      }
    }
    return total;
  };

  const buildStatus = (): OwnerStatus => {
    const now = Date.now();
    const api = monitor.api(now);
    const rate = api.requests > 0 ? api.errors / api.requests : 0;
    const apiState: Health = api.requests >= 20 && rate > 0.2 ? 'error' : api.requests >= 10 && rate > 0.05 ? 'warn' : 'ok';
    const ping = repos.system.ping();
    const stats = monitor.aiStats();
    const mem = process.memoryUsage();
    return {
      generatedAt: iso(now),
      server: {
        state: 'ok', uptimeSec: Math.floor((now - monitor.startedAt) / 1000), startedAt: iso(monitor.startedAt), node: process.version, platform: config.platform.name,
        service: config.platform.service, commit: config.platform.commit, memoryMb: Math.round(mem.rss / 1048576), version: config.version, env: config.env,
      },
      api: { state: apiState, windowMin: api.windowMin, requests: api.requests, errors: api.errors, p50Ms: api.p50Ms, p95Ms: api.p95Ms, lastErrorAt: isoOrNull(api.lastErrorAt) },
      database: { state: ping.ok ? 'ok' : 'error', pingMs: ping.ms, sizeBytes: dbSize(), journal: ping.journal, users: ping.users },
      storage: storage(),
      ai: engine.listProviders().filter((p) => p.id !== 'local').map((p) => {
        const s = stats[p.id];
        const state: Health = !p.available ? 'off' : !s || s.lastOutcome === null ? 'unknown' : s.lastOutcome === 'ok' ? 'ok' : s.lastKind === 'quota' || s.lastKind === 'rate' ? 'warn' : 'error';
        return {
          id: p.id, name: p.name, state, reason: p.available ? null : p.reason, ok: s?.ok ?? 0, fail: s?.fail ?? 0, lastOkAt: isoOrNull(s?.lastOkAt ?? null), lastFailAt: isoOrNull(s?.lastFailAt ?? null),
          lastKind: s?.lastKind ?? null, avgMs: s?.avgMs === null || s?.avgMs === undefined ? null : Math.round(s.avgMs), avgTtftMs: s?.avgTtftMs === null || s?.avgTtftMs === undefined ? null : Math.round(s.avgTtftMs), lastSpeed: s?.lastSpeed === null || s?.lastSpeed === undefined ? null : Math.round(s.lastSpeed * 10) / 10,
        };
      }),
      errors: repos.errors.recent(20).map((e) => ({ id: e.id, at: iso(e.at), area: e.area, code: e.code, message: e.message, detail: e.detail })),
    };
  };
  r.get(own('/api/owner/status'), buildStatus, guarded);

  // a real, tiny request to a provider: tells whether the key, the account and the model work right now
  r.post(own('/api/owner/status/ai-check'), async (c): Promise<OwnerStatus['ai'][number]> => {
    const b = await c.body(pingBody);
    const wait = limiter.check('owner:aicheck', 6, 60_000);
    if (wait) throw tooMany(wait);
    const p = engine.getProvider(b.provider);
    if (!p || p.id === 'local') throw notFound('Такого ИИ-провайдера нет');
    if (!p.info().available) throw conflict(p.info().reason ?? 'Провайдер не настроен');
    if (!p.ping) throw conflict('Этот провайдер не умеет проверяться');
    const t0 = Date.now();
    try {
      await p.ping(AbortSignal.timeout(20_000));
      monitor.ai(p.id, { ok: true, ms: Date.now() - t0 });
    } catch (e) {
      const kind = (e as { kind?: string }).kind ?? 'unknown';
      const status = (e as { status?: number }).status;
      monitor.ai(p.id, { ok: false, kind, ...(status !== undefined ? { status } : {}) });
    }
    return buildStatus().ai.find((x) => x.id === p.id) as OwnerStatus['ai'][number];
  }, guarded);

  // ── people ───────────────────────────────────────────────────────────────
  r.get(own('/api/owner/users'), (c) => {
    const q = z.object({ q: z.string().trim().max(60).optional(), status: z.enum(['active', 'blocked']).optional() }).merge(paging).safeParse(Object.fromEntries(c.query));
    if (!q.success) throw badRequest(q.error.issues[0]?.message ?? 'Некорректные параметры');
    const page = repos.users.page({ limit: q.data.limit, offset: q.data.offset, ...(q.data.q ? { q: q.data.q } : {}), ...(q.data.status ? { status: q.data.status } : {}) });
    return { items: page.items.map((x) => userItem(x, owner.isReserved(x.login))), total: page.total };
  }, guarded);

  const userOr404 = (id: string) => repos.users.byId(id) ?? (() => { throw notFound('Пользователь не найден'); })();

  r.post(own('/api/owner/users/:id/block'), async (c) => {
    await c.body(confirmBody);
    const u = userOr404(c.params.id ?? '');
    // blocking the account the panel opens from would lock the owner out of their own panel
    if (owner.isReserved(u.login)) throw conflict('Нельзя заблокировать аккаунт владельца: панель открывается только из него.');
    repos.users.setStatus(u.id, 'blocked');
    repos.admin.log('user.block', `@${u.login}`, null, c.ipHash);
    return { ok: true };
  }, guarded);

  r.post(own('/api/owner/users/:id/unblock'), (c) => {
    const u = userOr404(c.params.id ?? '');
    repos.users.setStatus(u.id, 'active');
    repos.admin.log('user.unblock', `@${u.login}`, null, c.ipHash);
    return { ok: true };
  }, guarded);

  // an account is deleted for good: the owner has to type its login
  r.delete(own('/api/owner/users/:id'), async (c) => {
    const b = await c.body(deleteBody);
    const u = userOr404(c.params.id ?? '');
    if (b.confirm.trim().toLowerCase() !== u.login) throw badRequest('Чтобы удалить аккаунт, введите его логин');
    if (owner.isReserved(u.login)) throw conflict('Аккаунт владельца удалить здесь нельзя: панель открывается только из него. Его можно удалить в «Аккаунт».');
    repos.users.delete(u.id); // sessions, history, favourites, activations go with it (ON DELETE CASCADE)
    repos.admin.log('user.delete', `@${u.login}`, null, c.ipHash);
    log.info('owner deleted an account');
    return { ok: true };
  }, guarded);

  // ── access keys ──────────────────────────────────────────────────────────
  r.get(own('/api/owner/keys'), (c) => {
    const q = z.object({ status: z.enum(['active', 'used', 'expired', 'revoked']).optional() }).merge(paging).safeParse(Object.fromEntries(c.query));
    if (!q.success) throw badRequest(q.error.issues[0]?.message ?? 'Некорректные параметры');
    const page = repos.keys.list({ limit: q.data.limit, offset: q.data.offset, ...(q.data.status ? { status: q.data.status } : {}) });
    return { items: page.items.map(keyItem), total: page.total };
  }, guarded);

  r.post(own('/api/owner/keys'), async (c) => {
    const b = await c.body(createKeyBody);
    const now = Date.now();
    let expiresAt: number | null;
    if (b.preset === 'never') expiresAt = null;
    else if (b.preset === 'custom') {
      const t = b.expiresAt ? Date.parse(b.expiresAt) : NaN;
      if (!Number.isFinite(t)) throw badRequest('Укажите дату и время окончания');
      if (t <= now + 60_000) throw badRequest('Дата окончания должна быть в будущем');
      if (t > now + 10 * 365 * DAY) throw badRequest('Срок не больше 10 лет: для более долгого выберите «Бессрочный»');
      expiresAt = t;
    } else expiresAt = now + (KEY_PRESETS.find((p) => p.id === b.preset)?.days ?? 1) * DAY;

    let row: AccessKeyRow | null = null;
    let plain = '';
    for (let i = 0; i < 3 && !row; i++) {
      plain = generateAccessKey();
      const normalized = normalizeAccessKey(plain) as string;
      try {
        row = repos.keys.insert({ keyHash: hashAccessKey(normalized), hint: accessKeyHint(normalized), label: b.label || null, expiresAt, maxActivations: b.maxActivations }, now);
      } catch {
        row = null; // the same hash twice has a chance of 2^-100: one more try is enough
      }
    }
    if (!row) throw new ApiError(500, 'internal', 'Не удалось создать ключ');
    const lifetime = KEY_PRESETS.find((p) => p.id === b.preset)?.label ?? b.preset;
    repos.admin.log('key.create', `SVX-${row.hint}`, `${lifetime}${expiresAt ? `, до ${iso(expiresAt).slice(0, 16).replace('T', ' ')} UTC` : ''}, активаций: ${b.maxActivations}`, c.ipHash);
    c.status = 201;
    // the only moment the key exists in readable form: afterwards the server has just its hash
    return { key: plain, item: keyItem(row) };
  }, guarded);

  r.post(own('/api/owner/keys/:id/revoke'), async (c) => {
    await c.body(confirmBody);
    const k = repos.keys.byId(c.params.id ?? '');
    if (!k) throw notFound('Ключ не найден');
    if (!repos.keys.revoke(k.id)) throw conflict('Этот ключ уже отозван');
    repos.admin.log('key.revoke', `SVX-${k.hint}`, k.label, c.ipHash);
    return { ok: true, item: keyItem(repos.keys.byId(k.id) as AccessKeyRow) };
  }, guarded);

  r.get(own('/api/owner/keys/:id/activations'), (c) => {
    const k = repos.keys.byId(c.params.id ?? '');
    if (!k) throw notFound('Ключ не найден');
    return { items: repos.keys.activations(k.id).map((a) => ({ login: a.login, activatedAt: iso(a.activatedAt) })) };
  }, guarded);

  // ── the copy of the database outside the server ──────────────────────────
  // «Сохранить копию сейчас»: makes a copy at once, reads it back and compares it with what was written. Every try is in the journal.
  r.post(own('/api/owner/storage/snapshot'), async (c) => {
    if (!d.storage?.wanted) throw conflict('Копия вне сервера не настроена: сохранять нечего. Как её включить, написано в блоке «Состояние сервера».');
    try {
      const s = await d.storage.snapshotNow({ verify: true });
      repos.admin.log('storage.snapshot', s.generation, `копия сохранена и проверена: ${s.rawBytes} Б, записей в хранилище ${s.writes}`, c.ipHash);
      return { ok: true, snapshot: s, storage: d.storage.status() };
    } catch (e) {
      const message = e instanceof Error ? e.message : 'не удалось сохранить копию';
      repos.admin.log('storage.snapshot_failed', null, message.slice(0, 300), c.ipHash);
      throw new ApiError(502, 'storage_unavailable', `Копию сохранить не удалось: ${message}`);
    }
  }, { ...guarded, rate: { key: 'owner-snapshot', max: 6, windowMs: 60_000 } });

  // ── the owner's own key ──────────────────────────────────────────────────
  r.post(own('/api/owner/key/rotate'), async (c) => {
    const b = await c.body(rotateBody);
    const wait = guessWait(c.ipHash);
    if (wait) throw tooMany(wait);
    // a stolen session is not enough to take the service over: the current key has to be typed once more
    if (!(await owner.verifyKey(b.current))) {
      guessRecord(c.ipHash);
      throw new ApiError(401, 'unauthorized', 'Текущий ключ указан неверно');
    }
    const chosen = (b.next ?? '').trim();
    if (chosen) {
      const problem = ownerKeyProblem(chosen);
      if (problem) throw badRequest(problem);
    }
    const next = chosen || generateOwnerKey();
    const before = owner.sessionCount();
    await owner.rotate(next, c.owner?.id ?? null);
    repos.admin.log('owner.key.rotate', null, chosen ? 'ключ задан владельцем' : 'ключ создан сервером', c.ipHash);
    return { ok: true, ...(chosen ? {} : { key: next }), otherSessionsClosed: Math.max(0, before - owner.sessionCount()) };
  }, guarded);

  // ── journal ──────────────────────────────────────────────────────────────
  r.get(own('/api/owner/log'), (c) => {
    const q = paging.safeParse(Object.fromEntries(c.query));
    if (!q.success) throw badRequest(q.error.issues[0]?.message ?? 'Некорректные параметры');
    const page = repos.admin.list(q.data.limit, q.data.offset);
    return { items: page.items.map((l): OwnerLogItem => ({ id: l.id, at: iso(l.at), action: l.action, target: l.target, detail: l.detail })), total: page.total };
  }, guarded);
}
