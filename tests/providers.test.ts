import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/server/db.ts';
import { createRepos } from '../src/server/repo.ts';
import { loadConfig } from '../src/server/config.ts';
import { createLogger } from '../src/server/logger.ts';
import { createEngine } from '../src/server/ai/engine.ts';
import type { Engine } from '../src/server/ai/engine.ts';
import { stripReasoning } from '../src/server/ai/parse.ts';
import { createCloudflareProvider } from '../src/server/ai/providers/cloudflare.ts';
import { createGeminiProvider } from '../src/server/ai/providers/gemini.ts';
import { createGroqProvider } from '../src/server/ai/providers/groq.ts';
import { createLocalProvider } from '../src/server/ai/providers/local.ts';
import { ProviderError } from '../src/server/ai/types.ts';
import type { AiProvider, RawSolution, SolveInput } from '../src/server/ai/types.ts';
import { ApiError } from '../src/server/http.ts';
import { VARIANT_PLAN } from '../src/shared/subjects.ts';
import type { AiPrefs, ProviderInfo, SolveRequest } from '../src/shared/types.ts';

const KEY = 'gsk_test_0123456789abcdef';
const CF_KEY = 'cfut_test_0123456789abcdefABCDEFghij';
const ACCOUNT = '0123456789abcdef0123456789abcdef';

const PREFS: AiPrefs = {
  profile: 'school', detail: 3, length: 'medium', variants: 4, difficulty: 'auto', style: 'neutral', autoCheck: true, autoShort: true,
  showAlternatives: true, externalSearch: false, preferExact: false, userNote: '', provider: null, model: null, externalSources: [], searchEngine: 'yandex',
};
const SOLUTION = JSON.stringify({ answer: 'x = 4', variants: [{ kind: 'detailed', title: 'Подробно', body: '1. 2x = 8\n2. x = 4' }, { kind: 'short', title: 'Кратко', body: '$x=4$' }], self_check: { verdict: 'ok' }, warnings: [] });
const chat = (content: string, finish = 'stop') => ({ choices: [{ message: { content }, finish_reason: finish }], model: 'qwen/qwen3.8-27b' });
const input = (): SolveInput => ({
  task: { text: '2x+6=14', subject: 'algebra', grade: 7, textbookId: null, exerciseNumber: null, origin: 'manual', category: 'computational' },
  textbook: null, plan: [...VARIANT_PLAN.computational].slice(0, 2), prefs: PREFS, model: null,
});

interface Seen { url: string; headers: Record<string, string>; body: any }
/** A fetch that records what was sent and answers from the handler: the providers need no network in tests. */
function fakeFetch(handler: (s: Seen) => { status?: number; json?: unknown; headers?: Record<string, string> }) {
  const seen: Seen[] = [];
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries((init?.headers ?? {}) as Record<string, string>)) headers[k.toLowerCase()] = v;
    const s: Seen = { url: String(url), headers, body: JSON.parse(String(init?.body ?? '{}')) };
    seen.push(s);
    const r = handler(s);
    return new Response(JSON.stringify(r.json ?? {}), { status: r.status ?? 200, headers: { 'content-type': 'application/json', ...(r.headers ?? {}) } });
  }) as typeof fetch;
  return { f, seen };
}

// ─── reasoning text ─────────────────────────────────────────────────────────

test('stripReasoning: paired tags, a lone closing tag, an unfinished block, plain text', () => {
  assert.equal(stripReasoning('<think>step {1} then {2}</think>\n{"a":1}'), '{"a":1}');
  assert.equal(stripReasoning('reasoning with {braces} but no opening tag</think>\n\n{"a":1}'), '{"a":1}');
  assert.equal(stripReasoning('<THINK>x</THINK>ok'), 'ok');
  assert.equal(stripReasoning('<think>one</think><think>two</think>{"a":1}'), '{"a":1}');
  assert.equal(stripReasoning('<think>never finished {"a":1}'), '');
  assert.equal(stripReasoning('{"a":1}'), '{"a":1}');
  assert.equal(stripReasoning('  plain  '), 'plain');
});

// ─── config ─────────────────────────────────────────────────────────────────

test('config: Groq is the default provider, Qwen and Gemini defaults, reasoning fields are validated', () => {
  const c = loadConfig({});
  assert.equal(c.ai.defaultProvider, 'groq');
  assert.equal(c.ai.groq.baseUrl, 'https://api.groq.com/openai/v1');
  assert.equal(c.ai.groq.defaultModel, 'qwen/qwen3.8-27b');
  assert.equal(c.ai.groq.vision, true);
  assert.deepEqual(c.ai.groq.extraBody, { reasoning_format: 'hidden', reasoning_effort: 'none' });
  assert.equal(c.ai.groq.maxOutputTokens, null);
  assert.equal(c.ai.gemini.baseUrl, 'https://generativelanguage.googleapis.com/v1beta/openai');
  assert.equal(c.ai.gemini.defaultModel, 'gemini-3.8-flash');
  assert.equal(c.ai.gemini.maxOutputTokens, 8000);
  // an empty value switches the field off, a known word is kept, an unknown word is never sent
  assert.deepEqual(loadConfig({ GROQ_REASONING_FORMAT: '', GROQ_REASONING_EFFORT: 'high' }).ai.groq.extraBody, { reasoning_effort: 'high' });
  assert.deepEqual(loadConfig({ GROQ_REASONING_FORMAT: 'whatever', GROQ_REASONING_EFFORT: 'turbo' }).ai.groq.extraBody, {});
  assert.equal(loadConfig({ GROQ_MAX_OUTPUT_TOKENS: '9000' }).ai.groq.maxOutputTokens, 9000);
  assert.equal(loadConfig({ GROQ_BASE_URL: 'https://proxy.example/openai/v1///' }).ai.groq.baseUrl, 'https://proxy.example/openai/v1');
});

// ─── Groq ───────────────────────────────────────────────────────────────────

test('groq: request shape, key only in the header, reasoning text removed from the answer', async () => {
  const { f, seen } = fakeFetch(() => ({ json: chat(`<think>Нужно решить 2x = 8 {не json}</think>\n${SOLUTION}`) }));
  const p = createGroqProvider(loadConfig({ GROQ_API_KEY: KEY }), f);
  const info = p.info();
  assert.equal(info.id, 'groq');
  assert.equal(info.available, true);
  assert.equal(info.defaultModel, 'qwen/qwen3.8-27b');
  assert.equal(info.capabilities.vision, true);
  const out = await p.solve(input(), AbortSignal.timeout(5000));
  assert.equal(out.answer, 'x = 4');
  assert.deepEqual(out.variants.map((v) => v.kind), ['detailed', 'short']);
  const s = seen[0] as Seen;
  assert.equal(s.url, 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(s.headers.authorization, `Bearer ${KEY}`);
  assert.equal(s.body.model, 'qwen/qwen3.8-27b');
  assert.equal(s.body.max_completion_tokens, 4000);
  assert.equal(s.body.max_tokens, undefined);
  assert.equal(s.body.reasoning_format, 'hidden');
  assert.equal(s.body.reasoning_effort, 'none');
  assert.deepEqual(s.body.response_format, { type: 'json_object' });
  assert.equal(s.body.messages[0].role, 'system');
  assert.ok(!JSON.stringify(s.body).includes(KEY), 'the key is not part of the request body');
});

test('groq: Qwen fields are sent only for qwen models', async () => {
  const { f, seen } = fakeFetch(() => ({ json: chat(SOLUTION) }));
  const p = createGroqProvider(loadConfig({ GROQ_API_KEY: KEY, GROQ_MODELS: 'llama-3.3-70b-versatile', GROQ_DEFAULT_MODEL: 'llama-3.3-70b-versatile' }), f);
  await p.solve(input(), AbortSignal.timeout(5000));
  const body = (seen[0] as Seen).body;
  assert.equal(body.model, 'llama-3.3-70b-versatile');
  assert.equal(body.reasoning_format, undefined);
  assert.equal(body.reasoning_effort, undefined);
  assert.equal(body.max_completion_tokens, 4000);
});

test('groq: a model that refuses the optional fields is asked again with the plain request', async () => {
  const { f, seen } = fakeFetch((s) => (s.body.reasoning_format !== undefined || s.body.response_format !== undefined ? { status: 400, json: { error: { message: 'unsupported field' } } } : { json: chat(SOLUTION) }));
  const p = createGroqProvider(loadConfig({ GROQ_API_KEY: KEY }), f);
  const out = await p.solve(input(), AbortSignal.timeout(5000));
  assert.equal(out.answer, 'x = 4');
  assert.equal(seen.length, 2);
  const retry = (seen[1] as Seen).body;
  assert.equal(retry.model, 'qwen/qwen3.8-27b');
  assert.equal(retry.response_format, undefined);
  assert.equal(retry.reasoning_format, undefined);
  assert.equal(retry.max_completion_tokens, undefined);
});

test('groq: errors are mapped, a wrong key is not asked twice, nothing leaks the key', async () => {
  let mode: 'auth' | 'rate' | 'big' | 'model' | 'cut' = 'auth';
  const { f, seen } = fakeFetch(() => {
    if (mode === 'auth') return { status: 401, json: { error: { message: `Invalid API Key ${KEY}` } } };
    if (mode === 'rate') return { status: 429, json: {}, headers: { 'retry-after': '3' } };
    if (mode === 'big') return { status: 413, json: {} };
    if (mode === 'model') return { status: 404, json: {} };
    return { json: chat('{"answer":"1","variants":[{"kind":"detailed"', 'length') };
  });
  const p = createGroqProvider(loadConfig({ GROQ_API_KEY: KEY }), f);
  await assert.rejects(p.solve(input(), AbortSignal.timeout(5000)), (e: unknown) => e instanceof ProviderError && e.kind === 'auth' && !e.message.includes('gsk_'));
  assert.equal(seen.length, 1, 'a wrong key is not retried');
  mode = 'rate';
  await assert.rejects(p.solve(input(), AbortSignal.timeout(5000)), (e: unknown) => e instanceof ProviderError && e.kind === 'rate' && e.retryAfterMs === 3000);
  mode = 'big';
  await assert.rejects(p.solve(input(), AbortSignal.timeout(5000)), (e: unknown) => e instanceof ProviderError && e.status === 413 && /слишком велик/.test(e.message));
  mode = 'model';
  await assert.rejects(p.solve(input(), AbortSignal.timeout(5000)), (e: unknown) => e instanceof ProviderError && e.kind === 'upstream' && /название модели/.test(e.message));
  mode = 'cut';
  await assert.rejects(p.solve(input(), AbortSignal.timeout(5000)), (e: unknown) => e instanceof ProviderError && e.kind === 'bad_output' && /лимита длины/.test(e.message));
});

test('groq: photo recognition sends the image as a data URL; the switch can turn it off', async () => {
  const { f, seen } = fakeFetch(() => ({ json: chat('{"text":"Решите 2x=8","exercise_number":"5","subject":"algebra","grade":7,"confidence":"high"}') }));
  const p = createGroqProvider(loadConfig({ GROQ_API_KEY: KEY }), f);
  const ocr = await p.ocr?.({ image: Buffer.from('FAKEIMAGE'), mime: 'image/jpeg', model: null, subjectHint: null }, AbortSignal.timeout(5000));
  assert.equal(ocr?.text, 'Решите 2x=8');
  assert.equal(ocr?.exerciseNumber, '5');
  const part = (seen[0] as Seen).body.messages[1].content[1];
  assert.equal(part.type, 'image_url');
  assert.equal(part.image_url.url, `data:image/jpeg;base64,${Buffer.from('FAKEIMAGE').toString('base64')}`);
  const off = createGroqProvider(loadConfig({ GROQ_API_KEY: KEY, GROQ_VISION: 'false' }), f);
  assert.equal(off.info().capabilities.vision, false);
  await assert.rejects(off.ocr?.({ image: Buffer.from('x'), mime: 'image/png', model: null, subjectHint: null }, AbortSignal.timeout(5000)) as Promise<unknown>, (e: unknown) => e instanceof ProviderError && e.kind === 'unsupported' && /GROQ_VISION/.test(e.message));
});

test('groq and gemini: without a key they say which variable is missing', () => {
  const cfg = loadConfig({});
  assert.equal(createGroqProvider(cfg).info().available, false);
  assert.match(createGroqProvider(cfg).info().reason ?? '', /GROQ_API_KEY/);
  assert.equal(createGeminiProvider(cfg).info().available, false);
  assert.match(createGeminiProvider(cfg).info().reason ?? '', /GEMINI_API_KEY/);
});

// ─── Gemini ─────────────────────────────────────────────────────────────────

test('gemini: OpenAI-compatible endpoint of the Gemini API, bearer key, no Qwen fields', async () => {
  const { f, seen } = fakeFetch(() => ({ json: { ...chat(SOLUTION), model: 'gemini-3.8-flash' } }));
  const p = createGeminiProvider(loadConfig({ GEMINI_API_KEY: KEY }), f);
  const info = p.info();
  assert.equal(info.id, 'gemini');
  assert.equal(info.available, true);
  assert.deepEqual(info.models, ['gemini-3.8-flash']);
  assert.equal(info.capabilities.vision, true);
  const out = await p.solve(input(), AbortSignal.timeout(5000));
  assert.equal(out.model, 'gemini-3.8-flash');
  const s = seen[0] as Seen;
  assert.equal(s.url, 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
  assert.equal(s.headers.authorization, `Bearer ${KEY}`);
  assert.equal(s.body.model, 'gemini-3.8-flash');
  assert.equal(s.body.max_tokens, 8000);
  assert.equal(s.body.reasoning_format, undefined);
  assert.equal(s.body.reasoning_effort, undefined);
});

// ─── Cloudflare Workers AI ──────────────────────────────────────────────────

const CF_BASE = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/ai/v1`;
const CF_MODEL = '@cf/google/gemma-4-26b-a4b-it';

test('config: Cloudflare token is trimmed, the default model is one that the Free plan offers, thinking is off for Qwen', () => {
  const c = loadConfig({});
  assert.equal(c.ai.cloudflare.apiKey, '');
  assert.equal(c.ai.cloudflare.accountId, '');
  assert.equal(c.ai.cloudflare.defaultModel, CF_MODEL);
  assert.deepEqual(c.ai.cloudflare.models, [CF_MODEL, '@cf/qwen/qwen3.8-27b', '@cf/openai/gpt-oss-120b', '@cf/zai-org/glm-4.7-flash']);
  assert.equal(c.ai.cloudflare.vision, true);
  assert.equal(c.ai.cloudflare.maxOutputTokens, 6000);
  assert.deepEqual(c.ai.cloudflare.extraBody, { chat_template_kwargs: { enable_thinking: false } });
  assert.deepEqual(loadConfig({ CLOUDFLARE_THINKING: 'true' }).ai.cloudflare.extraBody, {});
  const t = loadConfig({ CLOUDFLARE_API_TOKEN: `  ${CF_KEY}\n`, CLOUDFLARE_ACCOUNT_ID: ` ${ACCOUNT} `, CLOUDFLARE_MODELS: '@cf/a/x, @cf/b/y' });
  assert.equal(t.ai.cloudflare.apiKey, CF_KEY);
  assert.equal(t.ai.cloudflare.accountId, ACCOUNT);
  assert.deepEqual(t.ai.cloudflare.models, ['@cf/a/x', '@cf/b/y']);
  assert.equal(t.ai.cloudflare.defaultModel, '@cf/a/x');
});

test('cloudflare: request shape with a given account - the account is in the address, the token only in the header, no extra calls', async () => {
  const { f, seen } = fakeFetch(() => ({ json: { ...chat(SOLUTION), model: CF_MODEL } }));
  const p = createCloudflareProvider(loadConfig({ CLOUDFLARE_API_TOKEN: CF_KEY, CLOUDFLARE_ACCOUNT_ID: ACCOUNT }), f);
  const info = p.info();
  assert.equal(info.id, 'cloudflare');
  assert.equal(info.name, 'Cloudflare Workers AI');
  assert.equal(info.available, true);
  assert.equal(info.defaultModel, CF_MODEL);
  assert.equal(info.capabilities.vision, true);
  const out = await p.solve(input(), AbortSignal.timeout(5000));
  assert.equal(out.answer, 'x = 4');
  assert.equal(out.model, CF_MODEL);
  assert.equal(seen.length, 1, 'with an account id nothing is asked from Cloudflare first');
  const s = seen[0] as Seen;
  assert.equal(s.url, `${CF_BASE}/chat/completions`);
  assert.equal(s.headers.authorization, `Bearer ${CF_KEY}`);
  assert.equal(s.body.model, CF_MODEL);
  assert.equal(s.body.max_tokens, 6000);
  assert.equal(s.body.max_completion_tokens, undefined);
  assert.deepEqual(s.body.response_format, { type: 'json_object' });
  assert.equal(s.body.chat_template_kwargs, undefined, 'the Qwen switch is not sent to other models');
  assert.ok(!JSON.stringify(s.body).includes(CF_KEY) && !s.url.includes(CF_KEY), 'the token is in neither the body nor the address');
});

test('cloudflare: Qwen models get the "answer at once" switch, a model that refuses the extras is asked again plainly', async () => {
  const { f, seen } = fakeFetch((s) => (s.body.chat_template_kwargs !== undefined ? { status: 400, json: { success: false, errors: [{ code: 5007, message: 'No such model' }] } } : { json: chat(SOLUTION) }));
  const p = createCloudflareProvider(loadConfig({ CLOUDFLARE_API_TOKEN: CF_KEY, CLOUDFLARE_ACCOUNT_ID: ACCOUNT, CLOUDFLARE_DEFAULT_MODEL: '@cf/qwen/qwen3.8-27b' }), f);
  const out = await p.solve(input(), AbortSignal.timeout(5000));
  assert.equal(out.answer, 'x = 4');
  assert.equal(seen.length, 2);
  assert.deepEqual((seen[0] as Seen).body.chat_template_kwargs, { enable_thinking: false });
  assert.equal((seen[1] as Seen).body.chat_template_kwargs, undefined);
  assert.equal((seen[1] as Seen).body.model, '@cf/qwen/qwen3.8-27b');
});

test('cloudflare: without an account id it is found from the token once, then remembered', async () => {
  const { f, seen } = fakeFetch((s) => (s.url.includes('/accounts?') ? { json: { success: true, result: [{ id: ACCOUNT, name: 'Mine' }] } } : { json: chat(SOLUTION) }));
  const p = createCloudflareProvider(loadConfig({ CLOUDFLARE_API_TOKEN: CF_KEY }), f);
  assert.equal(p.info().available, true, 'the account is not needed to say that the provider is configured');
  await p.solve(input(), AbortSignal.timeout(5000));
  await p.solve(input(), AbortSignal.timeout(5000));
  assert.deepEqual(seen.map((s) => s.url), ['https://api.cloudflare.com/client/v4/accounts?per_page=10', `${CF_BASE}/chat/completions`, `${CF_BASE}/chat/completions`]);
  assert.equal((seen[0] as Seen).headers.authorization, `Bearer ${CF_KEY}`);
});

test('cloudflare: when the account cannot be found the message says which variable to set and never shows the token', async () => {
  const k = CF_KEY;
  const cases: Array<[string, (s: Seen) => { status?: number; json?: unknown }]> = [
    ['forbidden', () => ({ status: 403, json: { success: false, errors: [{ code: 9109, message: `no access ${k}` }] } })],
    ['empty list', () => ({ json: { success: true, result: [] } })],
    ['garbage', () => ({ json: { success: true, result: [{ id: '../../evil' }] } })],
  ];
  for (const [name, handler] of cases) {
    const { f, seen } = fakeFetch(handler);
    const p = createCloudflareProvider(loadConfig({ CLOUDFLARE_API_TOKEN: k }), f);
    await assert.rejects(p.solve(input(), AbortSignal.timeout(5000)), (e: unknown) => e instanceof ProviderError && e.kind === 'unavailable' && /CLOUDFLARE_ACCOUNT_ID/.test(e.message) && !e.message.includes('cfut_'), name);
    assert.equal(seen.length, 1, `${name}: the chat is not called without an account`);
  }
  const two = fakeFetch(() => ({ json: { success: true, result: [{ id: ACCOUNT }, { id: 'f'.repeat(32) }] } }));
  await assert.rejects(createCloudflareProvider(loadConfig({ CLOUDFLARE_API_TOKEN: k }), two.f).solve(input(), AbortSignal.timeout(5000)), (e: unknown) => e instanceof ProviderError && /несколько аккаунтов/.test(e.message));
  const bad = fakeFetch(() => ({ json: {} }));
  await assert.rejects(createCloudflareProvider(loadConfig({ CLOUDFLARE_API_TOKEN: k, CLOUDFLARE_ACCOUNT_ID: '../x?y=1' }), bad.f).solve(input(), AbortSignal.timeout(5000)), (e: unknown) => e instanceof ProviderError && /задан неверно/.test(e.message));
  assert.equal(bad.seen.length, 0, 'a malformed account id never reaches a URL');
  const unauth = fakeFetch(() => ({ status: 401, json: {} }));
  await assert.rejects(createCloudflareProvider(loadConfig({ CLOUDFLARE_API_TOKEN: k }), unauth.f).solve(input(), AbortSignal.timeout(5000)), (e: unknown) => e instanceof ProviderError && e.kind === 'auth');
});

test('cloudflare: the daily free allowance is a "quota" error, a busy moment is a "rate" error, a model of the paid plan is an access error', async () => {
  let mode: 'daily' | 'busy' | 'plain' | 'paid' | 'nomodel' = 'daily';
  const { f, seen } = fakeFetch(() => {
    if (mode === 'daily') return { status: 429, json: { result: null, success: false, errors: [{ code: 3036, message: 'You have used up your daily free allocation of 10,000 neurons. Please upgrade to Cloudflare\'s Workers Paid plan.' }] } };
    if (mode === 'busy') return { status: 429, json: { success: false, errors: [{ code: 3040, message: 'Capacity temporarily exceeded, please try again.' }] }, headers: { 'retry-after': '2' } };
    if (mode === 'plain') return { status: 429, json: {} };
    if (mode === 'paid') return { status: 403, json: { success: false, errors: [{ code: 5035, message: 'This model requires the Workers Paid plan' }] } };
    return { status: 400, json: { success: false, errors: [{ code: 5007, message: 'No such model' }] } };
  });
  const p = createCloudflareProvider(loadConfig({ CLOUDFLARE_API_TOKEN: CF_KEY, CLOUDFLARE_ACCOUNT_ID: ACCOUNT }), f);
  const fails = (check: (e: ProviderError) => boolean) => assert.rejects(p.solve(input(), AbortSignal.timeout(5000)), (e: unknown) => e instanceof ProviderError && check(e) && !e.message.includes('cfut_') && !/neurons|Workers Paid/.test(e.message));
  await fails((e) => e.kind === 'quota' && e.status === 429 && e.retryAfterMs === undefined);
  assert.equal(seen.length, 1, 'a spent allowance is not asked again');
  mode = 'busy';
  await fails((e) => e.kind === 'rate' && e.retryAfterMs === 2000);
  mode = 'plain';
  await fails((e) => e.kind === 'rate');
  mode = 'paid';
  await fails((e) => e.kind === 'auth' && e.status === 403);
  mode = 'nomodel';
  await fails((e) => e.kind === 'upstream' && /название модели/.test(e.message));
});

test('cloudflare: without a token it says which variable is missing; photos are read as data URLs and the switch turns that off', async () => {
  assert.equal(createCloudflareProvider(loadConfig({})).info().available, false);
  assert.match(createCloudflareProvider(loadConfig({})).info().reason ?? '', /CLOUDFLARE_API_TOKEN/);
  const { f, seen } = fakeFetch(() => ({ json: chat('{"text":"Решите 2x=8","exercise_number":"5","subject":"algebra","grade":7,"confidence":"high"}') }));
  const p = createCloudflareProvider(loadConfig({ CLOUDFLARE_API_TOKEN: CF_KEY, CLOUDFLARE_ACCOUNT_ID: ACCOUNT }), f);
  const ocr = await p.ocr?.({ image: Buffer.from('FAKEIMAGE'), mime: 'image/png', model: null, subjectHint: null }, AbortSignal.timeout(5000));
  assert.equal(ocr?.text, 'Решите 2x=8');
  const part = (seen[0] as Seen).body.messages[1].content[1];
  assert.equal(part.image_url.url, `data:image/png;base64,${Buffer.from('FAKEIMAGE').toString('base64')}`);
  const off = fakeFetch(() => ({ json: {} }));
  const q = createCloudflareProvider(loadConfig({ CLOUDFLARE_API_TOKEN: CF_KEY, CLOUDFLARE_VISION: 'false' }), off.f);
  assert.equal(q.info().capabilities.vision, false);
  await assert.rejects(q.ocr?.({ image: Buffer.from('x'), mime: 'image/png', model: null, subjectHint: null }, AbortSignal.timeout(5000)) as Promise<unknown>, (e: unknown) => e instanceof ProviderError && e.kind === 'unsupported' && /CLOUDFLARE_VISION/.test(e.message));
  assert.equal(off.seen.length, 0, 'no request when photos are switched off');
});

test('logger: a Cloudflare token is masked even when it was never registered', async () => {
  const { redact } = await import('../src/server/logger.ts');
  assert.equal(redact(`failed with ${CF_KEY} in the text`).includes('cfut_'), false);
  assert.equal(redact('Authorization: Bearer cfat_abcdefghijklmnopqrstuvwxyz0123456789').includes('abcdefghijkl'), false);
});

// ─── which provider answers ─────────────────────────────────────────────────

function engineOf(env: Record<string, string>): Engine {
  const config = loadConfig(env);
  return createEngine({ config, repos: createRepos(openDb(':memory:')), log: createLogger('silent'), providers: [createLocalProvider(), createGroqProvider(config), createGeminiProvider(config), createCloudflareProvider(config)], getTextbook: () => undefined });
}

test('engine: Groq answers by default; with no Groq key the first provider that has a key; with none, the built-in solver', () => {
  const k = 'k'.repeat(24);
  assert.equal(engineOf({ GROQ_API_KEY: k, GEMINI_API_KEY: k }).defaultProviderId(), 'groq');
  assert.equal(engineOf({ GEMINI_API_KEY: k }).defaultProviderId(), 'gemini');
  assert.equal(engineOf({ GROQ_API_KEY: k, GEMINI_API_KEY: k, AI_DEFAULT_PROVIDER: 'gemini' }).defaultProviderId(), 'gemini');
  assert.equal(engineOf({}).defaultProviderId(), 'local');
  assert.deepEqual(engineOf({}).listProviders().map((p) => p.id), ['local', 'groq', 'gemini', 'cloudflare']);
  assert.equal(engineOf({ CLOUDFLARE_API_TOKEN: k }).defaultProviderId(), 'cloudflare', 'with only a Cloudflare token, Cloudflare answers');
  assert.equal(engineOf({ CLOUDFLARE_API_TOKEN: k, GEMINI_API_KEY: k }).defaultProviderId(), 'gemini');
  assert.equal(engineOf({ CLOUDFLARE_API_TOKEN: k, GROQ_API_KEY: k, AI_DEFAULT_PROVIDER: 'cloudflare' }).defaultProviderId(), 'cloudflare');
});

// ─── retries ────────────────────────────────────────────────────────────────

const OK: RawSolution = { answer: 'Отмена крепостного права', variants: [{ kind: 'full', title: null, body: 'Причины: экономические и политические.' }, { kind: 'short', title: null, body: 'Кризис крепостного хозяйства.' }], selfCheck: null, warnings: [], model: 'stub-model' };

function stubProvider(script: Array<ProviderError | RawSolution>): AiProvider & { calls: number } {
  const info: ProviderInfo = { id: 'stub', name: 'Stub', available: true, reason: null, models: ['m'], defaultModel: 'm', capabilities: { vision: false, json: true, maxVariants: 4, offline: false, general: true } };
  const p = {
    calls: 0, id: 'stub', name: 'Stub', info: () => info,
    async solve(): Promise<RawSolution> {
      const step = script[Math.min(p.calls, script.length - 1)] as ProviderError | RawSolution;
      p.calls++;
      if (step instanceof ProviderError) throw step;
      return step;
    },
  };
  return p;
}

const question = (): SolveRequest => ({
  text: 'Назовите причины отмены крепостного права в России', subject: 'history', grade: 8, textbookId: null, exerciseNumber: null,
  origin: 'manual', taskType: 'auto', contribute: false, prefs: PREFS,
});

async function run(script: Array<ProviderError | RawSolution>): Promise<{ calls: number; sleeps: number[]; outcome: 'ok' | ApiError | Error }> {
  const p = stubProvider(script);
  const sleeps: number[] = [];
  const config = loadConfig({ AI_DEFAULT_PROVIDER: 'stub' });
  const engine = createEngine({ config, repos: createRepos(openDb(':memory:')), log: createLogger('silent'), providers: [createLocalProvider(), p], getTextbook: () => undefined, sleep: async (ms) => void sleeps.push(ms) });
  let outcome: 'ok' | ApiError | Error = 'ok';
  try {
    await engine.solve(question(), { owner: 'g:1' });
  } catch (e) {
    outcome = e as Error;
  }
  return { calls: p.calls, sleeps, outcome };
}

test('engine retries: a short rate-limit pause is waited out once, then the answer arrives', async () => {
  const r = await run([new ProviderError('rate', 'limit', 429), OK]);
  assert.equal(r.outcome, 'ok');
  assert.equal(r.calls, 2);
  assert.deepEqual(r.sleeps, [1500]);
});

test('engine retries: Retry-After is honoured when short and not waited for when long', async () => {
  const short = await run([new ProviderError('rate', 'limit', 429, 2000), OK]);
  assert.equal(short.outcome, 'ok');
  assert.deepEqual(short.sleeps, [2000]);
  const long = await run([new ProviderError('rate', 'limit', 429, 30_000), OK]);
  assert.ok(long.outcome instanceof ApiError && long.outcome.status === 429);
  assert.equal(long.calls, 1);
  assert.deepEqual(long.sleeps, []);
});

test('engine retries: a provider-side 5xx, a dropped connection and malformed output get one more try', async () => {
  const five = await run([new ProviderError('upstream', 'boom', 503), OK]);
  assert.equal(five.outcome, 'ok');
  assert.deepEqual(five.sleeps, [800]);
  const dropped = await run([new ProviderError('unavailable', 'no route'), OK]);
  assert.equal(dropped.outcome, 'ok');
  assert.equal(dropped.calls, 2);
  const bad = await run([new ProviderError('bad_output', 'not json'), OK]);
  assert.equal(bad.outcome, 'ok');
  assert.equal(bad.calls, 2);
  assert.deepEqual(bad.sleeps, []);
});

test('engine retries: a timeout, a refused request and a wrong key are not repeated', async () => {
  for (const [err, status] of [[new ProviderError('timeout', 'slow'), 504], [new ProviderError('upstream', 'refused', 400), 502], [new ProviderError('auth', 'key', 401), 502]] as const) {
    const r = await run([err, OK]);
    assert.ok(r.outcome instanceof ApiError && r.outcome.status === status, `status ${status}`);
    assert.equal(r.calls, 1);
    assert.deepEqual(r.sleeps, []);
  }
});

test('engine retries: two failures in a row end with the error, not a third try', async () => {
  const r = await run([new ProviderError('rate', 'limit', 429), new ProviderError('rate', 'limit', 429), OK]);
  assert.ok(r.outcome instanceof ApiError && r.outcome.status === 429);
  assert.equal(r.calls, 2);
});

test('engine: a spent daily allowance of the provider is reported plainly, is not retried and does not hide behind "try in a minute"', async () => {
  const r = await run([new ProviderError('quota', 'spent', 429), OK]);
  assert.ok(r.outcome instanceof ApiError && r.outcome.status === 429 && r.outcome.code === 'quota_exceeded', String(r.outcome));
  assert.match((r.outcome as ApiError).message, /Дневной бесплатный лимит/);
  assert.equal(r.calls, 1);
  assert.deepEqual(r.sleeps, []);
});

// ─── the owner's check (ping) ───────────────────────────────────────────────

test('ping: one tiny request with the key in the header only; the answer text is not looked at; failures keep their kind', async () => {
  const { f, seen } = fakeFetch(() => ({ json: { choices: [{ message: { content: '' }, finish_reason: 'length' }], model: 'qwen/qwen3.8-27b' } }));
  const p = createGroqProvider(loadConfig({ GROQ_API_KEY: KEY }), f);
  assert.ok(p.ping, 'Groq can be checked');
  const out = await p.ping?.(AbortSignal.timeout(5000));
  assert.deepEqual(out, { model: 'qwen/qwen3.8-27b' }, 'an empty answer is still a working provider');
  assert.equal(seen.length, 1);
  const s = seen[0] as Seen;
  assert.equal(s.url, 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(s.headers.authorization, `Bearer ${KEY}`);
  assert.equal(s.body.max_completion_tokens, 16, 'a handful of tokens, not the whole answer budget');
  assert.equal(s.body.response_format, undefined, 'no JSON mode for a check');
  assert.equal(s.body.messages.length, 1);
  assert.ok(!JSON.stringify(s.body).includes(KEY));

  for (const [status, kind] of [[401, 'auth'], [429, 'rate'], [500, 'upstream']] as const) {
    const bad = fakeFetch(() => ({ status, json: {} }));
    await assert.rejects(createGroqProvider(loadConfig({ GROQ_API_KEY: KEY }), bad.f).ping?.(AbortSignal.timeout(5000)) ?? Promise.resolve(), (e: unknown) => e instanceof ProviderError && e.kind === kind && !e.message.includes(KEY), String(status));
  }
  const gem = createGeminiProvider(loadConfig({ GEMINI_API_KEY: 'gm_test_0123456789' }), fakeFetch(() => ({ json: chat('ок') })).f);
  assert.ok(gem.ping, 'Gemini can be checked');
});

test('ping: Cloudflare finds its account like a real request does, and a missing model is said plainly', async () => {
  const { f, seen } = fakeFetch((s) => (s.url.includes('/accounts?') ? { json: { success: true, result: [{ id: ACCOUNT }] } } : { json: { ...chat('ок'), model: CF_MODEL } }));
  const p = createCloudflareProvider(loadConfig({ CLOUDFLARE_API_TOKEN: CF_KEY }), f);
  assert.deepEqual(await p.ping?.(AbortSignal.timeout(5000)), { model: CF_MODEL });
  assert.deepEqual(seen.map((s) => s.url), ['https://api.cloudflare.com/client/v4/accounts?per_page=10', `${CF_BASE}/chat/completions`]);
  assert.equal((seen[1] as Seen).body.max_tokens, 16);
  assert.ok(!JSON.stringify(seen.map((s) => s.body)).includes(CF_KEY));
  const quota = fakeFetch(() => ({ status: 429, json: { success: false, errors: [{ code: 3036, message: 'You have used up your daily free allocation of 10,000 neurons.' }] } }));
  await assert.rejects(createCloudflareProvider(loadConfig({ CLOUDFLARE_API_TOKEN: CF_KEY, CLOUDFLARE_ACCOUNT_ID: ACCOUNT }), quota.f).ping?.(AbortSignal.timeout(5000)) ?? Promise.resolve(), (e: unknown) => e instanceof ProviderError && e.kind === 'quota');
  const none = createGroqProvider(loadConfig({ GROQ_API_KEY: KEY, GROQ_DEFAULT_MODEL: '' }), fakeFetch(() => ({ json: {} })).f);
  if (none.info().defaultModel === null) await assert.rejects(none.ping?.(AbortSignal.timeout(5000)) ?? Promise.resolve(), (e: unknown) => e instanceof ProviderError && e.kind === 'unavailable');
});
