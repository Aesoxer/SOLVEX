import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface ProviderConfig {
  apiKey: string;
  baseUrl: string;
  models: string[];
  defaultModel: string | null;
  vision: boolean;
  jsonMode: boolean;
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
  sessionDays: number;
  registrationEnabled: boolean;
  logLevel: 'debug' | 'info' | 'warn' | 'error' | 'silent';
  version: string;
  root: string;
  webDir: string;
  catalogFile: string;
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

/** Project root: two levels above src/server and dist/server alike. */
export const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export function loadConfig(env: Record<string, string | undefined> = process.env, overrides: Partial<Config> = {}): Config {
  const nodeEnv = env.NODE_ENV === 'production' ? 'production' : env.NODE_ENV === 'test' ? 'test' : 'development';
  const root = PROJECT_ROOT;
  const anthropicModels = list(env.ANTHROPIC_MODELS);
  const openaiModels = list(env.OPENAI_MODELS);
  const cfg: Config = {
    env: nodeEnv,
    host: env.HOST || '0.0.0.0',
    port: int(env.PORT, 3000, 0, 65535),
    publicUrl: (env.PUBLIC_URL ?? '').replace(/\/+$/, ''),
    cookieSecure: bool(env.COOKIE_SECURE, nodeEnv === 'production'),
    trustProxy: proxyHops(env.TRUST_PROXY),
    dbPath: resolve(root, env.DATABASE_PATH || './data/solvex.sqlite'),
    sessionDays: int(env.SESSION_DAYS, 60, 1, 365),
    registrationEnabled: bool(env.REGISTRATION_ENABLED, true),
    logLevel: (['debug', 'info', 'warn', 'error', 'silent'] as const).find((l) => l === env.LOG_LEVEL) ?? 'info',
    version: '0.1.0',
    root,
    webDir: resolve(root, 'dist/web'),
    catalogFile: resolve(root, 'data/textbooks.json'),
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
      defaultProvider: env.AI_DEFAULT_PROVIDER || 'anthropic',
      timeoutMs: int(env.AI_TIMEOUT_MS, 60000, 1000, 300000),
      maxOutputTokens: int(env.AI_MAX_OUTPUT_TOKENS, 4000, 256, 16000),
      anthropic: {
        apiKey: env.ANTHROPIC_API_KEY ?? '',
        baseUrl: (env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').replace(/\/+$/, ''),
        models: anthropicModels.length ? anthropicModels : ['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5-5'],
        defaultModel: env.ANTHROPIC_DEFAULT_MODEL || anthropicModels[0] || 'claude-sonnet-5-5',
        vision: true,
        jsonMode: false,
      },
      openai: {
        apiKey: env.OPENAI_API_KEY ?? '',
        baseUrl: (env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, ''),
        models: openaiModels,
        defaultModel: env.OPENAI_DEFAULT_MODEL || openaiModels[0] || null,
        vision: bool(env.OPENAI_VISION, false),
        jsonMode: bool(env.OPENAI_JSON_MODE, true),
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
      maxBodyBytes: int(env.MAX_BODY_BYTES, 6_000_000, 10_000),
      maxImageBytes: int(env.MAX_IMAGE_BYTES, 4_000_000, 10_000),
      maxTextChars: int(env.MAX_TEXT_CHARS, 6000, 200),
    },
  };
  return { ...cfg, ...overrides, ai: { ...cfg.ai, ...(overrides.ai ?? {}) }, limits: { ...cfg.limits, ...(overrides.limits ?? {}) }, covers: { ...cfg.covers, ...(overrides.covers ?? {}) } };
}
