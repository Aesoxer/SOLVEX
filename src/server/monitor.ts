/**
 * What the server knows about its own health, for the owner's panel. Everything here is measured, nothing is made up:
 * request times and statuses of the last quarter of an hour, and the outcome of every real call to an AI provider.
 */

const WINDOW_MS = 15 * 60_000;
const RING = 2000;

export interface ApiStat {
  windowMin: number;
  requests: number;
  errors: number;
  p50Ms: number | null;
  p95Ms: number | null;
  lastErrorAt: number | null;
}

export interface AiStat {
  ok: number;
  fail: number;
  lastOkAt: number | null;
  lastFailAt: number | null;
  /** kind of the last failure: auth, rate, quota, timeout, unavailable... */
  lastKind: string | null;
  lastStatus: number | null;
  /** how the most recent real call ended (timestamps can coincide within a millisecond, the order of events cannot) */
  lastOutcome: 'ok' | 'fail' | null;
  /** moving averages (new values weigh 20 %) */
  avgMs: number | null;
  /** time to the first token of a streamed answer */
  avgTtftMs: number | null;
  /** tokens (or characters / 4 when the provider does not report them) per second of the last streamed answer */
  lastSpeed: number | null;
}

export interface Monitor {
  readonly startedAt: number;
  request(status: number, ms: number, now?: number): void;
  api(now?: number): ApiStat;
  ai(provider: string, o: { ok: boolean; ms?: number; ttftMs?: number; kind?: string; status?: number; speed?: number }, now?: number): void;
  aiStats(): Record<string, AiStat>;
}

const ewma = (old: number | null, v: number): number => (old === null ? v : old * 0.8 + v * 0.2);
const pct = (sorted: number[], p: number): number | null => (sorted.length === 0 ? null : (sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)] as number));

export function createMonitor(startedAt = Date.now()): Monitor {
  const times: number[] = [];
  const statuses: number[] = [];
  const durations: number[] = [];
  const ai = new Map<string, AiStat>();

  return {
    startedAt,
    request(status, ms, now = Date.now()) {
      times.push(now);
      statuses.push(status);
      durations.push(ms);
      if (times.length > RING) {
        times.shift();
        statuses.shift();
        durations.shift();
      }
    },
    api(now = Date.now()) {
      const from = now - WINDOW_MS;
      const ms: number[] = [];
      let errors = 0;
      let lastErrorAt: number | null = null;
      for (let i = 0; i < times.length; i++) {
        if ((times[i] as number) < from) continue;
        ms.push(durations[i] as number);
        if ((statuses[i] as number) >= 500) {
          errors++;
          lastErrorAt = times[i] as number;
        }
      }
      ms.sort((a, b) => a - b);
      return { windowMin: WINDOW_MS / 60_000, requests: ms.length, errors, p50Ms: pct(ms, 0.5), p95Ms: pct(ms, 0.95), lastErrorAt };
    },
    ai(provider, o, now = Date.now()) {
      const s = ai.get(provider) ?? { ok: 0, fail: 0, lastOkAt: null, lastFailAt: null, lastKind: null, lastStatus: null, lastOutcome: null, avgMs: null, avgTtftMs: null, lastSpeed: null };
      s.lastOutcome = o.ok ? 'ok' : 'fail';
      if (o.ok) {
        s.ok++;
        s.lastOkAt = now;
        if (o.ms !== undefined) s.avgMs = ewma(s.avgMs, o.ms);
        if (o.ttftMs !== undefined) s.avgTtftMs = ewma(s.avgTtftMs, o.ttftMs);
        if (o.speed !== undefined) s.lastSpeed = o.speed;
      } else {
        s.fail++;
        s.lastFailAt = now;
        s.lastKind = o.kind ?? 'unknown';
        s.lastStatus = o.status ?? null;
      }
      ai.set(provider, s);
    },
    aiStats: () => Object.fromEntries(ai),
  };
}
