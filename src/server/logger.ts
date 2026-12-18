/** Minimal JSON-lines logger. Secrets never reach the log: known keys are masked and request bodies are never logged. */
type Level = 'debug' | 'info' | 'warn' | 'error';
const ORDER: Record<Level | 'silent', number> = { debug: 10, info: 20, warn: 30, error: 40, silent: 99 };

const secrets = new Set<string>();

/** Register a value (API key, ...) that must be masked wherever it appears in log text. */
export function registerSecret(value: string | undefined): void {
  if (value && value.length >= 8) secrets.add(value);
}

const PATTERNS: RegExp[] = [/sk-[A-Za-z0-9_-]{12,}/g, /(?<=Bearer\s)[A-Za-z0-9._-]{12,}/g, /(?<=sx_session=)[A-Za-z0-9_-]{16,}/g, /cf(?:ut|at|k)_[A-Za-z0-9_-]{12,}/g, /\bSVX-(?:[0-9A-Z]{4}-){4}[0-9A-Z]{4}\b/g, /(?<=sx_owner=)[A-Za-z0-9_-]{16,}/g];

export function redact(text: string): string {
  let out = text;
  for (const s of secrets) out = out.split(s).join('***');
  for (const re of PATTERNS) out = out.replace(re, '***');
  return out;
}

export interface Logger {
  debug(msg: string, fields?: Record<string, unknown>): void;
  info(msg: string, fields?: Record<string, unknown>): void;
  warn(msg: string, fields?: Record<string, unknown>): void;
  error(msg: string, fields?: Record<string, unknown>): void;
}

const FORBIDDEN_FIELDS = /pass(word)?|secret|token|api[-_]?key|authorization|cookie|image/i;

export function createLogger(min: Level | 'silent' = 'info', sink: (line: string) => void = (l) => process.stdout.write(`${l}\n`)): Logger {
  const emit = (level: Level, msg: string, fields?: Record<string, unknown>): void => {
    if (ORDER[level] < ORDER[min]) return;
    const safe: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fields ?? {})) {
      safe[k] = FORBIDDEN_FIELDS.test(k) ? '[hidden]' : typeof v === 'string' ? redact(v).slice(0, 500) : v;
    }
    sink(JSON.stringify({ t: new Date().toISOString(), level, msg: redact(msg), ...safe }));
  };
  return {
    debug: (m, f) => emit('debug', m, f),
    info: (m, f) => emit('info', m, f),
    warn: (m, f) => emit('warn', m, f),
    error: (m, f) => emit('error', m, f),
  };
}
