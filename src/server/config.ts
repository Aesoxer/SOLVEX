import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface ProviderConfig {
  apiKey: string;
  baseUrl: string;
  models: string[];
  defaultModel: string | null;
  vision: boolean;
  jsonMode: boolean;
  /** answer length limit of this provider; null or absent = the general AI_MAX_OUTPUT_TOKENS */
  maxOutputTokens?: number | null;
  /** extra request fields of this vendor (Groq/Qwen: reasoning_format, reasoning_effort) */
  extraBody?: Record<string, unknown>;
  /** Cloudflare only: the account whose Workers AI is used (empty = found out from the token on the first request) */
  accountId?: string;
  /** a model for hard tasks and one for simple ones; null or absent = the ordinary model does them too (see ai/route.ts) */
  strongModel?: string | null;
  fastModel?: string | null;
}

export interface StorageConfig {
  /** none = no copy (the data lives on this server's disk only) */
  provider: 'none' | 'cloudflare-kv' | 'file';
  kv: {
    accountId: string;
    /** empty = found by its title (and made, when it does not exist) at start */
    namespaceId: string;
    namespaceTitle: string;
    token: string;
    /** every key starts with this, so several apps (or several services of one app) can share a namespace */
    prefix: string;
    apiBase: string;
  };
  /** the folder of the `file` provider (a mounted volume, or a test) */
  dir: string;
  /** writes to the storage the server allows itself per UTC day (Cloudflare's free plan: 1,000 for the whole account) */
  dailyWrites: number;
  /** the least time between two copies, seconds */
  snapshotMinSec: number;
  /** how long a starting server waits for the previous run to hand the data over (it saves its changes when it is told to stop), seconds */
  bootWaitSec: number;
  /** a copy in the storage and a database on this disk that do not belong together: stop (never overwrite anything) | remote (the copy wins) | local (the disk wins) */
  conflict: 'stop' | 'remote' | 'local';
}

export interface Config {
  env: 'production' | 'development' | 'test';
  host: string;
  port: number;
  publicUrl: string;
  cookieSecure: boolean;
  /** how many reverse proxies stand in front of the app: 0 = none (use the connection's own address) */
  trustProxy: number;
  dbPath: string;
  /** the operator says the database file lives on a disk that survives restarts (a mounted volume, a paid Render disk) */
  dataPersistent: boolean;
  sessionDays: number;
  registrationEnabled: boolean;
  /** REGISTRATION_ENABLED=auto: new accounts are accepted only while their data survives a restart (a copy in the storage below, or a persistent disk) */
  registrationAuto: boolean;
  /** with this on, an account can only be created with an access key from the owner (an invitation) */
  registrationRequiresKey: boolean;
  /**
   * The single Owner: the key comes from the server's environment, it is never kept in a file or sent to the page.
   * `login` (OWNER_LOGIN) ties the panel to one account: only someone signed in as that account can open it (and still needs the key),
   * and nobody else can register that login without the key. Empty = the key alone decides.
   */
  owner: { key: string; force: boolean; sessionHours: number; idleMinutes: number; login: string; loginInvalid: boolean };
  /**
   * Where a copy of the database is kept outside this server's disk, so that accounts and history survive a restart (Render's free plan wipes the disk).
   * Cloudflare KV is the default choice: free, and the account is already there for Workers AI. See storage.ts.
   */
  storage: StorageConfig;
  /** where the server runs (read from the host's own variables; shown in the owner's panel) */
  platform: { name: 'render' | 'other'; service: string | null; commit: string | null };
  logLevel: 'debug' | 'info' | 'warn' | 'error' | 'silent';
  version: string;
  root: string;
  webDir: string;
  catalogFile: string;
  numberingFile: string;
  /** folder with the theory reference (definitions, theorems, proofs): one JSON file per subject and grade */
  theoryDir: string;
  covers: {
    enabled: boolean;
    file: string;
    cacheDir: string;
    /** domains (and their subdomains) the server may fetch covers from */
    hosts: string[];
    maxBytes: number;
    timeoutMs: number;
    ttlDays: number;
  };
  ai: {
    defaultProvider: string;
    timeoutMs: number;
    maxOutputTokens: number;
    groq: ProviderConfig;
    gemini: ProviderConfig;
    cloudflare: ProviderConfig;
    anthropic: ProviderConfig;
    openai: ProviderConfig;
    tesseractPath: string;
  };
  limits: {
    solvePerMin: number;
    ocrPerMin: number;
    authPer10Min: number;
    globalPerMin: number;
    dailySolveGuest: number;
    dailySolveUser: number;
    /** the daily limit of an account with an active access key */
    dailySolveKey: number;
    maxBodyBytes: number;
    maxImageBytes: number;
    maxTextChars: number;
  };
}

const int = (v: string | undefined, d: number, min = 0, max = Number.MAX_SAFE_INTEGER): number => {
  const n = v === undefined || v.trim() === '' ? NaN : Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : d;
};
const bool = (v: string | undefined, d: boolean): boolean => (v === undefined || v.trim() === '' ? d : /^(1|true|yes|on)$/i.test(v.trim()));
/** TRUST_PROXY: false/0/empty = no proxy (default), true = one proxy, a number 1–5 = that many. Anything else fails closed (0). */
export function proxyHops(v: string | undefined): number {
  const t = (v ?? '').trim().toLowerCase();
  if (t === '' || /^(0|false|no|off)$/.test(t)) return 0;
  if (/^(true|yes|on)$/.test(t)) return 1;
  return /^[1-5]$/.test(t) ? Number(t) : 0;
}
const list = (v: string | undefined): string[] => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
/** The value when it is one of the allowed words, otherwise null (an unknown word is never sent to a provider). */
const oneOf = (v: string | undefined, allowed: readonly string[]): string | null => {
  const t = (v ?? '').trim().toLowerCase();
  return allowed.includes(t) ? t : null;
};
const cleanUrl = (v: string | undefined, d: string): string => ((v ?? '').trim() || d).replace(/\/+$/, '');
/** The login rule of the registration form (see registerSchema): lower case, 3–32 of a-z 0-9 _ . - */
const LOGIN_RE = /^[a-z0-9_.-]{3,32}$/;
/** OWNER_LOGIN as typed ("@aesox", " Aesox ") → the login it names; `invalid` when something was set that cannot be a login. */
export function ownerLogin(v: string | undefined): { login: string; invalid: boolean } {
  const t = (v ?? '').trim().replace(/^@/, '').toLowerCase();
  if (t === '') return { login: '', invalid: false };
  return LOGIN_RE.test(t) ? { login: t, invalid: false } : { login: '', invalid: true };
}

/** Project root: two levels above src/server and dist/server alike. */
export const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export const GROQ_DEFAULT_MODEL = 'qwen/qwen3.8-27b';
export const GEMINI_DEFAULT_MODEL = 'gemini-3.8-flash';
/** Workers AI: the default is a model that Cloudflare lists as available on the Free plan and that reads photos; the others are one tap away in the settings */
export const CLOUDFLARE_DEFAULT_MODEL = '@cf/google/gemma-4-26b-a4b-it';
export const CLOUDFLARE_MODELS = [CLOUDFLARE_DEFAULT_MODEL, '@cf/qwen/qwen3.8-27b', '@cf/openai/gpt-oss-120b', '@cf/zai-org/glm-4.7-flash'];
/** For proofs and other hard tasks: it reasons before it answers (about 2.5 times the allowance of the default model per answer) */
export const CLOUDFLARE_STRONG_MODEL = '@cf/openai/gpt-oss-120b';

/** A model for one kind of task: unset = the given default, "off" = none (the ordinary model does it). */
const tierModel = (v: string | undefined, d: string | null): string | null => {
  const t = (v ?? '').trim();
  if (t === '') return d;
  return /^(off|none|false|0)$/i.test(t) ? null : t;
};

/** STORAGE_* variables. The provider is chosen by what is set: a namespace id means Cloudflare KV, a folder means files; STORAGE_PROVIDER says it outright. */
export function storageConfig(env: Record<string, string | undefined>): StorageConfig {
  const namespaceId = (env.STORAGE_KV_NAMESPACE_ID ?? '').trim();
  const dir = (env.STORAGE_DIR ?? '').trim();
  const asked = oneOf(env.STORAGE_PROVIDER, ['cloudflare-kv', 'file', 'none']) as StorageConfig['provider'] | null;
  return {
    provider: asked ?? (namespaceId ? 'cloudflare-kv' : dir ? 'file' : 'none'),
    kv: {
      accountId: (env.CLOUDFLARE_ACCOUNT_ID ?? '').trim(),
      namespaceId,
      namespaceTitle: (env.STORAGE_KV_NAMESPACE_TITLE ?? '').trim() || 'solvex-data',
      // its own token when there is one (Workers KV Storage: Edit); the AI token when it was given that permission as well
      token: (env.STORAGE_KV_API_TOKEN ?? '').trim() || (env.CLOUDFLARE_API_TOKEN ?? '').trim(),
      prefix: (env.STORAGE_KV_PREFIX ?? '').trim().replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 40) || 'solvex',
      apiBase: cleanUrl(env.STORAGE_KV_API_BASE, 'https://api.cloudflare.com/client/v4'),
    },
    dir: dir ? resolve(PROJECT_ROOT, dir) : '',
    dailyWrites: int(env.STORAGE_KV_DAILY_WRITES, 700, 10, 1_000_000),
    snapshotMinSec: int(env.STORAGE_SNAPSHOT_MIN_SEC, 300, 5, 86_400),
    bootWaitSec: int(env.STORAGE_BOOT_WAIT_SEC, 60, 0, 300),
    conflict: (oneOf(env.STORAGE_CONFLICT, ['stop', 'remote', 'local']) ?? 'stop') as StorageConfig['conflict'],
  };
}

export function loadConfig(env: Record<string, string | undefined> = process.env, overrides: Partial<Config> = {}): Config {
  const nodeEnv = env.NODE_ENV === 'production' ? 'production' : env.NODE_ENV === 'test' ? 'test' : 'development';
  const root = PROJECT_ROOT;
  const anthropicModels = list(env.ANTHROPIC_MODELS);
  const openaiModels = list(env.OPENAI_MODELS);
  const groqModels = list(env.GROQ_MODELS);
  const geminiModels = list(env.GEMINI_MODELS);
  const cloudflareModels = list(env.CLOUDFLARE_MODELS);
  // the stronger model is chosen by itself only when it is among the models the operator allows
  const cloudflareStrong = !cloudflareModels.length || cloudflareModels.includes(CLOUDFLARE_STRONG_MODEL) ? CLOUDFLARE_STRONG_MODEL : null;

  // Qwen on Groq: "hidden" keeps the chain of thought out of the answer; "none" answers at once (cheap, and it fits the free
  // token limits). An unset variable means this default, an empty one means "do not send the field".
  const groqExtra: Record<string, unknown> = {};
  const reasoningFormat = env.GROQ_REASONING_FORMAT === undefined ? 'hidden' : oneOf(env.GROQ_REASONING_FORMAT, ['hidden', 'parsed', 'raw']);
  const reasoningEffort = env.GROQ_REASONING_EFFORT === undefined ? 'none' : oneOf(env.GROQ_REASONING_EFFORT, ['none', 'default', 'low', 'medium', 'high']);
  if (reasoningFormat) groqExtra.reasoning_format = reasoningFormat;
  if (reasoningEffort) groqExtra.reasoning_effort = reasoningEffort;

  const cfg: Config = {
    env: nodeEnv,
    host: env.HOST || '0.0.0.0',
    port: int(env.PORT, 3000, 0, 65535),
    publicUrl: (env.PUBLIC_URL ?? '').replace(/\/+$/, ''),
    cookieSecure: bool(env.COOKIE_SECURE, nodeEnv === 'production'),
    trustProxy: proxyHops(env.TRUST_PROXY),
    dbPath: resolve(root, env.DATABASE_PATH || './data/solvex.sqlite'),
    dataPersistent: bool(env.DATA_PERSISTENT, false),
    sessionDays: int(env.SESSION_DAYS, 60, 1, 365),
    registrationEnabled: (env.REGISTRATION_ENABLED ?? '').trim().toLowerCase() === 'auto' ? true : bool(env.REGISTRATION_ENABLED, true),
    registrationAuto: (env.REGISTRATION_ENABLED ?? '').trim().toLowerCase() === 'auto',
    registrationRequiresKey: bool(env.REGISTRATION_REQUIRES_KEY, false),
    owner: {
      key: (env.OWNER_KEY ?? '').trim(),
      force: bool(env.OWNER_KEY_FORCE, false),
      sessionHours: int(env.OWNER_SESSION_HOURS, 12, 1, 72),
      idleMinutes: int(env.OWNER_IDLE_MINUTES, 60, 5, 720),
      login: ownerLogin(env.OWNER_LOGIN).login,
      loginInvalid: ownerLogin(env.OWNER_LOGIN).invalid,
    },
    storage: storageConfig(env),
    platform: { name: env.RENDER === 'true' ? 'render' : 'other', service: env.RENDER_SERVICE_NAME || null, commit: env.RENDER_GIT_COMMIT ? env.RENDER_GIT_COMMIT.slice(0, 7) : null },
    logLevel: (['debug', 'info', 'warn', 'error', 'silent'] as const).find((l) => l === env.LOG_LEVEL) ?? 'info',
    version: '0.1.0',
    root,
    webDir: resolve(root, 'dist/web'),
    catalogFile: resolve(root, 'data/textbooks.json'),
    numberingFile: resolve(root, 'data/numbering.json'),
    theoryDir: resolve(root, 'data/theory'),
    covers: {
      enabled: bool(env.COVERS_ENABLED, true),
      file: resolve(root, env.COVERS_FILE || './data/covers.json'),
      cacheDir: resolve(root, env.COVER_CACHE_DIR || './data/cache/covers'),
      hosts: list(env.COVER_HOSTS || 'labirint.ru,img-gorod.ru').map((h) => h.toLowerCase()),
      maxBytes: int(env.COVER_MAX_BYTES, 1_500_000, 50_000, 10_000_000),
      timeoutMs: int(env.COVER_TIMEOUT_MS, 6000, 500, 30000),
      ttlDays: int(env.COVER_TTL_DAYS, 30, 1, 365),
    },
    ai: {
      defaultProvider: env.AI_DEFAULT_PROVIDER || 'groq',
      timeoutMs: int(env.AI_TIMEOUT_MS, 60000, 1000, 300000),
      maxOutputTokens: int(env.AI_MAX_OUTPUT_TOKENS, 4000, 256, 16000),
      groq: {
        apiKey: env.GROQ_API_KEY ?? '',
        baseUrl: cleanUrl(env.GROQ_BASE_URL, 'https://api.groq.com/openai/v1'),
        models: groqModels.length ? groqModels : [GROQ_DEFAULT_MODEL],
        defaultModel: env.GROQ_DEFAULT_MODEL || groqModels[0] || GROQ_DEFAULT_MODEL,
        vision: bool(env.GROQ_VISION, true),
        jsonMode: bool(env.GROQ_JSON_MODE, true),
        maxOutputTokens: env.GROQ_MAX_OUTPUT_TOKENS ? int(env.GROQ_MAX_OUTPUT_TOKENS, 4000, 256, 32000) : null,
        extraBody: groqExtra,
        strongModel: tierModel(env.GROQ_STRONG_MODEL, null),
        fastModel: tierModel(env.GROQ_FAST_MODEL, null),
      },
      gemini: {
        apiKey: env.GEMINI_API_KEY ?? '',
        baseUrl: cleanUrl(env.GEMINI_BASE_URL, 'https://generativelanguage.googleapis.com/v1beta/openai'),
        models: geminiModels.length ? geminiModels : [GEMINI_DEFAULT_MODEL],
        defaultModel: env.GEMINI_DEFAULT_MODEL || geminiModels[0] || GEMINI_DEFAULT_MODEL,
        vision: bool(env.GEMINI_VISION, true),
        jsonMode: bool(env.GEMINI_JSON_MODE, true),
        // Gemini models think before they answer and the thinking counts against the limit, so the answer gets more room
        maxOutputTokens: int(env.GEMINI_MAX_OUTPUT_TOKENS, 8000, 256, 32000),
        strongModel: tierModel(env.GEMINI_STRONG_MODEL, null),
        fastModel: tierModel(env.GEMINI_FAST_MODEL, null),
      },
      cloudflare: {
        // the same names Cloudflare's own tools (wrangler) read
        apiKey: (env.CLOUDFLARE_API_TOKEN ?? '').trim(),
        accountId: (env.CLOUDFLARE_ACCOUNT_ID ?? '').trim(),
        // the account part of the address is added by the provider: .../accounts/<id>/ai/v1
        baseUrl: 'https://api.cloudflare.com/client/v4',
        models: cloudflareModels.length ? cloudflareModels : CLOUDFLARE_MODELS,
        defaultModel: env.CLOUDFLARE_DEFAULT_MODEL || cloudflareModels[0] || CLOUDFLARE_DEFAULT_MODEL,
        vision: bool(env.CLOUDFLARE_VISION, true),
        jsonMode: bool(env.CLOUDFLARE_JSON_MODE, true),
        // the models think before they answer, and the thinking counts against the limit
        maxOutputTokens: int(env.CLOUDFLARE_MAX_OUTPUT_TOKENS, 6000, 256, 32000),
        // Qwen only: answer at once instead of thinking first (cheaper and faster; the free allowance is counted in tokens)
        extraBody: bool(env.CLOUDFLARE_THINKING, false) ? {} : { chat_template_kwargs: { enable_thinking: false } },
        strongModel: tierModel(env.CLOUDFLARE_STRONG_MODEL, cloudflareStrong),
        fastModel: tierModel(env.CLOUDFLARE_FAST_MODEL, null),
      },
      anthropic: {
        apiKey: env.ANTHROPIC_API_KEY ?? '',
        baseUrl: (env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').replace(/\/+$/, ''),
        models: anthropicModels.length ? anthropicModels : ['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5-5'],
        defaultModel: env.ANTHROPIC_DEFAULT_MODEL || anthropicModels[0] || 'claude-sonnet-5-5',
        vision: true,
        jsonMode: false,
        strongModel: tierModel(env.ANTHROPIC_STRONG_MODEL, null),
        fastModel: tierModel(env.ANTHROPIC_FAST_MODEL, null),
      },
      openai: {
        apiKey: env.OPENAI_API_KEY ?? '',
        baseUrl: (env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, ''),
        models: openaiModels,
        defaultModel: env.OPENAI_DEFAULT_MODEL || openaiModels[0] || null,
        vision: bool(env.OPENAI_VISION, false),
        jsonMode: bool(env.OPENAI_JSON_MODE, true),
        strongModel: tierModel(env.OPENAI_STRONG_MODEL, null),
        fastModel: tierModel(env.OPENAI_FAST_MODEL, null),
      },
      tesseractPath: env.TESSERACT_PATH || 'tesseract',
    },
    limits: {
      solvePerMin: int(env.RATE_SOLVE_PER_MIN, 6, 1),
      ocrPerMin: int(env.RATE_OCR_PER_MIN, 4, 1),
      authPer10Min: int(env.RATE_AUTH_PER_10MIN, 30, 1),
      globalPerMin: int(env.RATE_GLOBAL_PER_MIN, 120, 10),
      dailySolveGuest: int(env.DAILY_SOLVE_LIMIT_GUEST, 40, 1),
      dailySolveUser: int(env.DAILY_SOLVE_LIMIT_USER, 150, 1),
      dailySolveKey: int(env.DAILY_SOLVE_LIMIT_KEY, 600, 1),
      maxBodyBytes: int(env.MAX_BODY_BYTES, 6_000_000, 10_000),
      maxImageBytes: int(env.MAX_IMAGE_BYTES, 4_000_000, 10_000),
      maxTextChars: int(env.MAX_TEXT_CHARS, 6000, 200),
    },
  };
  return { ...cfg, ...overrides, ai: { ...cfg.ai, ...(overrides.ai ?? {}) }, limits: { ...cfg.limits, ...(overrides.limits ?? {}) }, covers: { ...cfg.covers, ...(overrides.covers ?? {}) }, owner: { ...cfg.owner, ...(overrides.owner ?? {}) }, storage: { ...cfg.storage, ...(overrides.storage ?? {}), kv: { ...cfg.storage.kv, ...(overrides.storage?.kv ?? {}) } } };
}
