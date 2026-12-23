import { z } from 'zod';
import { buildCatalogIndex, searchCatalog } from '../shared/catalogSearch.ts';
import type { CatalogSort } from '../shared/catalogSearch.ts';
import { accessKeySchema, aiPrefsSchema, exerciseLookupSchema, favoriteSchema, changePasswordSchema, deleteAccountSchema, loginSchema, ocrRequestSchema, profileUpdateSchema, registerSchema, settingsBlobSchema, solveRequestSchema } from '../shared/schemas.ts';
import { mergePrefs } from '../shared/prefs.ts';
import { isSubjectId } from '../shared/subjects.ts';
import { THEORY_SUBJECTS, buildTheoryIndex, isTheorySubject } from '../shared/theory.ts';
import type { AccessInfo, OwnerPanelHint } from '../shared/owner.ts';
import { SolveCancelled } from './ai/engine.ts';
import type { AppConfig, SolveResponse, SolveResult, Textbook } from '../shared/types.ts';
import type { AppDeps } from './app.ts';
import { randomBytes } from 'node:crypto';
import { SESSION_COOKIE, hashPassword, newSessionToken, passwordProblem, verifyDummy, verifyPassword } from './auth.ts';
import { OWNER_COOKIE, OWNER_COOKIE_OPTS, hashAccessKey, normalizeAccessKey, ownerGuessGuard } from './owner.ts';
import type { RedeemFail } from './repo.ts';
import { registerOwnerRoutes } from './routes.owner.ts';
import type { Ctx, RateLimiter, Router } from './http.ts';
import { ApiError, RawReply, StreamReply, badRequest, conflict, forbidden, notFound, storageDown } from './http.ts';

const HISTORY_KEEP = 500;
const RECENT_PER_OWNER = 20;
const RECENT_TTL_MS = 2 * 3600_000;

// prefs may be partial: whatever is missing falls back to the defaults
const solveBody = solveRequestSchema.extend({ prefs: aiPrefsSchema.partial().default({}), save: z.boolean().optional() });
const historySaveBody = z.object({ resultId: z.string().uuid(), favorite: z.boolean().optional() });
const favoriteFlagBody = z.object({ favorite: z.boolean() });

const catalogQuery = z.object({
  q: z.string().trim().max(120).optional(),
  subject: z.string().max(200).optional(),
  grade: z.coerce.number().int().min(1).max(11).optional(),
  author: z.string().trim().max(80).optional(),
  publisher: z.string().trim().max(80).optional(),
  yearFrom: z.coerce.number().int().min(1900).max(2100).optional(),
  yearTo: z.coerce.number().int().min(1900).max(2100).optional(),
  unknownYear: z.enum(['0', '1']).optional(),
  level: z.enum(['basic', 'advanced']).optional(),
  sort: z.enum(['relevance', 'title', 'grade', 'year-desc', 'year-asc', 'publisher']).optional(),
  page: z.coerce.number().int().min(1).max(1000).optional(),
  pageSize: z.coerce.number().int().min(1).max(60).optional(),
});

const theorySearchQuery = z.object({
  q: z.string().trim().min(2, 'Введите хотя бы два символа').max(100),
  subject: z.enum(THEORY_SUBJECTS).optional(),
  grade: z.coerce.number().int().min(5).max(11).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

const paging = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
});

function parseQuery<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, query: URLSearchParams): T {
  const r = schema.safeParse(Object.fromEntries(query));
  if (!r.success) throw badRequest(r.error.issues[0]?.message ?? 'Некорректные параметры запроса');
  return r.data;
}

export interface RouteDeps extends AppDeps {
  limiter: RateLimiter;
}

export function registerRoutes(r: Router, d: RouteDeps): void {
  const { config, repos, engine, ocr, catalog, covers, log, limiter } = d;
  const L = config.limits;
  const index = buildCatalogIndex(catalog);
  const theory = d.theory ?? buildTheoryIndex([]);
  const today = (): string => new Date().toISOString().slice(0, 10);
  /** the data survives a restart: a persistent disk, or a copy outside the server that is in working order */
  const durable = (): boolean => config.dataPersistent || (d.storage?.durable() ?? false);
  /** REGISTRATION_ENABLED=auto opens registration only while the accounts would be kept */
  const registrationOpen = (): boolean => (config.registrationAuto ? durable() : config.registrationEnabled);
  const ownerOf = (c: Ctx): string => (c.user ? `u:${c.user.id}` : `g:${c.ipHash}`);
  /** An account with a live access key gets the larger limit; a revoked or expired key gives nothing, at once. */
  const dailyLimit = (c: Ctx): number => (c.user ? (repos.keys.grantFor(c.user.id).active ? Math.max(L.dailySolveUser, L.dailySolveKey) : L.dailySolveUser) : L.dailySolveGuest);
  const accessOf = (userId: string): AccessInfo => {
    const g = repos.keys.grantFor(userId);
    return { active: g.active, until: g.until === null ? null : new Date(g.until).toISOString(), keys: g.keys, dailyLimit: g.active ? Math.max(L.dailySolveUser, L.dailySolveKey) : L.dailySolveUser };
  };
  /** Only the owner's own account is told anything about the panel (and only when the panel is tied to an account). */
  const panelOf = (login: string): OwnerPanelHint | null => d.owner.panelHint(login);
  const ownerGuess = ownerGuessGuard(limiter);
  const KEY_REFUSED: Record<RedeemFail, ApiError> = {
    unknown: new ApiError(404, 'not_found', 'Такого ключа нет. Проверьте, что он введён без ошибок.'),
    revoked: new ApiError(409, 'conflict', 'Этот ключ отозван владельцем.'),
    expired: new ApiError(409, 'conflict', 'Срок действия этого ключа истёк.'),
    used: new ApiError(409, 'conflict', 'Все активации этого ключа уже использованы.'),
    again: new ApiError(409, 'conflict', 'Вы уже активировали этот ключ.'),
  };
  const keyRefused = (reason: RedeemFail): ApiError => new ApiError(KEY_REFUSED[reason].status, KEY_REFUSED[reason].code, KEY_REFUSED[reason].message);
  const textbookOr400 = (id: string): Textbook => index.byId.get(id) ?? (() => { throw badRequest('Такого учебника нет в каталоге'); })();
  const userOr401 = (c: Ctx): NonNullable<Ctx['user']> => c.user ?? (() => { throw new ApiError(401, 'unauthorized', 'Войдите в аккаунт'); })();
  const userOf = (c: Ctx): NonNullable<Ctx['user']> => c.user ?? (() => { throw new ApiError(401, 'unauthorized', 'Войдите в аккаунт'); })();

  // Results of the last solves per owner, so that "save to history" cannot store anything the server did not produce.
  const recent = new Map<string, Array<{ at: number; result: SolveResult }>>();
  const remember = (owner: string, result: SolveResult): void => {
    const now = Date.now();
    const list = (recent.get(owner) ?? []).filter((x) => now - x.at < RECENT_TTL_MS);
    list.push({ at: now, result });
    recent.set(owner, list.slice(-RECENT_PER_OWNER));
    if (recent.size > 5000) recent.delete(recent.keys().next().value as string);
  };
  const takeRecent = (owner: string, id: string): SolveResult | undefined => recent.get(owner)?.find((x) => x.result.id === id && Date.now() - x.at < RECENT_TTL_MS)?.result;

  const startSession = (c: Ctx, userId: string): void => {
    if (c.sessionId) repos.sessions.delete(c.sessionId);
    const { token, idHash } = newSessionToken();
    repos.sessions.create(idHash, userId, Date.now() + config.sessionDays * 86400_000, c.userAgent, c.ipHash);
    c.setCookie(SESSION_COOKIE, token, { maxAgeSec: config.sessionDays * 86400 });
    c.sessionId = idHash;
  };

  // ── service ──────────────────────────────────────────────────────────────
  r.get('/api/health', () => ({ ok: true, version: config.version, commit: config.platform.commit, time: new Date().toISOString() }));

  r.get('/api/config', (): AppConfig => ({
    version: config.version,
    providers: engine.listProviders(),
    defaultProvider: engine.defaultProviderId(),
    features: { registration: registrationOpen(), ocr: ocr.available(), accounts: true, covers: covers.enabled, owner: d.owner.enabled(), ownerBound: d.owner.boundLogin() !== '', registrationKey: config.registrationRequiresKey },
    durableStorage: durable(),
    ocrEngines: { tesseract: ocr.tesseract().available, vision: engine.listProviders().some((p) => p.available && p.capabilities.vision) },
    limits: { maxImageBytes: L.maxImageBytes, maxTextChars: L.maxTextChars },
  }));

  r.get('/api/usage', (c) => ({ day: today(), used: repos.usage.get(ownerOf(c), 'solve', today()), limit: dailyLimit(c) }), { auth: 'optional' });

  // ── catalog ──────────────────────────────────────────────────────────────
  r.get('/api/catalog', (c) => {
    const q = parseQuery(catalogQuery, c.query);
    const page = searchCatalog(index, {
      q: q.q ?? '',
      filters: {
        subjects: (q.subject ?? '').split(',').filter(isSubjectId),
        grade: q.grade ?? null,
        author: q.author || null,
        publisher: q.publisher || null,
        yearFrom: q.yearFrom ?? null,
        yearTo: q.yearTo ?? null,
        includeUnknownYear: q.unknownYear === '1',
        level: q.level ?? null,
      },
      sort: (q.sort ?? 'relevance') as CatalogSort,
      page: q.page ?? 1,
      pageSize: q.pageSize ?? 20,
    });
    const counts = repos.exercises.countsByTextbook();
    return { ...page, exerciseCounts: Object.fromEntries(page.items.map((b) => [b.id, counts.get(b.id) ?? 0])) };
  });

  r.get('/api/catalog/:id', (c) => {
    const b = index.byId.get(c.params.id ?? '');
    if (!b) throw notFound('Учебник не найден');
    return { textbook: b, exerciseCount: repos.exercises.countsByTextbook().get(b.id) ?? 0 };
  });

  // ── theory: definitions, theorems, proofs ────────────────────────────────
  r.get('/api/theory', () => ({ sets: theory.summaries }));

  r.get('/api/theory/search', (c) => {
    const q = parseQuery(theorySearchQuery, c.query);
    return theory.search(q.q, { subject: q.subject ?? null, grade: q.grade ?? null, ...(q.limit ? { limit: q.limit } : {}) });
  });

  r.get('/api/theory/:subject/:grade', (c) => {
    const subject = c.params.subject ?? '';
    const grade = Number(c.params.grade);
    const set = isTheorySubject(subject) && Number.isInteger(grade) ? theory.get(subject, grade) : undefined;
    if (!set) throw notFound('Для этого предмета и класса теории пока нет');
    return set;
  });

  // The cover of a textbook, fetched from the source site by the server (see covers.ts). `s=l` is the large picture.
  r.get('/api/covers/:id', async (c) => {
    const img = covers.enabled ? await covers.get(c.params.id ?? '', c.query.get('s') === 'l' ? 'large' : 'small') : null;
    if (!img) throw notFound('Обложки нет');
    const cache = 'public, max-age=604800, stale-while-revalidate=2592000';
    if (c.req.headers['if-none-match'] === img.etag) return new RawReply(304, { ETag: img.etag, 'Cache-Control': cache }, null);
    return new RawReply(200, {
      'Content-Type': img.type,
      'Content-Length': img.body.length,
      ETag: img.etag,
      'Cache-Control': cache,
      // even if someone opens the image address itself, nothing in it can run
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cross-Origin-Resource-Policy': 'same-origin',
    }, img.body);
  }, { rate: { key: 'cover', max: 400, windowMs: 60_000 } });

  r.get('/api/textbooks/:id/exercises', (c) => {
    const b = index.byId.get(c.params.id ?? '');
    if (!b) throw notFound('Учебник не найден');
    const p = parseQuery(paging, c.query);
    return repos.exercises.listForTextbook(b.id, p.limit, p.offset);
  });

  r.post('/api/exercises/lookup', async (c) => {
    const b = await c.body(exerciseLookupSchema);
    const book = textbookOr400(b.textbookId);
    return { textbookId: book.id, number: b.number, matches: repos.exercises.byNumber(book.id, b.number) };
  }, { rate: { key: 'lookup', max: 40, windowMs: 60_000 } });

  // ── solving ──────────────────────────────────────────────────────────────
  /** A finished solution: kept for "save to history", and written to the account's history when asked for. */
  const keep = (c: Ctx, owner: string, result: SolveResult, save: boolean): boolean => {
    remember(owner, result);
    // while the copy outside the server cannot be reached an entry would be written to a database that is thrown away: say "not saved", never pretend
    if (!c.user || !save || d.storage?.blocked()) return false;
    repos.history.insert(c.user.id, result, false);
    repos.history.prune(c.user.id, HISTORY_KEEP);
    return true;
  };
  const solveRate = { key: 'solve', max: L.solvePerMin, windowMs: 60_000, perUser: true };

  r.post('/api/solve', async (c): Promise<SolveResponse> => {
    const body = await c.body(solveBody);
    const owner = ownerOf(c);
    const day = today();
    const used = repos.usage.get(owner, 'solve', day);
    const limit = dailyLimit(c);
    const outcome = await engine.solve({ ...body, prefs: mergePrefs(body.prefs) }, { owner, quotaExceeded: used >= limit });
    const usedNow = outcome.billable ? repos.usage.increment(owner, 'solve', day) : used;
    const saved = keep(c, owner, outcome.result, body.save === true);
    return { result: outcome.result, saved, usage: { day, used: usedNow, limit } };
  }, { auth: 'optional', rate: solveRate });

  /**
   * The same solution, sent while it is being written: "meta" first, then "delta" (and "reset" when what was shown is taken
   * back), and at the end "result" (the SolveResponse) or "error". A request that cannot be accepted is answered with the
   * usual JSON error before the stream begins.
   */
  r.post('/api/solve/stream', async (c) => {
    const body = await c.body(solveBody);
    const owner = ownerOf(c);
    const day = today();
    const used = repos.usage.get(owner, 'solve', day);
    const limit = dailyLimit(c);
    const job = engine.prepare({ ...body, prefs: mergePrefs(body.prefs) }, { owner, quotaExceeded: used >= limit });
    return new StreamReply(async (events, signal) => {
      let usedNow = used;
      let charged = false;
      let asked = false;
      // one solution counts once, from the first words of the model (or from a stop while it was still thinking)
      const charge = (): void => {
        if (charged) return;
        charged = true;
        usedNow = repos.usage.increment(owner, 'solve', day);
      };
      events.send('meta', job.meta);
      try {
        const outcome = await job.run({
          signal,
          onRequest: () => {
            asked = true;
          },
          onToken: charge,
          onUpdate: (u) => events.send('delta', u),
          onReset: () => events.send('reset', {}),
        });
        if (outcome.billable) charge();
        if (signal.aborted) return;
        const saved = keep(c, owner, outcome.result, body.save === true);
        events.send('result', { result: outcome.result, saved, usage: { day, used: usedNow, limit } } satisfies SolveResponse);
      } catch (e) {
        if (e instanceof SolveCancelled || signal.aborted) {
          if (asked) charge();
          return;
        }
        const err = e instanceof ApiError ? e : new ApiError(500, 'internal', 'Внутренняя ошибка сервера');
        if (!(e instanceof ApiError)) log.error('unhandled error', { path: '/api/solve/stream', err: e instanceof Error ? `${e.name}: ${e.message}` : String(e) });
        if (err.status >= 500) repos.errors.note('api', err.code, err.message, 'POST /api/solve/stream');
        events.send('error', { status: err.status, code: err.code, message: err.message, ...(err.retryAfterSec ? { retryAfterSec: err.retryAfterSec } : {}) });
      }
    });
  }, { auth: 'optional', rate: solveRate });

  r.post('/api/ocr', async (c) => {
    const b = await c.body(ocrRequestSchema);
    const image = Buffer.from(b.image, 'base64');
    if (image.length < 64) throw badRequest('Пустое или повреждённое изображение');
    const owner = ownerOf(c);
    const day = today();
    const over = repos.usage.get(owner, 'ocr', day) >= dailyLimit(c);
    let engineChoice = b.engine;
    if (over) {
      if (engineChoice === 'vision' || !ocr.tesseract().available) throw new ApiError(429, 'quota_exceeded', 'Дневной лимит распознавания через ИИ исчерпан и обновится завтра. Введите текст вручную.');
      engineChoice = 'tesseract';
    }
    const result = await ocr.run({ image, mime: b.mime, engine: engineChoice, provider: b.provider ?? null, model: b.model ?? null, subjectHint: b.subjectHint ?? null });
    if (result.provider !== 'tesseract') repos.usage.increment(owner, 'ocr', day);
    return result;
  }, { auth: 'optional', rate: { key: 'ocr', max: L.ocrPerMin, windowMs: 60_000, perUser: true }, bodyLimit: L.maxBodyBytes });

  // ── accounts ─────────────────────────────────────────────────────────────
  r.post('/api/auth/register', async (c) => {
    if (!registrationOpen()) throw forbidden(config.registrationAuto ? 'Регистрация откроется, когда на сервере появится постоянное хранилище: иначе аккаунты пропадали бы при перезапуске' : 'Регистрация на этом сервере отключена');
    const wait = limiter.check(`register:${c.ipHash}`, 6, 3600_000);
    if (wait) throw new ApiError(429, 'rate_limited', 'Слишком много регистраций с этого адреса. Попробуйте позже.', { retryAfterSec: wait });
    const b = await c.body(registerSchema);
    // The login the owner's panel is tied to is the owner's: it is not made by a registration (the owner signs in with the key).
    if (d.owner.isReserved(b.login)) throw forbidden('Этот логин принадлежит владельцу сервиса. Владелец входит во вкладке «Вход»: логин и ключ владельца вместо пароля.');
    // an invitation from the owner: required on a server that is set to accept nobody without one, otherwise optional
    const typed = (b.accessKey ?? '').trim();
    if (config.registrationRequiresKey && !typed) throw badRequest('Для регистрации нужен ключ доступа от владельца');
    const keyHash = typed ? (() => { const n = normalizeAccessKey(typed); return n ? hashAccessKey(n) : null; })() : null;
    if (typed && !keyHash) throw badRequest('Ключ доступа указан неверно');
    const problem = passwordProblem(b.password, b.login);
    if (problem) throw badRequest(problem);
    if (repos.users.byLogin(b.login)) throw conflict('Этот логин уже занят');
    const { salt, hash, params } = await hashPassword(b.password);
    let made;
    try {
      made = repos.users.createWithKey(b.login, b.displayName?.trim() || null, salt, hash, params, keyHash);
    } catch {
      throw conflict('Этот логин уже занят');
    }
    if (!made.ok) throw keyRefused(made.reason);
    startSession(c, made.user.id);
    c.status = 201;
    return { user: repos.users.toPublic(made.user), access: accessOf(made.user.id), ownerPanel: panelOf(made.user.login) };
  }, { auth: 'optional' });

  // Only FAILED attempts are counted: many students share one IP (school Wi-Fi, mobile carrier NAT).
  const failKeys = (c: Ctx, login: string): [string, string] => [`loginfail:ip:${c.ipHash}`, `loginfail:user:${login}`];
  const failWait = (c: Ctx, login: string): number => {
    const [ip, user] = failKeys(c, login);
    return Math.max(limiter.exceeded(ip, L.authPer10Min, 600_000), limiter.exceeded(user, Math.min(10, L.authPer10Min), 600_000));
  };
  const failRecord = (c: Ctx, login: string): void => failKeys(c, login).forEach((k) => limiter.record(k));
  const tooMany = (wait: number): ApiError => new ApiError(429, 'rate_limited', 'Слишком много неудачных попыток. Подождите немного.', { retryAfterSec: wait });

  /**
   * The owner's account has no password of its own: the owner's key is the password. So the account exists as soon as the key does
   * (also on a server whose files are erased at every restart and where nobody else can register), and there is no second secret
   * to keep. The same sign-in opens the panel (it has its own session and clock), so the key is typed once.
   */
  const ownerAccountLogin = async (c: Ctx, typed: string) => {
    if (!d.owner.enabled()) throw forbidden('Вход владельца не настроен: на сервере не задан ключ OWNER_KEY.');
    const wait = ownerGuess.wait(c.ipHash);
    if (wait) throw tooMany(wait);
    if (!(await d.owner.verifyKey(typed))) {
      ownerGuess.record(c.ipHash);
      throw new ApiError(401, 'unauthorized', 'Неверный логин или пароль');
    }
    const login = d.owner.boundLogin();
    const unusable = async () => hashPassword(randomBytes(32).toString('hex')); // nobody knows it: only the key opens this account
    let row = repos.users.byLogin(login);
    if (!row) {
      const h = await unusable();
      row = repos.users.create(login, null, h.salt, h.hash, h.params);
      repos.meta.set('owner_account', row.id);
    } else if (repos.meta.get('owner_account') !== row.id) {
      // An account with this login that the owner did not make (it was made before the login was reserved) is the owner's now:
      // its old password stops working and whoever was signed in to it is signed out.
      const h = await unusable();
      repos.users.setPassword(row.id, h.salt, h.hash, h.params);
      repos.sessions.deleteAllForUser(row.id);
      if (row.status === 'blocked') repos.users.setStatus(row.id, 'active');
      repos.meta.set('owner_account', row.id);
      row = repos.users.byId(row.id) ?? row;
    }
    startSession(c, row.id);
    repos.users.markSeen(row.id);
    const os = d.owner.startSession({ ipHash: c.ipHash, userAgent: c.userAgent });
    c.setCookie(OWNER_COOKIE, os.token, { maxAgeSec: config.owner.sessionHours * 3600, ...OWNER_COOKIE_OPTS });
    repos.admin.log('owner.login', null, 'вместе со входом в аккаунт', c.ipHash);
    return { user: repos.users.toPublic(row), access: accessOf(row.id), ownerPanel: panelOf(row.login) };
  };

  r.post('/api/auth/login', async (c) => {
    const b = await c.body(loginSchema);
    if (d.owner.isReserved(b.login)) return ownerAccountLogin(c, b.password);
    // an account made before the copy became unreachable cannot be looked up now (the database is empty), and saying "wrong password" would be a lie
    if (d.storage?.blocked()) throw storageDown();
    const wait = failWait(c, b.login);
    if (wait) throw tooMany(wait);
    const row = repos.users.byLogin(b.login);
    const ok = row ? await verifyPassword(b.password, row.pass_salt, row.pass_hash, row.pass_params) : await verifyDummy(b.password);
    if (!row || !ok) {
      failRecord(c, b.login);
      throw new ApiError(401, 'unauthorized', 'Неверный логин или пароль');
    }
    // said only to the one who knows the password, so the message does not tell strangers which logins exist
    if (row.status === 'blocked') throw new ApiError(403, 'forbidden', 'Этот аккаунт заблокирован владельцем сервиса.');
    startSession(c, row.id);
    repos.users.markSeen(row.id);
    return { user: repos.users.toPublic(row), access: accessOf(row.id), ownerPanel: panelOf(row.login) };
  }, { auth: 'optional' });

  r.post('/api/auth/logout', (c) => {
    if (c.sessionId) repos.sessions.delete(c.sessionId);
    c.clearCookie(SESSION_COOKIE);
    return { ok: true };
  }, { auth: 'optional' });

  r.get('/api/me', (c) => ({ user: c.user, access: c.user ? accessOf(c.user.id) : null, ownerPanel: c.user ? panelOf(c.user.login) : null }), { auth: 'optional' });

  // An access key from the owner: more requests a day for as long as the key lives. Wrong guesses are counted and limited.
  r.post('/api/me/key', async (c) => {
    const u = userOr401(c);
    const b = await c.body(accessKeySchema);
    // A person gets ten wrong keys an hour. The address gets more: a whole school sits behind one, and a key has 100 random bits,
    // so no number of attempts a server can serve would find one.
    const ipKey = `keyfail:ip:${c.ipHash}`;
    const userKey = `keyfail:user:${u.id}`;
    const wait = Math.max(limiter.exceeded(userKey, 10, 3600_000), limiter.exceeded(ipKey, 100, 3600_000));
    if (wait) throw new ApiError(429, 'rate_limited', 'Слишком много неверных ключей. Попробуйте позже.', { retryAfterSec: wait });
    const normalized = normalizeAccessKey(b.key);
    const res = normalized ? repos.keys.redeem(hashAccessKey(normalized), u.id) : ({ ok: false, reason: 'unknown' } as const);
    if (!res.ok) {
      if (res.reason === 'unknown') [userKey, ipKey].forEach((k) => limiter.record(k));
      throw keyRefused(res.reason);
    }
    return { access: accessOf(u.id) };
  }, { auth: 'required' });

  r.patch('/api/me', async (c) => {
    const u = userOf(c);
    const b = await c.body(profileUpdateSchema);
    const name = b.displayName?.trim() || null;
    repos.users.setDisplayName(u.id, name);
    return { user: { ...u, displayName: name } };
  }, { auth: 'required' });

  r.post('/api/me/password', async (c) => {
    const u = userOf(c);
    const b = await c.body(changePasswordSchema);
    if (d.owner.isReserved(u.login)) throw conflict('У аккаунта владельца нет отдельного пароля: он входит с ключом владельца. Ключ меняется в панели: Обзор → Безопасность.');
    const wait = failWait(c, u.login);
    if (wait) throw tooMany(wait);
    const row = repos.users.byId(u.id);
    if (!row || !(await verifyPassword(b.current, row.pass_salt, row.pass_hash, row.pass_params))) {
      failRecord(c, u.login);
      throw new ApiError(401, 'unauthorized', 'Текущий пароль указан неверно');
    }
    const problem = passwordProblem(b.next, u.login);
    if (problem) throw badRequest(problem);
    const h = await hashPassword(b.next);
    repos.users.setPassword(u.id, h.salt, h.hash, h.params);
    const revoked = c.sessionId ? repos.sessions.deleteOthers(u.id, c.sessionId) : 0;
    return { ok: true, otherSessionsClosed: revoked };
  }, { auth: 'required' });

  r.delete('/api/me', async (c) => {
    const u = userOf(c);
    const b = await c.body(deleteAccountSchema);
    // the owner's account is confirmed with the owner's key (and the wrong ones are counted like at the owner's sign-in)
    const isOwnerAccount = d.owner.isReserved(u.login);
    const wait = isOwnerAccount ? ownerGuess.wait(c.ipHash) : failWait(c, u.login);
    if (wait) throw tooMany(wait);
    const row = repos.users.byId(u.id);
    const proven = isOwnerAccount ? await d.owner.verifyKey(b.password) : row !== undefined && (await verifyPassword(b.password, row.pass_salt, row.pass_hash, row.pass_params));
    if (!row || !proven) {
      if (isOwnerAccount) ownerGuess.record(c.ipHash);
      else failRecord(c, u.login);
      throw new ApiError(401, 'unauthorized', isOwnerAccount ? 'Ключ владельца указан неверно' : 'Пароль указан неверно');
    }
    repos.users.delete(u.id); // history, favorites, sessions and settings go with it (ON DELETE CASCADE)
    c.clearCookie(SESSION_COOKIE);
    recent.delete(`u:${u.id}`);
    log.info('account deleted');
    return { ok: true };
  }, { auth: 'required' });

  r.get('/api/me/sessions', (c) => ({ sessions: repos.sessions.list(userOf(c).id, c.sessionId) }), { auth: 'required' });

  r.delete('/api/me/sessions/:id', (c) => {
    const u = userOf(c);
    const n = repos.sessions.deleteByPublicId(u.id, c.params.id ?? '');
    if (n === 0) throw notFound('Сеанс не найден');
    return { ok: true };
  }, { auth: 'required' });

  r.post('/api/me/sessions/revoke-others', (c) => ({ closed: c.sessionId ? repos.sessions.deleteOthers(userOf(c).id, c.sessionId) : 0 }), { auth: 'required' });

  r.get('/api/me/storage', (c) => {
    const u = userOf(c);
    return { history: repos.history.stats(u.id), favorites: repos.favorites.list(u.id).length, sessions: repos.sessions.list(u.id, c.sessionId).length };
  }, { auth: 'required' });

  r.get('/api/me/export', (c) => {
    const u = userOf(c);
    c.headers['Content-Disposition'] = 'attachment; filename="solvex-export.json"';
    const s = repos.users.getSettings(u.id);
    return { exportedAt: new Date().toISOString(), user: u, settings: s ? JSON.parse(s.json) : null, favorites: repos.favorites.list(u.id), history: repos.history.all(u.id) };
  }, { auth: 'required', rate: { key: 'export', max: 6, windowMs: 3600_000, perUser: true } });

  // ── history & favorites (account only; guests keep theirs on the device) ─
  r.get('/api/history', (c) => {
    const u = userOf(c);
    const p = parseQuery(paging.extend({ q: z.string().trim().max(120).optional(), subject: z.string().max(30).optional(), favorite: z.enum(['0', '1']).optional() }), c.query);
    return repos.history.list(u.id, { limit: p.limit, offset: p.offset, ...(p.q ? { q: p.q } : {}), ...(p.subject ? { subject: p.subject } : {}), ...(p.favorite === '1' ? { favorite: true } : {}) });
  }, { auth: 'required' });

  r.get('/api/history/:id', (c) => {
    const item = repos.history.get(userOf(c).id, c.params.id ?? '');
    if (!item) throw notFound('Запись не найдена');
    return item;
  }, { auth: 'required' });

  r.post('/api/history', async (c) => {
    const u = userOf(c);
    const b = await c.body(historySaveBody);
    const result = takeRecent(ownerOf(c), b.resultId);
    if (!result) throw notFound('Этот результат уже недоступен для сохранения. Решите задание заново.');
    repos.history.insert(u.id, result, b.favorite === true);
    repos.history.prune(u.id, HISTORY_KEEP);
    c.status = 201;
    return { ok: true, id: result.id };
  }, { auth: 'required' });

  r.patch('/api/history/:id', async (c) => {
    const b = await c.body(favoriteFlagBody);
    if (repos.history.setFavorite(userOf(c).id, c.params.id ?? '', b.favorite) === 0) throw notFound('Запись не найдена');
    return { ok: true };
  }, { auth: 'required' });

  r.delete('/api/history/:id', (c) => {
    if (repos.history.delete(userOf(c).id, c.params.id ?? '') === 0) throw notFound('Запись не найдена');
    return { ok: true };
  }, { auth: 'required' });

  r.delete('/api/history', (c) => ({ deleted: repos.history.clear(userOf(c).id, c.query.get('keepFavorites') === '1') }), { auth: 'required' });

  r.get('/api/favorites', (c) => {
    const kind = c.query.get('kind');
    return { items: repos.favorites.list(userOf(c).id, kind === 'textbook' || kind === 'task' ? kind : undefined) };
  }, { auth: 'required' });

  r.put('/api/favorites', async (c) => {
    const b = await c.body(favoriteSchema);
    if (b.kind === 'textbook') textbookOr400(b.refId);
    repos.favorites.add(userOf(c).id, b.kind, b.refId);
    return { ok: true };
  }, { auth: 'required' });

  r.delete('/api/favorites', (c) => {
    const b = favoriteSchema.safeParse({ kind: c.query.get('kind'), refId: c.query.get('refId') });
    if (!b.success) throw badRequest('Укажите kind и refId');
    repos.favorites.remove(userOf(c).id, b.data.kind, b.data.refId);
    return { ok: true };
  }, { auth: 'required' });

  // ── settings sync ────────────────────────────────────────────────────────
  r.get('/api/settings', (c) => {
    const s = repos.users.getSettings(userOf(c).id);
    return { settings: s ? JSON.parse(s.json) : null };
  }, { auth: 'required' });

  r.put('/api/settings', async (c) => {
    const u = userOf(c);
    const b = await c.body(settingsBlobSchema);
    const stored = repos.users.getSettings(u.id);
    if (stored && stored.updatedAt > b.updatedAt) return { applied: false, settings: JSON.parse(stored.json) };
    repos.users.setSettings(u.id, JSON.stringify(b), b.updatedAt);
    return { applied: true, settings: b };
  }, { auth: 'required', bodyLimit: 256_000, rate: { key: 'settings', max: 60, windowMs: 60_000, perUser: true } });

  // ── the owner ────────────────────────────────────────────────────────────
  registerOwnerRoutes(r, d);
}
