import { createHash, randomUUID } from 'node:crypto';
import { DEFAULT_EXTERNAL_SOURCE_IDS, buildExternalLinks } from '../../shared/external.ts';
import { crossCheck } from '../../shared/localSolver/answerCheck.ts';
import { solveLocally } from '../../shared/localSolver/solve.ts';
import type { LiveUpdate, SolveMeta } from '../../shared/live.ts';
import { VARIANT_PLAN, detectCategory, gradeLabel, subjectById } from '../../shared/subjects.ts';
import type { VariantSlot } from '../../shared/subjects.ts';
import type {
  AiPrefs, ProviderInfo, Provenance, ResultOrigin, SolutionVariant, SolveRequest, SolveResult, TaskCategory, TaskInfo, Textbook, VerificationInfo,
} from '../../shared/types.ts';
import type { Config } from '../config.ts';
import { ApiError } from '../http.ts';
import type { Logger } from '../logger.ts';
import type { Monitor } from '../monitor.ts';
import type { Repos } from '../repo.ts';
import { createLiveReader } from './liveReader.ts';
import { findMatches } from './matching.ts';
import { modelFor, tierFor } from './route.ts';
import type { AiProvider, RawSolution, RawVariant, SolveInput } from './types.ts';
import { ProviderError } from './types.ts';

export interface EngineDeps {
  config: Config;
  repos: Repos;
  log: Logger;
  /** what happens to calls to the providers is measured here (the owner's panel shows it) */
  monitor?: Monitor;
  providers: AiProvider[];
  getTextbook: (id: string) => Textbook | undefined;
  now?: () => number;
  /** the pause between two tries of one request (tests replace it) */
  sleep?: (ms: number) => Promise<void>;
}

export interface SolveContext {
  /** "u:<id>" or "g:<ip hash>": used as the voter id when a task text is contributed */
  owner: string;
  /** the daily limit of paid model calls is used up: only cached or built-in results are possible */
  quotaExceeded?: boolean;
}

export interface SolveOutcome {
  result: SolveResult;
  /** true when a paid model was actually called (counts against the daily quota) */
  billable: boolean;
  cached: boolean;
}

/** Where an answer goes while it is being written (POST /api/solve/stream). */
export interface LiveSink {
  /** aborted when the person stops the answer or leaves */
  signal: AbortSignal;
  /** the request is on its way to a paid model */
  onRequest(): void;
  /** a piece of text arrived from the model */
  onToken(): void;
  onUpdate(update: LiveUpdate): void;
  /** what was shown will not be the answer: take it back */
  onReset(): void;
}

/** The person stopped the answer before it was finished: not an error of anyone's. */
export class SolveCancelled extends Error {
  constructor() {
    super('cancelled');
    this.name = 'SolveCancelled';
  }
}

export interface SolveJob {
  /** what is known before the model is asked */
  meta: SolveMeta;
  /** to be called once */
  run(live?: LiveSink): Promise<SolveOutcome>;
}

export interface Engine {
  listProviders(): ProviderInfo[];
  defaultProviderId(): string | null;
  getProvider(id: string): AiProvider | undefined;
  /** validates the request and decides how it will be solved: whatever can be refused is refused here, before anything is spent */
  prepare(req: SolveRequest, ctx: SolveContext): SolveJob;
  solve(req: SolveRequest, ctx: SolveContext): Promise<SolveOutcome>;
}

const NOT_VERIFIED: VerificationInfo = { performed: false, method: 'none', verdict: 'unknown', note: 'Ответ не проверялся независимо: сверьте его с учителем или учебником.' };
const MAX_INFLIGHT = 16;
const CACHE_TTL_MS = 24 * 3600_000;
const CACHE_MAX = 300;
/** how long a chosen (strong or fast) model that could not be used is left alone */
const SIDELINE_MS = 3600_000;

/** Gives up when nothing has arrived for `idleMs`, or when the whole answer takes four times that. */
function patience(idleMs: number): { signal: AbortSignal; touch(): void; stop(): void } {
  const ctl = new AbortController();
  const giveUp = (): void => ctl.abort(new DOMException('timeout', 'TimeoutError'));
  let idle = setTimeout(giveUp, idleMs);
  const whole = setTimeout(giveUp, idleMs * 4);
  return {
    signal: ctl.signal,
    touch() {
      clearTimeout(idle);
      idle = setTimeout(giveUp, idleMs);
    },
    stop() {
      clearTimeout(idle);
      clearTimeout(whole);
    },
  };
}

/** The errors after which the ordinary model is asked instead of the one that was chosen for the task. */
function chosenModelUnusable(e: unknown): boolean {
  if (!(e instanceof ProviderError)) return false;
  if (e.kind === 'auth' || e.kind === 'bad_output' || e.kind === 'unsupported') return true;
  return e.kind === 'upstream' && [400, 403, 404, 410, 422].includes(e.status ?? 0);
}

/** What is cached: the model's work, without anything that depends on the database or on the person. */
interface Core {
  answer: string | null;
  variants: RawVariant[];
  provenance: Provenance;
  verification: VerificationInfo;
  warnings: string[];
}

class TtlCache<T> {
  private m = new Map<string, { v: T; exp: number }>();
  private max: number;
  private ttl: number;
  private now: () => number;
  constructor(max: number, ttl: number, now: () => number) {
    this.max = max;
    this.ttl = ttl;
    this.now = now;
  }
  get(key: string): T | undefined {
    const e = this.m.get(key);
    if (!e) return undefined;
    if (e.exp <= this.now()) {
      this.m.delete(key);
      return undefined;
    }
    this.m.delete(key);
    this.m.set(key, e); // most recently used goes last
    return e.v;
  }
  set(key: string, v: T): void {
    this.m.delete(key);
    this.m.set(key, { v, exp: this.now() + this.ttl });
    while (this.m.size > this.max) {
      const oldest = this.m.keys().next().value;
      if (oldest === undefined) break;
      this.m.delete(oldest);
    }
  }
}

/** Which variants to ask for: required ones first, then the optional ones the person switched on, capped by their limit. */
export function buildPlan(category: TaskCategory, prefs: Pick<AiPrefs, 'autoShort' | 'showAlternatives' | 'autoCheck' | 'variants'>, providerMax = 4): VariantSlot[] {
  const all = VARIANT_PLAN[category];
  const slots = all.filter((s) => prefs.autoShort || s.kind !== 'short');
  const core = slots.filter((s) => s.core);
  const check = prefs.autoCheck ? slots.filter((s) => s.kind === 'check') : [];
  const alt = prefs.showAlternatives ? slots.filter((s) => !s.core && s.kind !== 'check') : [];
  const cap = Math.max(1, Math.min(prefs.variants, providerMax));
  const chosen = new Set([...core, ...check, ...alt].slice(0, cap));
  const plan = slots.filter((s) => chosen.has(s));
  return plan.length > 0 ? plan : [all[0] as VariantSlot];
}

export function createEngine(deps: EngineDeps): Engine {
  const { config, repos, log } = deps;
  const now = deps.now ?? (() => Date.now());
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const providers = new Map(deps.providers.map((p) => [p.id, p]));
  const cache = new TtlCache<Core>(CACHE_MAX, CACHE_TTL_MS, now);
  let inflight = 0;

  const local: AiProvider = (() => {
    const p = providers.get('local');
    if (!p) throw new Error('The built-in provider "local" must be registered');
    return p;
  })();

  const isAvailable = (p: AiProvider): boolean => p.info().available;

  function defaultProviderId(): string | null {
    const wanted = providers.get(config.ai.defaultProvider);
    if (wanted && isAvailable(wanted)) return wanted.id;
    const other = deps.providers.find((p) => p.id !== 'local' && isAvailable(p));
    return other?.id ?? (isAvailable(local) ? 'local' : null);
  }

  function mapError(e: unknown, provider: AiProvider): ApiError | null {
    if (!(e instanceof ProviderError)) return null;
    log.warn('ai provider error', { provider: provider.id, kind: e.kind, status: e.status });
    switch (e.kind) {
      case 'auth':
        return new ApiError(502, 'ai_unavailable', 'ИИ-провайдер отклонил ключ сервера или у него закончились средства. Это настройка сервера: сообщите администратору.');
      case 'rate':
        return new ApiError(429, 'rate_limited', 'ИИ-провайдер сейчас перегружен. Попробуйте через минуту.', { retryAfterSec: 30 });
      case 'quota':
        return new ApiError(429, 'quota_exceeded', 'Дневной бесплатный лимит ИИ-провайдера исчерпан и обновится позже (у Cloudflare — в 00:00 UTC). Вычисления и уравнения встроенный решатель решает без ограничений.');
      case 'timeout':
        return new ApiError(504, 'ai_failed', 'ИИ не успел ответить. Попробуйте ещё раз или выберите менее подробный режим.');
      case 'unavailable':
        return new ApiError(503, 'ai_unavailable', e.message);
      case 'unsupported':
        return new ApiError(422, 'unsupported_task', e.message);
      case 'bad_output':
        return new ApiError(502, 'ai_failed', 'ИИ вернул ответ в неожиданном виде. Попробуйте ещё раз.');
      default:
        return new ApiError(502, 'ai_failed', e.message);
    }
  }

  /**
   * How long to wait before asking again, or null when a second try is pointless. Worth one more try: malformed output,
   * a short rate-limit pause (a long one is reported instead of making the person wait), a provider-side 5xx, a dropped
   * connection. Not worth it: a timeout (the person has already waited a whole timeout), a wrong key, a refused request.
   */
  function retryDelay(e: unknown): number | null {
    if (!(e instanceof ProviderError)) return null;
    switch (e.kind) {
      case 'bad_output':
        return 0;
      case 'rate':
        return e.retryAfterMs === undefined ? 1500 : e.retryAfterMs <= 4000 ? Math.max(500, e.retryAfterMs) : null;
      case 'unavailable':
        return 800;
      case 'upstream':
        return e.status !== undefined && e.status >= 500 ? 800 : null;
      default:
        return null;
    }
  }

  /** models that were chosen for a task and could not be used, with the time until which they are left alone */
  const sidelined = new Map<string, number>();

  /** One model call with its retry. */
  async function attempt(provider: AiProvider, input: SolveInput, live?: LiveSink): Promise<RawSolution> {
    const paid = provider.id !== 'local';
    let lastError: unknown;
    const t0 = now();
    for (let n = 0; n < 2; n++) {
      // an answer that could not be read is asked for once more in one piece: the provider's JSON mode applies then
      const unreadable = lastError instanceof ProviderError && lastError.kind === 'bad_output';
      const asked = now();
      let first: number | null = null;
      let chars = 0;
      try {
        if (live && paid) live.onRequest();
        let raw: RawSolution;
        if (live && provider.solveStream && !unreadable) {
          const wait = patience(config.ai.timeoutMs);
          const read = createLiveReader(
            (u) => live.onUpdate(u),
            () => live.onReset(),
          );
          try {
            raw = await provider.solveStream(input, AbortSignal.any([live.signal, wait.signal]), (delta) => {
              wait.touch();
              if (!delta) return;
              first ??= now();
              chars += delta.length;
              live.onToken();
              read(delta);
            });
          } finally {
            wait.stop();
          }
        } else {
          const timeout = AbortSignal.timeout(config.ai.timeoutMs);
          raw = await provider.solve(input, live ? AbortSignal.any([live.signal, timeout]) : timeout);
        }
        if (live?.signal.aborted) throw new SolveCancelled();
        if (paid) {
          const writing = first === null ? 0 : now() - first;
          deps.monitor?.ai(provider.id, {
            ok: true,
            ms: now() - t0,
            ...(first !== null ? { ttftMs: first - asked } : {}),
            // tokens per second, a token taken as four characters (providers do not report them in a stream)
            ...(writing >= 200 ? { speed: Math.round((chars / 4 / writing) * 10_000) / 10 } : {}),
          });
        }
        return raw;
      } catch (e) {
        if (live?.signal.aborted) throw new SolveCancelled();
        lastError = e;
        const pause = n === 0 ? retryDelay(e) : null;
        if (pause === null) break;
        if (first !== null) live?.onReset();
        if (pause > 0) await sleep(pause);
        if (live?.signal.aborted) throw new SolveCancelled();
      }
    }
    if (paid) noteProviderFailure(provider, lastError);
    throw lastError;
  }

  /** `chosen`: the model was picked for this task, so the ordinary one may answer when it cannot. */
  async function callProvider(provider: AiProvider, input: SolveInput, live?: LiveSink, chosen = false): Promise<RawSolution> {
    try {
      return await attempt(provider, input, live);
    } catch (e) {
      if (!chosen || !input.model || !chosenModelUnusable(e)) throw e;
      // a single unreadable answer says nothing about the model; a refusal does
      if ((e as ProviderError).kind !== 'bad_output') sidelined.set(`${provider.id}:${input.model}`, now() + SIDELINE_MS);
      log.warn('the chosen model could not be used, asking the ordinary one', { provider: provider.id, model: input.model });
      live?.onReset();
      return attempt(provider, { ...input, model: null }, live);
    }
  }

  /** The outcome of a real call that failed: into the measurements and into the journal (the kind and the status only, never the text of the person). */
  function noteProviderFailure(provider: AiProvider, e: unknown): void {
    const kind = e instanceof ProviderError ? e.kind : 'unknown';
    const status = e instanceof ProviderError ? e.status : undefined;
    deps.monitor?.ai(provider.id, { ok: false, kind, ...(status !== undefined ? { status } : {}) });
    repos.errors.note('ai', kind, `${provider.name}: ${kind}${status !== undefined ? ` (HTTP ${status})` : ''}`);
  }

  function pickModel(provider: AiProvider, requested: string | null, warnings: string[]): string | null {
    const info = provider.info();
    if (!requested || provider.id === 'local') return null;
    if (info.models.includes(requested)) return requested;
    warnings.push(`Модель «${requested}» не разрешена на этом сервере, использована модель по умолчанию.`);
    return null;
  }

  function prepare(req: SolveRequest, ctx: SolveContext): SolveJob {
    const prefs = req.prefs;
    const warnings: string[] = [];
    const textbook = req.textbookId ? deps.getTextbook(req.textbookId) ?? null : null;
    if (req.textbookId && !textbook) throw new ApiError(400, 'bad_request', 'Такого учебника нет в каталоге');
    if (req.text.length > config.limits.maxTextChars) throw new ApiError(400, 'bad_request', `Условие длиннее ${config.limits.maxTextChars} символов`);

    let subject = req.subject;
    if (textbook && textbook.subject !== subject) {
      warnings.push(`Предмет изменён на «${subjectById(textbook.subject).name}»: так указано у выбранного учебника.`);
      subject = textbook.subject;
    }
    let grade = req.grade;
    if (grade === null && textbook?.grades.length === 1) grade = textbook.grades[0] ?? null;
    else if (grade !== null && textbook && textbook.grades.length > 0 && !textbook.grades.includes(grade)) {
      warnings.push(`Выбранный класс (${grade}) не совпадает с классом учебника (${gradeLabel(textbook.grades)}).`);
    }
    const number = req.exerciseNumber?.trim() || null;
    let text = req.text.trim().replace(/\r/g, '');
    const category = detectCategory(subject, text, req.taskType);

    // 1) exact / similar tasks from the shared base (never presented as the publisher's original)
    const matches = findMatches(repos, { textbook, number, text, subject });
    warnings.push(...matches.warnings);
    const exact = matches.exact;
    if (prefs.preferExact && exact && exact.text !== text && (exact.verified || exact.confirmations >= 2)) {
      text = exact.text;
      warnings.push('Для решения взят текст задания из базы учебника (его подтвердили другие пользователи): он почти не отличается от введённого.');
    }

    // 2) which provider
    const localTry = category === 'computational' ? solveLocally(text) : null;
    const localOk = localTry?.ok === true;
    const requestedId = prefs.provider ?? config.ai.defaultProvider;
    let provider = providers.get(requestedId);
    if (!provider) throw new ApiError(400, 'bad_request', `Неизвестный ИИ-провайдер «${requestedId}»`);
    if (!isAvailable(provider)) {
      const reason = provider.info().reason ?? 'провайдер недоступен';
      if (localOk) {
        warnings.push(`${provider.name} недоступен (${reason}); задание решено встроенным решателем.`);
        provider = local;
      } else {
        throw new ApiError(503, 'ai_unavailable', `${provider.name} недоступен: ${reason}. Выберите другого провайдера в настройках или попросите администратора настроить ключ.`);
      }
    }
    if (provider.id === 'local' && !localOk) {
      throw new ApiError(422, 'unsupported_task', localTry && !localTry.ok ? `Встроенный решатель не справился: ${localTry.message}` : 'Встроенный решатель умеет только вычисления, уравнения и неравенства. Для этого задания выберите ИИ-провайдера.');
    }

    const task: TaskInfo = { text, subject, grade, textbookId: textbook?.id ?? null, exerciseNumber: number, origin: req.origin, category };

    // 3) model, variants to ask for, cache
    let used: AiProvider = provider;
    let model = pickModel(used, prefs.model, warnings);
    // nobody picked a model: a proof or a long senior problem gets the stronger one, a very simple question the quicker one
    let chosen = false;
    let strong = false;
    if (model === null && used.id !== 'local') {
      const tier = tierFor(task, prefs);
      const wanted = modelFor(config, used.id, tier);
      if (wanted && (sidelined.get(`${used.id}:${wanted}`) ?? 0) <= now()) {
        model = wanted;
        chosen = true;
        strong = tier === 'strong';
      }
    }
    // "…и выполните проверку" in the task text makes the check variant part of the answer whatever the switch says
    const wantsCheck = category === 'computational' && /провер(?:ку|ьте)/iu.test(text);
    const planPrefs = { ...prefs, autoCheck: prefs.autoCheck || wantsCheck };
    let plan = buildPlan(category, planPrefs, used.info().capabilities.maxVariants);
    const keyFor = (p: AiProvider, m: string | null, pl: VariantSlot[]): string =>
      createHash('sha256').update(JSON.stringify([text.replace(/\s+/g, ' '), subject, grade, category, task.textbookId, number, p.id, m, pl.map((s) => s.kind), prefs.profile, prefs.detail, prefs.length, prefs.difficulty, prefs.style, prefs.userNote.trim()])).digest('hex');
    const key = keyFor(used, model, plan);

    const cached = used.id === 'local' ? undefined : cache.get(key);

    if (!cached && used.id !== 'local' && ctx.quotaExceeded) {
      if (!localOk) throw new ApiError(429, 'quota_exceeded', 'Дневной лимит запросов к ИИ исчерпан и обновится завтра. Вычисления и уравнения встроенный решатель решает без ограничений.');
      warnings.push('Дневной лимит запросов к ИИ исчерпан, поэтому задание решено встроенным решателем.');
      used = local;
      model = null;
      chosen = strong = false;
      plan = buildPlan(category, planPrefs, used.info().capabilities.maxVariants);
    }
    const busy = (): ApiError => new ApiError(429, 'rate_limited', 'Сервер сейчас занят другими запросами. Повторите через несколько секунд.', { retryAfterSec: 5 });
    if (!cached && used.id !== 'local' && inflight >= MAX_INFLIGHT) throw busy();

    const meta: SolveMeta = {
      provider: used.id,
      providerName: used.name,
      model: used.id === 'local' ? null : (cached?.provenance.model ?? model ?? used.info().defaultModel),
      strong,
      category,
      plan: plan.map((slot) => ({ kind: slot.kind, title: slot.title })),
      cached: cached !== undefined,
    };

    async function run(live?: LiveSink): Promise<SolveOutcome> {
      let core = cached;
      let billable = false;
      const fromCache = core !== undefined;

      if (!core) {
        if (inflight >= MAX_INFLIGHT && used.id !== 'local') throw busy();
        inflight++;
        try {
          let raw: RawSolution | undefined;
          try {
            raw = await callProvider(used, { task, textbook, plan, prefs, model }, live, chosen);
            billable = used.id !== 'local';
          } catch (e) {
            const mapped = mapError(e, used);
            if (!mapped) throw e;
            if (used.id !== 'local' && localOk && mapped.code !== 'unsupported_task') {
              warnings.push(`${used.name} не ответил (${mapped.message}). Задание решено встроенным решателем.`);
              used = local;
              plan = buildPlan(category, planPrefs, used.info().capabilities.maxVariants);
              live?.onReset();
              raw = await callProvider(used, { task, textbook, plan, prefs, model: null }, live);
            } else throw mapped;
          }
          core = finalize(raw, used, task, plan, prefs, localOk);
        } finally {
          inflight--;
        }
        if (used.id !== 'local') cache.set(key, core);
      }

      // 4) contribute the task text (opt-in) so that other students can find it by textbook + number
      if (req.contribute && textbook && number && req.origin !== 'catalog' && text.length >= 8) {
        try {
          repos.exercises.upsert({ textbookId: textbook.id, number, subject, grade, text, source: req.origin === 'ocr' ? 'ocr' : 'user', voter: ctx.owner });
        } catch (e) {
          log.warn('contribute failed', { err: (e as Error).message });
        }
      }

      const id = randomUUID();
      const seen = new Map<string, number>();
      const variants: SolutionVariant[] = core.variants.map((v) => {
        const n = (seen.get(v.kind) ?? 0) + 1;
        seen.set(v.kind, n);
        return { id: `${id}-${v.kind}${n > 1 ? `-${n}` : ''}`, kind: v.kind, title: v.title ?? slotTitle(category, v.kind), body: v.body };
      });
      const result: SolveResult = {
        id,
        createdAt: new Date(now()).toISOString(),
        task,
        answer: core.answer,
        variants,
        provenance: core.provenance,
        verification: core.verification,
        exactMatch: exact,
        similar: matches.similar,
        externalLinks: prefs.externalSearch
          ? buildExternalLinks({ text, subject, grade, textbook, exerciseNumber: number }, prefs.externalSources.length ? prefs.externalSources : DEFAULT_EXTERNAL_SOURCE_IDS, prefs.searchEngine)
          : [],
        warnings: [...new Set([...warnings, ...core.warnings])],
      };
      return { result, billable: billable && !fromCache, cached: fromCache };
    }

    return { meta, run };
  }

  /** Verifies the answer independently where possible and builds the provenance label. */
  function finalize(raw: RawSolution, provider: AiProvider, task: TaskInfo, plan: VariantSlot[], prefs: AiPrefs, localOk: boolean): Core {
    if (provider.id === 'local') {
      return {
        answer: raw.answer,
        variants: raw.variants,
        provenance: { origin: 'local', provider: 'local', model: null, note: 'Решено встроенным точным решателем: без ИИ и без интернета.' },
        verification: raw.verification ?? NOT_VERIFIED,
        warnings: raw.warnings,
      };
    }
    const check = task.category === 'computational' && localOk ? crossCheck(task.text, raw.answer) : null;

    if (check?.verdict === 'mismatch') {
      // The model contradicts the exact solver: show the exact solution, never the wrong one.
      const exactSolution = solveLocally(task.text);
      if (exactSolution.ok) {
        const s = exactSolution.solution;
        const rawLocal = plan.map((slot) => s.variants.find((v) => v.kind === slot.kind)).filter((v): v is (typeof s.variants)[number] => v !== undefined);
        const variants: RawVariant[] = (rawLocal.length ? rawLocal : s.variants.slice(0, 1)).map((v) => ({ kind: v.kind, title: v.title, body: v.body }));
        return {
          answer: s.answer,
          variants,
          provenance: { origin: 'local', provider: 'local', model: null, note: 'Ответ ИИ не прошёл точную проверку и заменён решением встроенного решателя.' },
          verification: s.verification,
          warnings: [`ИИ-модель ответила «${raw.answer ?? '—'}», но точная проверка показала другой результат. Показано решение, проверенное встроенным решателем.`],
        };
      }
    }

    const model = raw.model;
    const base = { answer: raw.answer, variants: raw.variants, warnings: raw.warnings };
    if (check?.verdict === 'match') {
      return { ...base, provenance: { origin: 'mixed' as ResultOrigin, provider: provider.id, model, note: 'Решение составил ИИ, ответ независимо проверен встроенным точным решателем.' }, verification: check };
    }
    const sc = raw.selfCheck;
    let verification: VerificationInfo = check ?? NOT_VERIFIED;
    const extra: string[] = [];
    if (!check || check.verdict === 'unknown') {
      if (sc?.verdict === 'error') {
        verification = { performed: true, method: 'model', verdict: 'mismatch', note: sc.note ?? 'Модель сообщила, что нашла у себя ошибку.' };
        extra.push('Модель сама отметила, что в её решении может быть ошибка: проверьте его особенно внимательно.');
      } else if (sc?.verdict === 'doubt') {
        verification = { performed: true, method: 'model', verdict: 'unknown', note: sc.note ?? 'Модель сомневается в ответе.' };
        extra.push('Модель не уверена в ответе: сверьте его с учебником или учителем.');
      } else if (sc?.verdict === 'ok') {
        verification = { performed: true, method: 'model', verdict: 'unknown', note: 'Модель сама перепроверила решение. Это не независимая проверка.' };
      }
    }
    return { ...base, warnings: [...base.warnings, ...extra], provenance: { origin: 'ai', provider: provider.id, model, note: 'Решение составлено ИИ-моделью.' }, verification };
  }

  return {
    listProviders: () => deps.providers.map((p) => p.info()),
    defaultProviderId,
    getProvider: (id) => providers.get(id),
    prepare,
    solve: async (req, ctx) => prepare(req, ctx).run(),
  };
}

function slotTitle(category: TaskCategory, kind: RawVariant['kind']): string {
  return VARIANT_PLAN[category].find((s) => s.kind === kind)?.title ?? 'Вариант';
}
