/** The answer while it is being written, from the provider through the engine and the route to the app's client. No network. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEngine, SolveCancelled } from '../src/server/ai/engine.ts';
import type { LiveSink } from '../src/server/ai/engine.ts';
import { createCloudflareProvider } from '../src/server/ai/providers/cloudflare.ts';
import { createLocalProvider } from '../src/server/ai/providers/local.ts';
import { createOpenAiProvider } from '../src/server/ai/providers/openai.ts';
import { ProviderError } from '../src/server/ai/types.ts';
import type { AiProvider, RawSolution, SolveInput } from '../src/server/ai/types.ts';
import { loadConfig } from '../src/server/config.ts';
import { openDb } from '../src/server/db.ts';
import { createLogger } from '../src/server/logger.ts';
import { createMonitor } from '../src/server/monitor.ts';
import { createRepos } from '../src/server/repo.ts';
import { api, ApiFail } from '../src/web/lib/api.ts';
import { applyUpdate, emptyDraft } from '../src/shared/live.ts';
import type { LiveUpdate, SolveMeta } from '../src/shared/live.ts';
import { createSseParser } from '../src/shared/sse.ts';
import { VARIANT_PLAN } from '../src/shared/subjects.ts';
import type { AiPrefs, ProviderInfo, SolveRequest, SolveResponse } from '../src/shared/types.ts';
import { boot, Client, addUser } from './helpers.ts';

const PREFS: AiPrefs = {
  profile: 'school', detail: 3, length: 'medium', variants: 4, difficulty: 'auto', style: 'neutral', autoCheck: true, autoShort: true,
  showAlternatives: true, externalSearch: false, preferExact: false, userNote: '', provider: null, model: null, externalSources: [], searchEngine: 'yandex',
};
const ANSWER = JSON.stringify({ variants: [{ kind: 'detailed', title: 'Подробно', body: '**Решение:**\n$2x = 8$\n$x = 4$' }], answer: 'x = 4', self_check: { verdict: 'ok' }, warnings: [] });
const req = (over: Partial<SolveRequest> = {}): SolveRequest => ({
  text: 'Объясните, как решить 2x + 6 = 14', subject: 'algebra', grade: 7, textbookId: null, exerciseNumber: null, origin: 'manual', taskType: 'auto', contribute: false, prefs: PREFS, ...over,
});
const input = (): SolveInput => ({
  task: { text: '2x+6=14', subject: 'algebra', grade: 7, textbookId: null, exerciseNumber: null, origin: 'manual', category: 'computational' },
  textbook: null, plan: [...VARIANT_PLAN.computational].slice(0, 1), prefs: PREFS, model: null,
});
const pieces = (s: string, n = 7): string[] => Array.from({ length: Math.ceil(s.length / n) }, (_, i) => s.slice(i * n, (i + 1) * n));

// ─── the provider ───────────────────────────────────────────────────────────

const chunk = (content: string, finish: string | null = null): string => `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: finish }], model: 'm-stream' })}\n\n`;
/** an event stream that arrives in small network packets */
const sseResponse = (events: string[]): Response =>
  new Response(
    new ReadableStream({
      start(c) {
        for (const e of pieces(events.join(''), 11)) c.enqueue(new TextEncoder().encode(e));
        c.close();
      },
    }),
    { headers: { 'content-type': 'text/event-stream; charset=utf-8' } },
  );

function fakeFetch(answer: (body: any, n: number) => Response) {
  const seen: Array<{ url: string; headers: Record<string, string>; body: any }> = [];
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as unknown;
    seen.push({ url: String(url), headers: (init?.headers ?? {}) as Record<string, string>, body });
    return answer(body, seen.length);
  }) as typeof fetch;
  return { f, seen };
}
const OPENAI = { OPENAI_API_KEY: 'sk-oa-test-0123456789abcdef', OPENAI_BASE_URL: 'http://ai.test/v1', OPENAI_DEFAULT_MODEL: 'local-model' };

test('provider stream: the pieces arrive as they come, the request asks for a stream and not for JSON mode', async () => {
  const { f, seen } = fakeFetch(() => sseResponse([': ping\n\n', ...pieces(ANSWER).map((p) => chunk(p)), chunk('', 'stop'), 'data: [DONE]\n\n', 'data: {"ignored":true}\n\n']));
  const got: string[] = [];
  const raw = await createOpenAiProvider(loadConfig(OPENAI), f).solveStream!(input(), AbortSignal.timeout(5000), (d) => got.push(d));
  assert.equal(got.join(''), ANSWER);
  assert.ok(got.length > 5);
  assert.equal(raw.answer, 'x = 4');
  assert.equal(raw.model, 'm-stream');
  const s = seen[0]!;
  assert.equal(s.url, 'http://ai.test/v1/chat/completions');
  assert.equal(s.body.stream, true);
  assert.equal(s.body.response_format, undefined);
  assert.equal(s.body.max_tokens, 4000);
  assert.equal(s.headers.accept, 'text/event-stream');
});

test('provider stream: a cut answer, an error inside the stream, and a gateway that answers in one piece', async () => {
  const cut = fakeFetch(() => sseResponse([chunk(ANSWER.slice(0, 30)), chunk('', 'length')]));
  await assert.rejects(createOpenAiProvider(loadConfig(OPENAI), cut.f).solveStream!(input(), AbortSignal.timeout(5000), () => {}), (e: unknown) => e instanceof ProviderError && e.kind === 'bad_output' && /лимита длины/.test(e.message));

  const broken = fakeFetch(() => sseResponse([chunk('{"var'), 'data: {"error":{"message":"secret words of the provider"}}\n\n']));
  await assert.rejects(createOpenAiProvider(loadConfig(OPENAI), broken.f).solveStream!(input(), AbortSignal.timeout(5000), () => {}), (e: unknown) => e instanceof ProviderError && e.kind === 'upstream' && !/secret/.test(e.message));

  const whole = fakeFetch(() => Response.json({ choices: [{ message: { content: ANSWER }, finish_reason: 'stop' }] }));
  const got: string[] = [];
  const raw = await createOpenAiProvider(loadConfig(OPENAI), whole.f).solveStream!(input(), AbortSignal.timeout(5000), (d) => got.push(d));
  assert.deepEqual(got, [ANSWER]);
  assert.equal(raw.answer, 'x = 4');
});

test('provider stream: a model that refuses the extra fields is asked again plainly; Cloudflare streams through its account address', async () => {
  const picky = fakeFetch((_b, n) => (n === 1 ? new Response('{}', { status: 400 }) : sseResponse([chunk(ANSWER)])));
  await createOpenAiProvider(loadConfig(OPENAI), picky.f).solveStream!(input(), AbortSignal.timeout(5000), () => {});
  assert.equal(picky.seen.length, 2);
  assert.equal(picky.seen[1]!.body.max_tokens, undefined);
  assert.equal(picky.seen[1]!.body.stream, true);

  const cf = fakeFetch(() => sseResponse([chunk(ANSWER)]));
  const account = '0123456789abcdef0123456789abcdef';
  const p = createCloudflareProvider(loadConfig({ CLOUDFLARE_API_TOKEN: 'cfut_test_0123456789abcdefABCDEFghij', CLOUDFLARE_ACCOUNT_ID: account }), cf.f);
  const raw = await p.solveStream!(input(), AbortSignal.timeout(5000), () => {});
  assert.equal(raw.answer, 'x = 4');
  assert.equal(cf.seen[0]!.url, `https://api.cloudflare.com/client/v4/accounts/${account}/ai/v1/chat/completions`);
});

// ─── the engine ─────────────────────────────────────────────────────────────

type Script = (input: SolveInput, signal: AbortSignal, onText: ((d: string) => void) | null) => Promise<RawSolution>;
const solution = (over: Partial<RawSolution> = {}): RawSolution => ({ answer: 'x = 4', variants: [{ kind: 'detailed', title: 'Подробно', body: 'x = 4, потому что 2·4 + 6 = 14' }], selfCheck: null, warnings: [], model: null, ...over });
/** writes the whole answer in small pieces, then returns it */
const writes = (text = ANSWER): Script => async (_i, _s, onText) => {
  for (const p of pieces(text)) onText?.(p);
  return solution();
};

/** a provider that can stream: the next script is used for every call (the last one for all further calls) */
function scripted(id: string, scripts: Script[]): AiProvider & { calls: Array<{ model: string | null; streamed: boolean }> } {
  const calls: Array<{ model: string | null; streamed: boolean }> = [];
  const info: ProviderInfo = { id, name: `Stub ${id}`, available: true, reason: null, models: ['m'], defaultModel: 'm', capabilities: { vision: false, json: true, maxVariants: 4, offline: false, general: true } };
  const run = (input: SolveInput, signal: AbortSignal, onText: ((d: string) => void) | null) => {
    const script = scripts[Math.min(calls.length, scripts.length - 1)]!;
    calls.push({ model: input.model, streamed: onText !== null });
    return script(input, signal, onText);
  };
  return { id, name: info.name, calls, info: () => info, solve: (i, s) => run(i, s, null), solveStream: (i, s, t) => run(i, s, t) };
}

function engineWith(p: AiProvider, env: Record<string, string> = {}) {
  const repos = createRepos(openDb(':memory:'));
  const monitor = createMonitor();
  let clock = Date.now();
  const engine = createEngine({
    config: loadConfig({ AI_DEFAULT_PROVIDER: p.id, ...env }),
    repos, monitor, log: createLogger('silent'), providers: [createLocalProvider(), p], getTextbook: () => undefined, now: () => (clock += 10), sleep: async () => {},
  });
  return { engine, repos, monitor };
}

function sink(signal = new AbortController().signal) {
  const log: Array<string> = [];
  let draft = emptyDraft();
  const live: LiveSink = {
    signal,
    onRequest: () => log.push('request'),
    onToken: () => log.push('token'),
    onUpdate: (u: LiveUpdate) => (draft = applyUpdate(draft, u)),
    onReset: () => {
      log.push('reset');
      draft = emptyDraft();
    },
  };
  return { live, log, draft: () => draft };
}

test('engine stream: the words are passed on while they come, the time to the first one is measured', async () => {
  const p = scripted('stub', [writes()]);
  const { engine, monitor } = engineWith(p);
  const s = sink();
  const job = engine.prepare(req(), { owner: 'g:1' });
  assert.equal(job.meta.provider, 'stub');
  assert.equal(job.meta.model, 'm');
  assert.equal(job.meta.cached, false);
  assert.deepEqual(job.meta.plan.map((x) => x.kind).slice(0, 1), ['detailed']);
  const { result, billable } = await job.run(s.live);
  assert.equal(billable, true);
  assert.equal(result.answer, 'x = 4');
  assert.equal(s.draft().variants[0]?.body, '**Решение:**\n$2x = 8$\n$x = 4$');
  assert.equal(s.draft().answer, 'x = 4');
  assert.deepEqual(p.calls, [{ model: null, streamed: true }]);
  assert.equal(s.log[0], 'request');
  assert.ok(s.log.includes('token'));
  const stat = monitor.aiStats().stub!;
  assert.equal(stat.ok, 1);
  assert.ok(stat.avgTtftMs !== null && stat.avgTtftMs >= 0);

  // the same task again: from memory, at once, nothing asked
  const again = engine.prepare(req(), { owner: 'g:1' });
  assert.equal(again.meta.cached, true);
  await again.run(sink().live);
  assert.equal(p.calls.length, 1);
});

test('engine stream: an unreadable answer is taken back and asked for again in one piece', async () => {
  const p = scripted('stub', [
    async (_i, _s, onText) => {
      onText?.('{"variants":[{"kind":"detailed","body":"пол');
      throw new ProviderError('bad_output', 'сломано');
    },
    async () => solution(),
  ]);
  const { engine } = engineWith(p);
  const s = sink();
  const { result } = await engine.prepare(req(), { owner: 'g:1' }).run(s.live);
  assert.equal(result.answer, 'x = 4');
  assert.ok(s.log.includes('reset'));
  assert.equal(s.draft().variants.length, 0, 'what was shown of the broken answer is gone');
  assert.deepEqual(p.calls.map((c) => c.streamed), [true, false]);
});

test('engine stream: stop ends the call, nothing is counted as a failure of the provider', async () => {
  const leave = new AbortController();
  let providerSaw: AbortSignal | null = null;
  const p = scripted('stub', [
    async (_i, signal, onText) => {
      providerSaw = signal;
      onText?.('{"answer":"x');
      leave.abort();
      await new Promise((_, reject) => (signal.aborted ? reject(new ProviderError('timeout', 't')) : signal.addEventListener('abort', () => reject(new ProviderError('timeout', 't')))));
      return solution();
    },
  ]);
  const { engine, monitor, repos } = engineWith(p);
  await assert.rejects(engine.prepare(req(), { owner: 'g:1' }).run(sink(leave.signal).live), SolveCancelled);
  assert.equal(providerSaw!.aborted, true);
  assert.equal(p.calls.length, 1);
  assert.equal(monitor.aiStats().stub, undefined);
  assert.equal(repos.errors.recent(10).length, 0);
});

test('engine: a stronger model for a proof; when it cannot be used, the ordinary one answers and it is left alone for a while', async () => {
  const p = scripted('groq', [
    async () => {
      throw new ProviderError('upstream', 'нет такой модели', 404);
    },
    writes(),
  ]);
  const { engine } = engineWith(p, { GROQ_STRONG_MODEL: 'big-model' });
  const proof = req({ text: 'Докажите, что сумма двух чётных чисел чётна' });
  const job = engine.prepare(proof, { owner: 'g:1' });
  assert.equal(job.meta.model, 'big-model');
  assert.equal(job.meta.strong, true);
  const { result } = await job.run(sink().live);
  assert.equal(result.answer, 'x = 4');
  assert.deepEqual(p.calls.map((c) => c.model), ['big-model', null]);

  const next = engine.prepare(req({ text: 'Докажите, что произведение двух нечётных чисел нечётно' }), { owner: 'g:1' });
  assert.equal(next.meta.strong, false, 'the refused model is not tried again for a while');
  await next.run(sink().live);
  assert.equal(p.calls.at(-1)!.model, null);
});

// ─── the route ──────────────────────────────────────────────────────────────

interface Event { event: string; data: any }
function events(text: string): Event[] {
  const out: Event[] = [];
  const p = createSseParser((m) => out.push({ event: m.event, data: JSON.parse(m.data) }));
  p.push(text);
  p.end();
  return out;
}
const env = { AI_DEFAULT_PROVIDER: 'stub' };
const used = async (c: Client): Promise<number> => (await c.get('/api/usage')).json.used as number;

test('route: meta, the pieces, then the finished result; counted once and written to the history of the account', async () => {
  const h = await boot({ env, providers: [createLocalProvider(), scripted('stub', [writes()])] });
  const user = addUser(h, 'streamer');
  const c = new Client(h.base);
  assert.equal((await c.post('/api/auth/login', { login: user.login, password: user.password })).status, 200);
  const r = await c.post('/api/solve/stream', { ...req(), save: true });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type') ?? '', /text\/event-stream/);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  const got = events(r.json as string);
  assert.equal(got[0]!.event, 'meta');
  assert.equal(got.at(-1)!.event, 'result');
  assert.ok(got.slice(1, -1).every((e) => e.event === 'delta'));
  let draft = emptyDraft();
  for (const e of got.slice(1, -1)) draft = applyUpdate(draft, e.data as LiveUpdate);
  const done = got.at(-1)!.data as SolveResponse;
  assert.equal(draft.answer, done.result.answer);
  assert.equal(done.saved, true);
  assert.equal(done.usage.used, 1);
  assert.equal(await used(c), 1);
  assert.equal((await c.get('/api/history')).json.items[0].id, done.result.id);
});

test('route: a request that cannot be taken is refused as usual, a failure of the model is an event and costs nothing', async () => {
  const p = scripted('stub', [
    async () => {
      throw new ProviderError('auth', 'bad key', 401);
    },
  ]);
  const h = await boot({ env, providers: [createLocalProvider(), p] });
  const c = new Client(h.base);
  const empty = await c.post('/api/solve/stream', { ...req(), text: '' });
  assert.equal(empty.status, 400);
  assert.equal(empty.json.error.code, 'bad_request');

  const r = await c.post('/api/solve/stream', req({ text: 'Расскажите о причинах Смуты', subject: 'history' }));
  const got = events(r.json as string);
  assert.deepEqual(got.map((e) => e.event), ['meta', 'error']);
  assert.equal(got[1]!.data.code, 'ai_unavailable');
  assert.equal(got[1]!.data.status, 502);
  assert.equal(await used(c), 0);
});

test('route: stop — the provider is told, the question counts once, nothing is saved', async () => {
  let aborted = false;
  const p = scripted('stub', [
    async (_i, signal, onText) => {
      onText?.('{"variants":[{"kind":"detailed","body":"начало');
      await new Promise((_, reject) =>
        signal.addEventListener('abort', () => {
          aborted = true;
          reject(new ProviderError('timeout', 't'));
        }),
      );
      return solution();
    },
  ]);
  const h = await boot({ env, providers: [createLocalProvider(), p] });
  const user = addUser(h, 'stopper');
  const c = new Client(h.base);
  await c.post('/api/auth/login', { login: user.login, password: user.password });
  const leave = new AbortController();
  const res = await fetch(`${h.base}/api/solve/stream`, {
    method: 'POST', signal: leave.signal,
    headers: { 'content-type': 'application/json', 'x-requested-with': 'solvex', cookie: c.cookieFor('/api/solve/stream') },
    body: JSON.stringify({ ...req(), save: true }),
  });
  const reader = res.body!.getReader();
  let text = '';
  while (!text.includes('начало')) text += new TextDecoder().decode((await reader.read()).value);
  leave.abort();
  for (let i = 0; i < 100 && (!aborted || (await used(c)) === 0); i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(aborted, true);
  assert.equal(await used(c), 1);
  assert.equal((await c.get('/api/history')).json.total, 0);
});

test('route: a restart closes the open streams with a word about it', async () => {
  const p = scripted('stub', [
    async (_i, signal, onText) => {
      onText?.('{"answer":"1');
      await new Promise((_, reject) => signal.addEventListener('abort', () => reject(new ProviderError('timeout', 't'))));
      return solution();
    },
  ]);
  const h = await boot({ env, providers: [createLocalProvider(), p] });
  const c = new Client(h.base);
  const reply = c.post('/api/solve/stream', req());
  for (let i = 0; i < 100 && p.calls.length === 0; i++) await new Promise((r) => setTimeout(r, 10));
  h.ctx.app.stopStreams();
  const got = events((await reply).json as string);
  assert.equal(got.at(-1)!.event, 'error');
  assert.equal(got.at(-1)!.data.code, 'starting');
});

// ─── the app's side of it ───────────────────────────────────────────────────

async function withFetch<T>(answer: (url: string) => Response, run: () => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request) => answer(String(url))) as typeof fetch;
  try {
    return await run();
  } finally {
    globalThis.fetch = real;
  }
}
const ev = (event: string, data: unknown): string => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
const RESPONSE = { result: { id: 'r1' }, saved: false, usage: { day: '2026-12-24', used: 1, limit: 30 } };
const META = { provider: 'stub' } as SolveMeta;

test('client: handlers are called in order and the result is the answer of the call', async () => {
  const seen: string[] = [];
  const res = await withFetch(
    () => sseResponse([ev('meta', META), ': wait\n\n', ev('delta', { f: 'answer', a: '1' }), ev('reset', {}), ev('delta', { f: 'answer', a: '2' }), ev('result', RESPONSE)]),
    () => api.solveStream(req(), { onMeta: (m) => seen.push(`meta ${m.provider}`), onDelta: (u) => seen.push(`delta ${u.a}`), onReset: () => seen.push('reset') }),
  );
  assert.deepEqual(res, RESPONSE);
  assert.deepEqual(seen, ['meta stub', 'delta 1', 'reset', 'delta 2']);
});

test('client: an error event, a stream that breaks off, a refusal and an older server', async () => {
  const fail = (run: () => Response) => withFetch(run, () => api.solveStream(req(), {}));
  await assert.rejects(fail(() => sseResponse([ev('error', { status: 429, code: 'quota_exceeded', message: 'лимит', retryAfterSec: 60 })])), (e: unknown) => e instanceof ApiFail && e.code === 'quota_exceeded' && e.retryAfterSec === 60);
  await assert.rejects(fail(() => sseResponse([ev('delta', { f: 'answer', a: '1' })])), (e: unknown) => e instanceof ApiFail && /прервалась/.test(e.message));
  await assert.rejects(fail(() => Response.json({ error: { code: 'rate_limited', message: 'часто' } }, { status: 429 })), (e: unknown) => e instanceof ApiFail && e.status === 429 && e.message === 'часто');
  const old = await withFetch((url) => (url.endsWith('/stream') ? new Response('', { status: 404 }) : Response.json(RESPONSE)), () => api.solveStream(req(), {}));
  assert.deepEqual(old, RESPONSE);
});
