import type { CatalogPage } from '../../shared/catalogSearch.ts';
import type { LiveUpdate, SolveMeta } from '../../shared/live.ts';
import { createSseParser } from '../../shared/sse.ts';
import type { AccessInfo, OwnerAccountState, OwnerKeyItem, OwnerLogItem, OwnerPanelHint, OwnerStats, OwnerStatus, OwnerUserItem, StorageSnapshotReply } from '../../shared/owner.ts';
import type { TheoryHit, TheorySet, TheorySummary } from '../../shared/theory.ts';
import type { AppConfig, ApiErrorBody, ExerciseMatch, HistoryItem, OcrResult, SessionInfo, SolveRequest, SolveResponse, Textbook, UsageInfo, UserPublic } from '../../shared/types.ts';

export class ApiFail extends Error {
  status: number;
  code: string;
  retryAfterSec: number | undefined;
  details: unknown;
  constructor(status: number, code: string, message: string, retryAfterSec?: number, details?: unknown) {
    super(message);
    this.name = 'ApiFail';
    this.status = status;
    this.code = code;
    this.retryAfterSec = retryAfterSec;
    this.details = details;
  }
}

/** The text shown to the person for any failure. */
export function humanError(e: unknown): string {
  if (e instanceof ApiFail) return e.message;
  if (e instanceof DOMException && e.name === 'AbortError') return 'Запрос отменён';
  if (e instanceof TypeError) return 'Нет соединения с сервером. Проверьте интернет и попробуйте ещё раз.';
  return e instanceof Error ? e.message : 'Что-то пошло не так';
}

async function call<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  let payload: string | undefined;
  if (method !== 'GET') headers['X-Requested-With'] = 'solvex';
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(path, { method, headers, ...(payload !== undefined ? { body: payload } : {}), ...(signal ? { signal } : {}), credentials: 'same-origin' });
  if (res.status === 204) return undefined as T;
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    /* not JSON */
  }
  if (!res.ok) throw apiFail(res.status, data);
  return data as T;
}

function apiFail(status: number, data: unknown): ApiFail {
  const err = (data as ApiErrorBody | null)?.error;
  return new ApiFail(status, err?.code ?? 'internal', err?.message ?? `Ошибка сервера (${status})`, err?.retryAfterSec, err?.details);
}

export interface SolveStreamHandlers {
  onMeta?: (m: SolveMeta) => void;
  onDelta?: (u: LiveUpdate) => void;
  /** what was shown is no longer right (the model is asked again): start over */
  onReset?: () => void;
}

/** The server sends at least a comment every 15 seconds: a longer silence means the connection is gone. */
const QUIET_MS = 60_000;

async function readSolveStream(body: ReadableStream<Uint8Array>, on: SolveStreamHandlers): Promise<SolveResponse> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const got: { result?: SolveResponse; error?: ApiFail } = {};
  const sse = createSseParser(({ event, data }) => {
    let v: unknown;
    try {
      v = JSON.parse(data);
    } catch {
      return;
    }
    if (event === 'meta') on.onMeta?.(v as SolveMeta);
    else if (event === 'delta') on.onDelta?.(v as LiveUpdate);
    else if (event === 'reset') on.onReset?.();
    else if (event === 'result') got.result = v as SolveResponse;
    else if (event === 'error') {
      const e = v as { status?: number; code?: ApiErrorBody['error']['code']; message?: string; retryAfterSec?: number };
      got.error = new ApiFail(e.status ?? 500, e.code ?? 'internal', e.message ?? 'Ошибка сервера', e.retryAfterSec);
    }
  });
  let quiet = false;
  let watch: ReturnType<typeof setTimeout> | undefined;
  try {
    for (;;) {
      clearTimeout(watch);
      // the result (or the error) is the last thing the server says: the stream then ends by itself, and is given a moment to
      watch = setTimeout(() => {
        quiet = true;
        reader.cancel().catch(() => undefined);
      }, got.result || got.error ? 2000 : QUIET_MS);
      const { done, value } = await reader.read();
      if (done) break;
      sse.push(decoder.decode(value, { stream: true }));
    }
    sse.end();
  } catch (e) {
    // a stop is the caller's business; anything else is a connection that broke off
    if (e instanceof DOMException && e.name === 'AbortError') throw e;
  } finally {
    clearTimeout(watch);
  }
  if (got.result) return got.result;
  if (got.error) throw got.error;
  throw new ApiFail(502, 'internal', quiet ? 'Сервер молчит дольше минуты: связь, похоже, прервалась. Попробуйте ещё раз.' : 'Связь прервалась, пока писался ответ. Попробуйте ещё раз.');
}

export interface CatalogParams {
  q?: string;
  subject?: string[];
  grade?: number | null;
  author?: string;
  publisher?: string;
  yearFrom?: number | null;
  yearTo?: number | null;
  unknownYear?: boolean;
  level?: string | null;
  sort?: string;
  page?: number;
  pageSize?: number;
}
export type CatalogResponse = CatalogPage & { exerciseCounts: Record<string, number> };

/** The pieces of an owner list request: the same for people, keys and the journal. */
const ownerQs = (o: Record<string, string | number | undefined>): string => {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== '') u.set(k, String(v));
  const s = u.toString();
  return s ? `?${s}` : '';
};
export interface OwnerState {
  enabled: boolean;
  loggedIn: boolean;
  expiresAt: string | null;
  /** is the right account open in this browser (the panel opens only from the owner's account when the server ties it to one) */
  account: OwnerAccountState;
}
export type OwnerKeyPreset = '1d' | '7d' | '30d' | '90d' | '180d' | '1y' | 'custom' | 'never';
export type OwnerProviderStatus = OwnerStatus['ai'][number];

function qs(p: CatalogParams): string {
  const u = new URLSearchParams();
  if (p.q) u.set('q', p.q);
  if (p.subject?.length) u.set('subject', p.subject.join(','));
  if (p.grade) u.set('grade', String(p.grade));
  if (p.author) u.set('author', p.author);
  if (p.publisher) u.set('publisher', p.publisher);
  if (p.yearFrom) u.set('yearFrom', String(p.yearFrom));
  if (p.yearTo) u.set('yearTo', String(p.yearTo));
  if (p.unknownYear) u.set('unknownYear', '1');
  if (p.level) u.set('level', p.level);
  if (p.sort) u.set('sort', p.sort);
  if (p.page) u.set('page', String(p.page));
  if (p.pageSize) u.set('pageSize', String(p.pageSize));
  const s = u.toString();
  return s ? `?${s}` : '';
}

export const api = {
  config: () => call<AppConfig>('GET', '/api/config'),
  usage: () => call<UsageInfo>('GET', '/api/usage'),
  me: () => call<{ user: UserPublic | null; access?: AccessInfo; ownerPanel?: OwnerPanelHint | null }>('GET', '/api/me'),
  login: (login: string, password: string) => call<{ user: UserPublic; access?: AccessInfo; ownerPanel?: OwnerPanelHint | null }>('POST', '/api/auth/login', { login, password }),
  register: (login: string, password: string, displayName: string | null, accessKey?: string) =>
    call<{ user: UserPublic; access?: AccessInfo; ownerPanel?: OwnerPanelHint | null }>('POST', '/api/auth/register', { login, password, displayName, ...(accessKey ? { accessKey } : {}) }),
  /** an access key given by the owner of the service */
  redeemKey: (key: string) => call<{ ok: true; access: AccessInfo }>('POST', '/api/me/key', { key }),
  logout: () => call<{ ok: true }>('POST', '/api/auth/logout', {}),
  updateProfile: (displayName: string | null) => call<{ user: UserPublic }>('PATCH', '/api/me', { displayName }),
  changePassword: (current: string, next: string) => call<{ ok: true; otherSessionsClosed: number }>('POST', '/api/me/password', { current, next }),
  deleteAccount: (password: string) => call<{ ok: true }>('DELETE', '/api/me', { password }),
  sessions: () => call<{ sessions: SessionInfo[] }>('GET', '/api/me/sessions'),
  closeSession: (id: string) => call<{ ok: true }>('DELETE', `/api/me/sessions/${encodeURIComponent(id)}`),
  closeOtherSessions: () => call<{ closed: number }>('POST', '/api/me/sessions/revoke-others', {}),
  storage: () => call<{ history: { count: number; bytes: number }; favorites: number; sessions: number }>('GET', '/api/me/storage'),
  exportAccount: () => call<unknown>('GET', '/api/me/export'),

  catalog: (p: CatalogParams, signal?: AbortSignal) => call<CatalogResponse>('GET', `/api/catalog${qs(p)}`, undefined, signal),
  textbook: (id: string) => call<{ textbook: Textbook; exerciseCount: number }>('GET', `/api/catalog/${encodeURIComponent(id)}`),
  exercises: (id: string, limit = 30, offset = 0) => call<{ items: ExerciseMatch[]; total: number }>('GET', `/api/textbooks/${encodeURIComponent(id)}/exercises?limit=${limit}&offset=${offset}`),
  lookup: (textbookId: string, number: string) => call<{ textbookId: string; number: string; matches: ExerciseMatch[] }>('POST', '/api/exercises/lookup', { textbookId, number }),

  theory: () => call<{ sets: TheorySummary[] }>('GET', '/api/theory'),
  theorySet: (subject: string, grade: number) => call<TheorySet>('GET', `/api/theory/${encodeURIComponent(subject)}/${grade}`),
  theorySearch: (q: string, o: { subject?: string; grade?: number; limit?: number } = {}, signal?: AbortSignal) => {
    const u = new URLSearchParams({ q });
    if (o.subject) u.set('subject', o.subject);
    if (o.grade) u.set('grade', String(o.grade));
    if (o.limit) u.set('limit', String(o.limit));
    return call<{ items: TheoryHit[]; total: number }>('GET', `/api/theory/search?${u}`, undefined, signal);
  },

  solve: (req: SolveRequest & { save?: boolean }, signal?: AbortSignal) => call<SolveResponse>('POST', '/api/solve', req, signal),
  /** The same, but the answer arrives while it is being written. The promise still gives the finished result. */
  solveStream: async (req: SolveRequest & { save?: boolean }, on: SolveStreamHandlers, signal?: AbortSignal): Promise<SolveResponse> => {
    const res = await fetch('/api/solve/stream', {
      method: 'POST',
      headers: { Accept: 'text/event-stream', 'Content-Type': 'application/json', 'X-Requested-With': 'solvex' },
      body: JSON.stringify(req),
      credentials: 'same-origin',
      ...(signal ? { signal } : {}),
    });
    // a server that has not been updated yet has no such address
    if (res.status === 404) return api.solve(req, signal);
    if (!res.ok) throw apiFail(res.status, await res.json().catch(() => null));
    if (!res.body || !(res.headers.get('content-type') ?? '').includes('text/event-stream')) return (await res.json()) as SolveResponse;
    return readSolveStream(res.body, on);
  },
  ocr: (body: { image: string; mime: string; engine: 'auto' | 'tesseract' | 'vision'; provider?: string | null; model?: string | null }, signal?: AbortSignal) => call<OcrResult>('POST', '/api/ocr', body, signal),

  history: (o: { q?: string; favorite?: boolean; limit?: number; offset?: number }) => {
    const u = new URLSearchParams({ limit: String(o.limit ?? 20), offset: String(o.offset ?? 0) });
    if (o.q) u.set('q', o.q);
    if (o.favorite) u.set('favorite', '1');
    return call<{ items: HistoryItem[]; total: number }>('GET', `/api/history?${u}`);
  },
  saveHistory: (resultId: string, favorite = false) => call<{ ok: true }>('POST', '/api/history', { resultId, favorite }),
  setHistoryFavorite: (id: string, favorite: boolean) => call<{ ok: true }>('PATCH', `/api/history/${encodeURIComponent(id)}`, { favorite }),
  deleteHistory: (id: string) => call<{ ok: true }>('DELETE', `/api/history/${encodeURIComponent(id)}`),
  clearHistory: (keepFavorites: boolean) => call<{ deleted: number }>('DELETE', `/api/history${keepFavorites ? '?keepFavorites=1' : ''}`),
  favorites: () => call<{ items: Array<{ kind: string; refId: string }> }>('GET', '/api/favorites'),
  addFavorite: (kind: 'textbook' | 'task', refId: string) => call<{ ok: true }>('PUT', '/api/favorites', { kind, refId }),
  removeFavorite: (kind: 'textbook' | 'task', refId: string) => call<{ ok: true }>('DELETE', `/api/favorites?kind=${kind}&refId=${encodeURIComponent(refId)}`),
  getSettings: () => call<{ settings: unknown }>('GET', '/api/settings'),
  putSettings: (blob: unknown) => call<{ applied: boolean; settings: unknown }>('PUT', '/api/settings', blob),

  /** The owner's panel. Every address except `state`, `login` and `logout` answers 401 without the owner's own cookie. */
  owner: {
    state: () => call<OwnerState>('GET', '/api/owner/state'),
    login: (key: string) => call<{ ok: true; expiresAt: string }>('POST', '/api/owner/login', { key }),
    logout: () => call<{ ok: true }>('POST', '/api/owner/logout', {}),
    stats: (signal?: AbortSignal) => call<OwnerStats>('GET', '/api/owner/stats', undefined, signal),
    status: (signal?: AbortSignal) => call<OwnerStatus>('GET', '/api/owner/status', undefined, signal),
    checkAi: (provider: string) => call<OwnerProviderStatus>('POST', '/api/owner/status/ai-check', { provider }),
    snapshot: () => call<StorageSnapshotReply>('POST', '/api/owner/storage/snapshot', {}),
    users: (o: { q?: string; status?: 'active' | 'blocked'; limit?: number; offset?: number }, signal?: AbortSignal) => call<{ items: OwnerUserItem[]; total: number }>('GET', `/api/owner/users${ownerQs(o)}`, undefined, signal),
    blockUser: (id: string) => call<{ ok: true }>('POST', `/api/owner/users/${encodeURIComponent(id)}/block`, { confirm: true }),
    unblockUser: (id: string) => call<{ ok: true }>('POST', `/api/owner/users/${encodeURIComponent(id)}/unblock`, {}),
    /** the login has to be typed again: an account is not deleted by a stray tap */
    deleteUser: (id: string, login: string) => call<{ ok: true }>('DELETE', `/api/owner/users/${encodeURIComponent(id)}`, { confirm: login }),
    keys: (o: { status?: 'active' | 'used' | 'expired' | 'revoked'; limit?: number; offset?: number }, signal?: AbortSignal) => call<{ items: OwnerKeyItem[]; total: number }>('GET', `/api/owner/keys${ownerQs(o)}`, undefined, signal),
    /** the only answer that ever carries the key itself */
    createKey: (b: { preset: OwnerKeyPreset; expiresAt?: string; maxActivations: number; label?: string }) => call<{ key: string; item: OwnerKeyItem }>('POST', '/api/owner/keys', b),
    revokeKey: (id: string) => call<{ ok: true; item: OwnerKeyItem }>('POST', `/api/owner/keys/${encodeURIComponent(id)}/revoke`, { confirm: true }),
    keyActivations: (id: string) => call<{ items: Array<{ login: string; activatedAt: string }> }>('GET', `/api/owner/keys/${encodeURIComponent(id)}/activations`),
    rotateKey: (current: string, next?: string) => call<{ ok: true; key?: string; otherSessionsClosed: number }>('POST', '/api/owner/key/rotate', next ? { current, next } : { current }),
    log: (o: { limit?: number; offset?: number }, signal?: AbortSignal) => call<{ items: OwnerLogItem[]; total: number }>('GET', `/api/owner/log${ownerQs(o)}`, undefined, signal),
  },
};
