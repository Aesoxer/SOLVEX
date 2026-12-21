/** What the owner's panel and its API exchange: one description for the server and for the page. */

export type AccessKeyStatus = 'active' | 'used' | 'expired' | 'revoked';

/**
 * What the signed-in account is told about the owner's panel. Only the owner's own account (OWNER_LOGIN) gets anything:
 * ready = the panel can be opened · no_key = this is the owner's account but the server has no OWNER_KEY yet.
 */
export type OwnerPanelHint = 'ready' | 'no_key';

/** Whose account is open in this browser, as far as the owner's panel is concerned: ok = the right one (or any, when no account is required). */
export type OwnerAccountState = 'ok' | 'none' | 'wrong';

/** The ready-made lifetimes of an access key; "custom" takes an exact date and time, "never" has no end. */
export const KEY_PRESETS = [
  { id: '1d', label: '1 день', days: 1 },
  { id: '7d', label: '7 дней', days: 7 },
  { id: '30d', label: '30 дней', days: 30 },
  { id: '90d', label: '90 дней', days: 90 },
  { id: '180d', label: '180 дней', days: 180 },
  { id: '1y', label: '1 год', days: 365 },
  { id: 'custom', label: 'Своя дата', days: 0 },
  { id: 'never', label: 'Бессрочный', days: 0 },
] as const;
export type KeyPreset = (typeof KEY_PRESETS)[number]['id'];

export const KEY_STATUS_LABEL: Record<AccessKeyStatus, string> = { active: 'активен', used: 'использован', expired: 'истёк', revoked: 'отозван' };

export interface OwnerKeyItem {
  id: string;
  /** the first group of the key: enough to tell keys apart, not enough to use one */
  hint: string;
  label: string | null;
  createdAt: string;
  expiresAt: string | null;
  maxActivations: number;
  activations: number;
  revokedAt: string | null;
  status: AccessKeyStatus;
}

export interface OwnerUserItem {
  id: string;
  login: string;
  displayName: string | null;
  createdAt: string;
  lastSeenAt: string | null;
  status: 'active' | 'blocked';
  blockedAt: string | null;
  historyCount: number;
  sessions: number;
  hasAccess: boolean;
  /** the account the panel is tied to (OWNER_LOGIN): it cannot be blocked or deleted from the panel */
  isOwner: boolean;
}

export interface OwnerStats {
  generatedAt: string;
  users: { total: number; active: number; blocked: number; newToday: number; activeDays: number };
  keys: { created: number; used: number; active: number; revoked: number; expired: number };
  ai: { total: number; today: number; solveTotal: number; ocrTotal: number };
  errors24h: number;
}

export type Health = 'ok' | 'warn' | 'error' | 'off' | 'unknown';

export interface StorageStatus {
  /** durable: a copy of the database lives outside this server's disk; ephemeral: it does not (the data is lost when the server restarts) */
  mode: 'durable' | 'ephemeral';
  kind: 'cloudflare-kv' | 'file' | 'disk' | null;
  state: Health;
  /** what happened when the server started */
  restored: 'none' | 'restored' | 'fresh' | 'failed';
  lastSnapshotAt: string | null;
  lastSnapshotBytes: number | null;
  lastError: string | null;
  /** changes that are not in the copy yet */
  pending: boolean;
  snapshots: number;
  /** the copy cannot be reached or restored: accounts and history are not written (nothing is saved that could be lost) */
  blocked: boolean;
  /** short id of the copy that is current in the storage */
  generation: string | null;
  /** writes made to the storage today (UTC day) and the most this server allows itself; null when there is no storage */
  writesToday: number | null;
  writeBudget: number | null;
  /** when the next copy may be made, if there are changes to save */
  nextSnapshotAt: string | null;
  /** one line for the owner: what is going on, what is missing */
  note: string | null;
}

/** The answer to "save a copy now": what was made, and the state of the storage after it. */
export interface StorageSnapshotReply {
  ok: true;
  snapshot: { generation: string; bytes: number; rawBytes: number; chunks: number; writes: number; at: string; verified: boolean };
  storage: StorageStatus;
}

export interface OwnerStatus {
  generatedAt: string;
  server: { state: Health; uptimeSec: number; startedAt: string; node: string; platform: 'render' | 'other'; service: string | null; commit: string | null; memoryMb: number; version: string; env: string };
  api: { state: Health; windowMin: number; requests: number; errors: number; p50Ms: number | null; p95Ms: number | null; lastErrorAt: string | null };
  database: { state: Health; pingMs: number; sizeBytes: number | null; journal: string; users: number };
  storage: StorageStatus;
  ai: Array<{
    id: string;
    name: string;
    state: Health;
    reason: string | null;
    ok: number;
    fail: number;
    lastOkAt: string | null;
    lastFailAt: string | null;
    lastKind: string | null;
    avgMs: number | null;
    avgTtftMs: number | null;
    lastSpeed: number | null;
  }>;
  errors: Array<{ id: number; at: string; area: string; code: string; message: string; detail: string | null }>;
}

export interface OwnerLogItem {
  id: number;
  at: string;
  action: string;
  target: string | null;
  detail: string | null;
}

/** Names of the journal's actions for the screen. */
export const LOG_ACTION_LABEL: Record<string, string> = {
  'owner.create': 'Владелец создан',
  'owner.login': 'Вход владельца',
  'owner.login.fail': 'Неудачная попытка входа',
  'owner.logout': 'Выход владельца',
  'owner.key.env': 'Ключ владельца взят из окружения',
  'owner.key.rotate': 'Ключ владельца заменён',
  'user.block': 'Пользователь заблокирован',
  'user.unblock': 'Пользователь разблокирован',
  'user.delete': 'Аккаунт удалён',
  'key.create': 'Создан ключ доступа',
  'key.revoke': 'Ключ доступа отозван',
};

/** What an account has through access keys. */
export interface AccessInfo {
  active: boolean;
  /** when the access ends (the earliest end of the keys that give it counts the latest one); null = no end */
  until: string | null;
  keys: number;
  dailyLimit: number;
}
