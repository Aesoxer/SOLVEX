import { createHash, randomUUID } from 'node:crypto';
import type { ExerciseMatch, HistoryItem, SessionInfo, SolveResult, SubjectId, UserPublic } from '../shared/types.ts';
import { canonicalTask, normalizeExerciseNumber, similarity, tokenize } from '../shared/normalize.ts';
import type { Db } from './db.ts';
import { tx } from './db.ts';

export interface UserRow {
  id: string;
  login: string;
  display_name: string | null;
  pass_salt: Uint8Array;
  pass_hash: Uint8Array;
  pass_params: string;
  created_at: number;
  settings_json: string | null;
  settings_updated_at: number;
  /** 'active' | 'blocked' (set by the owner) */
  status: string;
  blocked_at: number | null;
  last_seen_at: number | null;
}

export type AccessKeyStatus = 'active' | 'used' | 'expired' | 'revoked';

export interface AccessKeyRow {
  id: string;
  hint: string;
  label: string | null;
  created_at: number;
  expires_at: number | null;
  max_activations: number;
  activations: number;
  revoked_at: number | null;
  status: AccessKeyStatus;
}

export interface OwnerRow {
  key_salt: Uint8Array;
  key_hash: Uint8Array;
  key_params: string;
  /** 'env': the key came from the server's environment; 'panel': the owner rotated it in the panel (the environment is ignored from then on) */
  key_source: 'env' | 'panel';
  created_at: number;
  rotated_at: number;
}

export interface AdminUserRow {
  id: string;
  login: string;
  displayName: string | null;
  createdAt: number;
  lastSeenAt: number | null;
  status: 'active' | 'blocked';
  blockedAt: number | null;
  historyCount: number;
  sessions: number;
  hasAccess: boolean;
}

/** SQL that turns an access key row into its status; the parameter is "now" (ms). Order: revoked, used up, expired, active. */
const KEY_STATUS_SQL = `CASE WHEN revoked_at IS NOT NULL THEN 'revoked' WHEN activations >= max_activations THEN 'used' WHEN expires_at IS NOT NULL AND expires_at <= ? THEN 'expired' ELSE 'active' END`;

export type RedeemFail = 'unknown' | 'revoked' | 'expired' | 'used' | 'again';
class KeyRefused extends Error {
  reason: RedeemFail;
  constructor(reason: RedeemFail) {
    super(reason);
    this.reason = reason;
  }
}

interface ExerciseRow {
  id: string;
  textbook_id: string;
  number_norm: string;
  number_raw: string;
  subject: string;
  grade: number | null;
  text: string;
  text_norm: string;
  source: 'user' | 'ocr' | 'import';
  verified: number;
  confirmations: number;
}

const iso = (ms: number): string => new Date(ms).toISOString();
const sha = (s: string): string => createHash('sha256').update(s).digest('hex');
const likeEscape = (s: string): string => s.replace(/[\\%_]/g, (m) => `\\${m}`);
const toPublic = (u: UserRow): UserPublic => ({ id: u.id, login: u.login, displayName: u.display_name, createdAt: iso(u.created_at) });

export function createRepos(db: Db) {
  const users = {
    create(login: string, displayName: string | null, salt: Uint8Array, hash: Uint8Array, params: string): UserRow {
      const id = randomUUID();
      db.prepare('INSERT INTO users (id, login, display_name, pass_salt, pass_hash, pass_params, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, login, displayName, salt, hash, params, Date.now());
      return users.byId(id) as UserRow;
    },
    /**
     * An account together with the access key it is created with: both or neither (a key that does not fit leaves no account behind).
     */
    createWithKey(login: string, displayName: string | null, salt: Uint8Array, hash: Uint8Array, params: string, keyHash: string | null): { ok: true; user: UserRow } | { ok: false; reason: RedeemFail } {
      try {
        return tx(db, () => {
          const user = users.create(login, displayName, salt, hash, params);
          if (keyHash) {
            const r = redeemNow(keyHash, user.id, Date.now());
            if (!r.ok) throw new KeyRefused(r.reason); // rolls the new account back
          }
          return { ok: true as const, user };
        });
      } catch (e) {
        if (e instanceof KeyRefused) return { ok: false, reason: e.reason };
        throw e;
      }
    },
    byLogin: (login: string): UserRow | undefined => db.prepare('SELECT * FROM users WHERE login = ?').get(login) as UserRow | undefined,
    byId: (id: string): UserRow | undefined => db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined,
    count: (): number => (db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n,
    setDisplayName: (id: string, name: string | null): void => void db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(name, id),
    setPassword: (id: string, salt: Uint8Array, hash: Uint8Array, params: string): void => void db.prepare('UPDATE users SET pass_salt = ?, pass_hash = ?, pass_params = ? WHERE id = ?').run(salt, hash, params, id),
    delete: (id: string): void => void db.prepare('DELETE FROM users WHERE id = ?').run(id),
    getSettings(id: string): { json: string; updatedAt: number } | null {
      const r = db.prepare('SELECT settings_json, settings_updated_at FROM users WHERE id = ?').get(id) as { settings_json: string | null; settings_updated_at: number } | undefined;
      return r && r.settings_json ? { json: r.settings_json, updatedAt: r.settings_updated_at } : null;
    },
    setSettings: (id: string, json: string, updatedAt: number): void => void db.prepare('UPDATE users SET settings_json = ?, settings_updated_at = ? WHERE id = ?').run(json, updatedAt, id),
    markSeen: (id: string, now = Date.now()): void => void db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(now, id),
    /** Blocks or unblocks an account. Blocking also ends every session of it. Returns false when there is no such user. */
    setStatus(id: string, status: 'active' | 'blocked', now = Date.now()): boolean {
      return tx(db, () => {
        const r = db.prepare('UPDATE users SET status = ?, blocked_at = ? WHERE id = ?').run(status, status === 'blocked' ? now : null, id);
        if (Number(r.changes) === 0) return false;
        if (status === 'blocked') db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
        return true;
      });
    },
    /** One page of accounts for the owner. A search runs over the login and the name in memory (SQLite lower() knows only ASCII). */
    page(o: { q?: string; status?: 'active' | 'blocked'; limit: number; offset: number }, now = Date.now()): { items: AdminUserRow[]; total: number } {
      const rows = db.prepare(
        `SELECT u.id, u.login, u.display_name, u.created_at, u.last_seen_at, u.status, u.blocked_at,
                (SELECT COUNT(*) FROM history h WHERE h.user_id = u.id) AS history_count,
                (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id AND s.expires_at > ?) AS session_count,
                EXISTS (SELECT 1 FROM key_activations a JOIN access_keys k ON k.id = a.key_id WHERE a.user_id = u.id AND k.revoked_at IS NULL AND (k.expires_at IS NULL OR k.expires_at > ?)) AS has_access
         FROM users u ${o.status ? 'WHERE u.status = ?' : ''} ORDER BY u.created_at DESC, u.rowid DESC LIMIT 20000`,
      ).all(...[now, now, ...(o.status ? [o.status] : [])]) as Array<{ id: string; login: string; display_name: string | null; created_at: number; last_seen_at: number | null; status: string; blocked_at: number | null; history_count: number; session_count: number; has_access: number }>;
      const needle = (o.q ?? '').trim().toLowerCase();
      const all = needle ? rows.filter((r) => `${r.login} ${r.display_name ?? ''}`.toLowerCase().includes(needle)) : rows;
      const items = all.slice(o.offset, o.offset + o.limit).map((r): AdminUserRow => ({
        id: r.id, login: r.login, displayName: r.display_name, createdAt: r.created_at, lastSeenAt: r.last_seen_at,
        status: r.status === 'blocked' ? 'blocked' : 'active', blockedAt: r.blocked_at, historyCount: r.history_count, sessions: r.session_count, hasAccess: r.has_access === 1,
      }));
      return { items, total: all.length };
    },
    counts(now = Date.now(), activeDays = 7): { total: number; blocked: number; active: number; newToday: number } {
      const r = db.prepare("SELECT COUNT(*) AS total, COALESCE(SUM(status = 'blocked'), 0) AS blocked, COALESCE(SUM(status = 'active' AND last_seen_at >= ?), 0) AS active, COALESCE(SUM(created_at >= ?), 0) AS fresh FROM users").get(now - activeDays * 86400_000, now - 86400_000) as { total: number; blocked: number; active: number; fresh: number };
      return { total: r.total, blocked: r.blocked, active: r.active, newToday: r.fresh };
    },
    toPublic,
  };

  const sessions = {
    create: (idHash: string, userId: string, expiresAt: number, userAgent: string, ipHash: string): void =>
      void db.prepare('INSERT INTO sessions (id, user_id, created_at, last_seen_at, expires_at, user_agent, ip_hash) VALUES (?, ?, ?, ?, ?, ?, ?)').run(idHash, userId, Date.now(), Date.now(), expiresAt, userAgent.slice(0, 200), ipHash),
    /** Valid (not expired) session with its user, or undefined. */
    get(idHash: string, now = Date.now()): { user: UserRow; lastSeenAt: number } | undefined {
      const s = db.prepare('SELECT user_id, last_seen_at, expires_at FROM sessions WHERE id = ?').get(idHash) as { user_id: string; last_seen_at: number; expires_at: number } | undefined;
      if (!s) return undefined;
      if (s.expires_at <= now) {
        db.prepare('DELETE FROM sessions WHERE id = ?').run(idHash);
        return undefined;
      }
      const user = users.byId(s.user_id);
      return user ? { user, lastSeenAt: s.last_seen_at } : undefined;
    },
    touch(idHash: string, now = Date.now()): void {
      db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(now, idHash);
      db.prepare('UPDATE users SET last_seen_at = ? WHERE id = (SELECT user_id FROM sessions WHERE id = ?)').run(now, idHash);
    },
    delete: (idHash: string): void => void db.prepare('DELETE FROM sessions WHERE id = ?').run(idHash),
    list(userId: string, currentId: string | null): SessionInfo[] {
      const rows = db.prepare('SELECT id, created_at, last_seen_at, user_agent FROM sessions WHERE user_id = ? ORDER BY last_seen_at DESC').all(userId) as Array<{ id: string; created_at: number; last_seen_at: number; user_agent: string }>;
      return rows.map((r) => ({ id: r.id.slice(0, 16), createdAt: iso(r.created_at), lastSeenAt: iso(r.last_seen_at), userAgent: r.user_agent, current: r.id === currentId }));
    },
    /** Public session ids are the first 16 hex chars of the stored hash. */
    deleteByPublicId(userId: string, publicId: string): number {
      const r = db.prepare("DELETE FROM sessions WHERE user_id = ? AND substr(id, 1, 16) = ?").run(userId, publicId);
      return Number(r.changes);
    },
    deleteOthers: (userId: string, keepId: string): number => Number(db.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(userId, keepId).changes),
    deleteAllForUser: (userId: string): void => void db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId),
    purgeExpired: (now = Date.now()): number => Number(db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now).changes),
  };

  const history = {
    insert(userId: string, result: SolveResult, favorite: boolean): void {
      const preview = result.task.text.replace(/\s+/g, ' ').slice(0, 160);
      db.prepare(
        `INSERT INTO history (id, user_id, created_at, favorite, subject, textbook_id, preview, result_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET favorite = MAX(favorite, excluded.favorite)`,
      ).run(result.id, userId, Date.parse(result.createdAt) || Date.now(), favorite ? 1 : 0, result.task.subject, result.task.textbookId, preview, JSON.stringify(result));
    },
    list(userId: string, o: { q?: string; subject?: string; favorite?: boolean; limit: number; offset: number }): { items: HistoryItem[]; total: number } {
      const where = ['user_id = ?'];
      const args: Array<string | number> = [userId];
      if (o.q) {
        where.push("preview LIKE ? ESCAPE '\\'");
        args.push(`%${likeEscape(o.q.toLowerCase())}%`);
      }
      if (o.subject) {
        where.push('subject = ?');
        args.push(o.subject);
      }
      if (o.favorite) where.push('favorite = 1');
      const w = where.join(' AND ');
      const total = (db.prepare(`SELECT COUNT(*) AS n FROM history WHERE ${w}`).get(...args) as { n: number }).n;
      const rows = db.prepare(`SELECT id, created_at, favorite, result_json FROM history WHERE ${w} ORDER BY created_at DESC LIMIT ? OFFSET ?`).all(...args, o.limit, o.offset) as Array<{ id: string; created_at: number; favorite: number; result_json: string }>;
      return { total, items: rows.map((r) => ({ id: r.id, createdAt: iso(r.created_at), favorite: r.favorite === 1, result: JSON.parse(r.result_json) as SolveResult })) };
    },
    get(userId: string, id: string): HistoryItem | undefined {
      const r = db.prepare('SELECT id, created_at, favorite, result_json FROM history WHERE user_id = ? AND id = ?').get(userId, id) as { id: string; created_at: number; favorite: number; result_json: string } | undefined;
      return r ? { id: r.id, createdAt: iso(r.created_at), favorite: r.favorite === 1, result: JSON.parse(r.result_json) as SolveResult } : undefined;
    },
    setFavorite: (userId: string, id: string, fav: boolean): number => Number(db.prepare('UPDATE history SET favorite = ? WHERE user_id = ? AND id = ?').run(fav ? 1 : 0, userId, id).changes),
    delete: (userId: string, id: string): number => Number(db.prepare('DELETE FROM history WHERE user_id = ? AND id = ?').run(userId, id).changes),
    clear: (userId: string, keepFavorites: boolean): number => Number(db.prepare(`DELETE FROM history WHERE user_id = ?${keepFavorites ? ' AND favorite = 0' : ''}`).run(userId).changes),
    stats(userId: string): { count: number; bytes: number } {
      const r = db.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(result_json)), 0) AS b FROM history WHERE user_id = ?').get(userId) as { n: number; b: number };
      return { count: r.n, bytes: r.b };
    },
    /** Keeps the newest `keep` non-favorite items. */
    prune: (userId: string, keep: number): number =>
      Number(db.prepare('DELETE FROM history WHERE user_id = ? AND favorite = 0 AND id NOT IN (SELECT id FROM history WHERE user_id = ? AND favorite = 0 ORDER BY created_at DESC LIMIT ?)').run(userId, userId, keep).changes),
    all: (userId: string): HistoryItem[] => history.list(userId, { limit: 100000, offset: 0 }).items,
  };

  const favorites = {
    add: (userId: string, kind: string, refId: string): void => void db.prepare('INSERT OR IGNORE INTO favorites (user_id, kind, ref_id, created_at) VALUES (?, ?, ?, ?)').run(userId, kind, refId, Date.now()),
    remove: (userId: string, kind: string, refId: string): number => Number(db.prepare('DELETE FROM favorites WHERE user_id = ? AND kind = ? AND ref_id = ?').run(userId, kind, refId).changes),
    list: (userId: string, kind?: string): Array<{ kind: string; refId: string; createdAt: string }> =>
      (db.prepare(`SELECT kind, ref_id, created_at FROM favorites WHERE user_id = ?${kind ? ' AND kind = ?' : ''} ORDER BY created_at DESC LIMIT 500`).all(...(kind ? [userId, kind] : [userId])) as Array<{ kind: string; ref_id: string; created_at: number }>).map((r) => ({ kind: r.kind, refId: r.ref_id, createdAt: iso(r.created_at) })),
    clear: (userId: string): void => void db.prepare('DELETE FROM favorites WHERE user_id = ?').run(userId),
  };

  const toMatch = (r: ExerciseRow, match: 'exact' | 'similar', score: number): ExerciseMatch => ({ id: r.id, textbookId: r.textbook_id, number: r.number_raw, text: r.text, source: r.source, verified: r.verified === 1, confirmations: r.confirmations, match, score: Math.round(score * 100) / 100 });

  const exercises = {
    /** Stores a task text for a textbook number; the same text from another voter raises the confirmation count. */
    upsert(i: { textbookId: string; number: string; subject: SubjectId; grade: number | null; text: string; source: 'user' | 'ocr' | 'import'; verified?: boolean; voter: string }): { exercise: ExerciseMatch; created: boolean } {
      const numberNorm = normalizeExerciseNumber(i.number);
      const textNorm = canonicalTask(i.text);
      const hash = sha(textNorm);
      return tx(db, () => {
        const found = db.prepare('SELECT * FROM exercises WHERE textbook_id = ? AND number_norm = ? AND text_hash = ?').get(i.textbookId, numberNorm, hash) as unknown as ExerciseRow | undefined;
        const now = Date.now();
        if (found) {
          const voted = db.prepare('INSERT OR IGNORE INTO exercise_votes (exercise_id, voter) VALUES (?, ?)').run(found.id, i.voter);
          if (Number(voted.changes) > 0) db.prepare('UPDATE exercises SET confirmations = confirmations + 1, updated_at = ? WHERE id = ?').run(now, found.id);
          if (i.verified) db.prepare('UPDATE exercises SET verified = 1 WHERE id = ?').run(found.id);
          const row = db.prepare('SELECT * FROM exercises WHERE id = ?').get(found.id) as unknown as ExerciseRow;
          return { exercise: toMatch(row, 'exact', 1), created: false };
        }
        const id = randomUUID();
        db.prepare('INSERT INTO exercises (id, textbook_id, number_norm, number_raw, subject, grade, text, text_norm, text_hash, source, verified, confirmations, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)').run(
          id, i.textbookId, numberNorm, i.number.slice(0, 24), i.subject, i.grade, i.text, textNorm, hash, i.source, i.verified ? 1 : 0, now, now,
        );
        db.prepare('INSERT INTO exercise_votes (exercise_id, voter) VALUES (?, ?)').run(id, i.voter);
        return { exercise: toMatch(db.prepare('SELECT * FROM exercises WHERE id = ?').get(id) as unknown as ExerciseRow, 'exact', 1), created: true };
      });
    },
    byNumber(textbookId: string, number: string): ExerciseMatch[] {
      const rows = db.prepare('SELECT * FROM exercises WHERE textbook_id = ? AND number_norm = ? ORDER BY verified DESC, confirmations DESC, updated_at DESC LIMIT 5').all(textbookId, normalizeExerciseNumber(number)) as unknown as ExerciseRow[];
      return rows.map((r) => toMatch(r, 'exact', 1));
    },
    listForTextbook(textbookId: string, limit: number, offset: number): { items: ExerciseMatch[]; total: number } {
      const total = (db.prepare('SELECT COUNT(*) AS n FROM exercises WHERE textbook_id = ?').get(textbookId) as { n: number }).n;
      const rows = db.prepare('SELECT * FROM exercises WHERE textbook_id = ? ORDER BY CAST(number_norm AS INTEGER), number_norm, confirmations DESC LIMIT ? OFFSET ?').all(textbookId, limit, offset) as unknown as ExerciseRow[];
      return { total, items: rows.map((r) => toMatch(r, 'exact', 1)) };
    },
    countsByTextbook(): Map<string, number> {
      const rows = db.prepare('SELECT textbook_id, COUNT(*) AS n FROM exercises GROUP BY textbook_id').all() as Array<{ textbook_id: string; n: number }>;
      return new Map(rows.map((r) => [r.textbook_id, r.n]));
    },
    /** Similar tasks (never "exact"): FTS candidates re-scored by text similarity. */
    similar(text: string, subject: SubjectId, opts: { exclude?: string[]; limit?: number; minScore?: number } = {}): ExerciseMatch[] {
      const tokens = [...new Set(tokenize(text).filter((t) => t.length >= 3))].slice(0, 14);
      if (tokens.length === 0) return [];
      const q = tokens.map((t) => `"${t.replace(/"/g, '')}"`).join(' OR ');
      let rows: ExerciseRow[] = [];
      try {
        rows = db.prepare('SELECT e.* FROM exercises_fts f JOIN exercises e ON e.rowid = f.rowid WHERE exercises_fts MATCH ? AND e.subject = ? ORDER BY bm25(exercises_fts) LIMIT 40').all(q, subject) as unknown as ExerciseRow[];
      } catch {
        return [];
      }
      const min = opts.minScore ?? 0.45;
      return rows
        .filter((r) => !opts.exclude?.includes(r.id))
        .map((r) => ({ r, s: similarity(text, r.text) }))
        .filter((x) => x.s >= min)
        .sort((a, b) => b.s - a.s || b.r.confirmations - a.r.confirmations)
        .slice(0, opts.limit ?? 5)
        .map((x) => toMatch(x.r, 'similar', x.s));
    },
  };

  /** Totals that outlive the daily usage rows (those are purged after a few days). */
  const counters = {
    inc: (key: string, by = 1): void => void db.prepare('INSERT INTO counters (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = value + excluded.value').run(key, by),
    get: (key: string): number => (db.prepare('SELECT value FROM counters WHERE key = ?').get(key) as { value: number } | undefined)?.value ?? 0,
  };

  const usage = {
    increment(owner: string, kind: string, day: string): number {
      db.prepare('INSERT INTO usage_daily (day, owner, kind, count) VALUES (?, ?, ?, 1) ON CONFLICT(day, owner, kind) DO UPDATE SET count = count + 1').run(day, owner, kind);
      counters.inc(`usage:${kind}`);
      return usage.get(owner, kind, day);
    },
    get: (owner: string, kind: string, day: string): number => (db.prepare('SELECT count FROM usage_daily WHERE day = ? AND owner = ? AND kind = ?').get(day, owner, kind) as { count: number } | undefined)?.count ?? 0,
    /** Paid model calls of one day, all people together (solve + photo reading). */
    dayTotal: (day: string): number => (db.prepare("SELECT COALESCE(SUM(count), 0) AS n FROM usage_daily WHERE day = ? AND kind IN ('solve', 'ocr')").get(day) as { n: number }).n,
    purgeBefore: (day: string): void => void db.prepare('DELETE FROM usage_daily WHERE day < ?').run(day),
  };

  const meta = {
    get: (key: string): string | undefined => (db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined)?.value,
    set: (key: string, value: string): void => void db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value),
  };

  // ── the owner: one row, one key; own sessions ────────────────────────────
  const owner = {
    get: (): OwnerRow | undefined => db.prepare('SELECT key_salt, key_hash, key_params, key_source, created_at, rotated_at FROM owner WHERE id = 1').get() as OwnerRow | undefined,
    /** Creates the owner or replaces the key of the existing one. There can never be a second row (id = 1 is the only allowed value). */
    setKey(salt: Uint8Array, hash: Uint8Array, params: string, source: 'env' | 'panel', now = Date.now()): void {
      db.prepare(
        `INSERT INTO owner (id, key_salt, key_hash, key_params, key_source, created_at, rotated_at) VALUES (1, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET key_salt = excluded.key_salt, key_hash = excluded.key_hash, key_params = excluded.key_params, key_source = excluded.key_source, rotated_at = excluded.rotated_at`,
      ).run(salt, hash, params, source, now, now);
    },
    sessions: {
      create: (idHash: string, expiresAt: number, userAgent: string, ipHash: string, now = Date.now()): void =>
        void db.prepare('INSERT INTO owner_sessions (id, created_at, last_seen_at, expires_at, user_agent, ip_hash) VALUES (?, ?, ?, ?, ?, ?)').run(idHash, now, now, expiresAt, userAgent.slice(0, 200), ipHash),
      get: (idHash: string): { createdAt: number; lastSeenAt: number; expiresAt: number } | undefined => {
        const r = db.prepare('SELECT created_at, last_seen_at, expires_at FROM owner_sessions WHERE id = ?').get(idHash) as { created_at: number; last_seen_at: number; expires_at: number } | undefined;
        return r ? { createdAt: r.created_at, lastSeenAt: r.last_seen_at, expiresAt: r.expires_at } : undefined;
      },
      touch: (idHash: string, now = Date.now()): void => void db.prepare('UPDATE owner_sessions SET last_seen_at = ? WHERE id = ?').run(now, idHash),
      delete: (idHash: string): void => void db.prepare('DELETE FROM owner_sessions WHERE id = ?').run(idHash),
      deleteOthers: (keepId: string): number => Number(db.prepare('DELETE FROM owner_sessions WHERE id != ?').run(keepId).changes),
      deleteAll: (): number => Number(db.prepare('DELETE FROM owner_sessions').run().changes),
      count: (now = Date.now()): number => (db.prepare('SELECT COUNT(*) AS n FROM owner_sessions WHERE expires_at > ?').get(now) as { n: number }).n,
      purge: (now: number, idleMs: number): number => Number(db.prepare('DELETE FROM owner_sessions WHERE expires_at <= ? OR last_seen_at <= ?').run(now, now - idleMs).changes),
    },
  };

  // ── access keys: only the hash is stored ─────────────────────────────────
  const keyRow = (r: Record<string, unknown>): AccessKeyRow => ({
    id: String(r.id), hint: String(r.hint), label: (r.label as string | null) ?? null, created_at: Number(r.created_at), expires_at: (r.expires_at as number | null) ?? null,
    max_activations: Number(r.max_activations), activations: Number(r.activations), revoked_at: (r.revoked_at as number | null) ?? null, status: r.status as AccessKeyStatus,
  });
  const KEY_COLS = `id, hint, label, created_at, expires_at, max_activations, activations, revoked_at`;

  /** The activation itself; the caller provides the transaction. */
  function redeemNow(keyHash: string, userId: string, now: number): { ok: true; key: AccessKeyRow } | { ok: false; reason: RedeemFail } {
    const r = db.prepare(`SELECT ${KEY_COLS}, ${KEY_STATUS_SQL} AS status FROM access_keys WHERE key_hash = ?`).get(now, keyHash) as Record<string, unknown> | undefined;
    if (!r) return { ok: false, reason: 'unknown' };
    const k = keyRow(r);
    if (k.status === 'revoked') return { ok: false, reason: 'revoked' };
    const already = db.prepare('SELECT 1 AS x FROM key_activations WHERE key_id = ? AND user_id = ?').get(k.id, userId);
    if (already) return { ok: false, reason: 'again' };
    if (k.status === 'expired') return { ok: false, reason: 'expired' };
    if (k.status === 'used') return { ok: false, reason: 'used' };
    db.prepare('INSERT INTO key_activations (key_id, user_id, activated_at) VALUES (?, ?, ?)').run(k.id, userId, now);
    db.prepare('UPDATE access_keys SET activations = activations + 1 WHERE id = ?').run(k.id);
    return { ok: true, key: { ...k, activations: k.activations + 1 } };
  }

  const keys = {
    insert(k: { keyHash: string; hint: string; label: string | null; expiresAt: number | null; maxActivations: number }, now = Date.now()): AccessKeyRow {
      const id = randomUUID();
      db.prepare('INSERT INTO access_keys (id, key_hash, hint, label, created_at, expires_at, max_activations) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, k.keyHash, k.hint, k.label, now, k.expiresAt, k.maxActivations);
      return keys.byId(id, now) as AccessKeyRow;
    },
    byId: (id: string, now = Date.now()): AccessKeyRow | undefined => {
      const r = db.prepare(`SELECT ${KEY_COLS}, ${KEY_STATUS_SQL} AS status FROM access_keys WHERE id = ?`).get(now, id) as Record<string, unknown> | undefined;
      return r ? keyRow(r) : undefined;
    },
    list(o: { status?: AccessKeyStatus; limit: number; offset: number }, now = Date.now()): { items: AccessKeyRow[]; total: number } {
      const where = o.status ? `WHERE ${KEY_STATUS_SQL} = ?` : '';
      const args: Array<string | number> = o.status ? [now, o.status] : [];
      const total = (db.prepare(`SELECT COUNT(*) AS n FROM access_keys ${where}`).get(...args) as { n: number }).n;
      const rows = db.prepare(`SELECT ${KEY_COLS}, ${KEY_STATUS_SQL} AS status FROM access_keys ${where} ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?`).all(now, ...args, o.limit, o.offset) as Array<Record<string, unknown>>;
      return { items: rows.map(keyRow), total };
    },
    /** Returns false when the key does not exist or was revoked before. */
    revoke(id: string, now = Date.now()): boolean {
      return Number(db.prepare('UPDATE access_keys SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').run(now, id).changes) > 0;
    },
    activations(keyId: string): Array<{ userId: string; login: string; activatedAt: number }> {
      return (db.prepare('SELECT a.user_id, u.login, a.activated_at FROM key_activations a JOIN users u ON u.id = a.user_id WHERE a.key_id = ? ORDER BY a.activated_at DESC LIMIT 500').all(keyId) as Array<{ user_id: string; login: string; activated_at: number }>)
        .map((r) => ({ userId: r.user_id, login: r.login, activatedAt: r.activated_at }));
    },
    /**
     * Activates a key for a user in one transaction, so that two people cannot both take the last activation:
     * the check and the counter change happen under the same write lock.
     */
    redeem: (keyHash: string, userId: string, now = Date.now()): { ok: true; key: AccessKeyRow } | { ok: false; reason: RedeemFail } => tx(db, () => redeemNow(keyHash, userId, now)),
    /** The access a user has through keys: a key that is revoked or expired gives nothing. `until` null = without an end. */
    grantFor(userId: string, now = Date.now()): { active: boolean; until: number | null; keys: number } {
      const r = db.prepare(
        `SELECT COUNT(*) AS n, MAX(CASE WHEN k.expires_at IS NULL THEN 1 ELSE 0 END) AS forever, MAX(k.expires_at) AS until
         FROM key_activations a JOIN access_keys k ON k.id = a.key_id
         WHERE a.user_id = ? AND k.revoked_at IS NULL AND (k.expires_at IS NULL OR k.expires_at > ?)`,
      ).get(userId, now) as { n: number; forever: number | null; until: number | null };
      return { active: r.n > 0, until: r.n === 0 || r.forever === 1 ? null : r.until, keys: r.n };
    },
    stats(now = Date.now()): { created: number; used: number; active: number; revoked: number; expired: number } {
      const r = db.prepare(`SELECT COUNT(*) AS created, COALESCE(SUM(activations > 0), 0) AS used, COALESCE(SUM(${KEY_STATUS_SQL} = 'active'), 0) AS active, COALESCE(SUM(revoked_at IS NOT NULL), 0) AS revoked, COALESCE(SUM(${KEY_STATUS_SQL} = 'expired'), 0) AS expired FROM access_keys`).get(now, now) as { created: number; used: number; active: number; revoked: number; expired: number };
      return r;
    },
  };

  // ── journal of the owner's actions and of failures ───────────────────────
  const admin = {
    log(action: string, target: string | null, detail: string | null, ipHash: string | null, now = Date.now()): void {
      db.prepare('INSERT INTO admin_log (at, action, target, detail, ip_hash) VALUES (?, ?, ?, ?, ?)').run(now, action.slice(0, 40), target?.slice(0, 80) ?? null, detail?.slice(0, 300) ?? null, ipHash);
    },
    list(limit: number, offset: number): { items: Array<{ id: number; at: number; action: string; target: string | null; detail: string | null }>; total: number } {
      const total = (db.prepare('SELECT COUNT(*) AS n FROM admin_log').get() as { n: number }).n;
      const rows = db.prepare('SELECT id, at, action, target, detail FROM admin_log ORDER BY id DESC LIMIT ? OFFSET ?').all(limit, offset) as Array<{ id: number; at: number; action: string; target: string | null; detail: string | null }>;
      return { items: rows, total };
    },
    prune: (keep: number): void => void db.prepare('DELETE FROM admin_log WHERE id <= (SELECT MAX(id) FROM admin_log) - ?').run(keep),
    countSince: (action: string, since: number): number => (db.prepare('SELECT COUNT(*) AS n FROM admin_log WHERE action = ? AND at >= ?').get(action, since) as { n: number }).n,
  };

  let lastNoted = { key: '', at: 0 };
  const errors = {
    record(area: string, code: string, message: string, detail: string | null = null, now = Date.now()): void {
      db.prepare('INSERT INTO error_log (at, area, code, message, detail) VALUES (?, ?, ?, ?, ?)').run(now, area.slice(0, 20), code.slice(0, 40), message.slice(0, 200), detail?.slice(0, 200) ?? null);
    },
    /** For code that reports a failure: never throws, and the same failure twice within five seconds is written once. */
    note(area: string, code: string, message: string, detail: string | null = null, now = Date.now()): void {
      const key = `${area}|${code}|${message}|${detail ?? ''}`;
      if (lastNoted.key === key && now - lastNoted.at < 5000) return;
      lastNoted = { key, at: now };
      try {
        errors.record(area, code, message, detail, now);
      } catch {
        /* the journal must never break what it reports on */
      }
    },
    recent: (limit: number): Array<{ id: number; at: number; area: string; code: string; message: string; detail: string | null }> =>
      db.prepare('SELECT id, at, area, code, message, detail FROM error_log ORDER BY id DESC LIMIT ?').all(limit) as Array<{ id: number; at: number; area: string; code: string; message: string; detail: string | null }>,
    prune: (keep: number): void => void db.prepare('DELETE FROM error_log WHERE id <= (SELECT MAX(id) FROM error_log) - ?').run(keep),
    countSince: (since: number): number => (db.prepare('SELECT COUNT(*) AS n FROM error_log WHERE at >= ?').get(since) as { n: number }).n,
  };

  const system = {
    /** A cheap real query: whether the database answers and how fast. */
    ping(): { ok: boolean; ms: number; journal: string; users: number } {
      const t0 = performance.now();
      try {
        const j = db.prepare('PRAGMA journal_mode').get() as { journal_mode: string };
        const n = (db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
        return { ok: true, ms: Math.round((performance.now() - t0) * 100) / 100, journal: j.journal_mode, users: n };
      } catch {
        return { ok: false, ms: Math.round((performance.now() - t0) * 100) / 100, journal: 'unknown', users: 0 };
      }
    },
  };

  return { users, sessions, history, favorites, exercises, usage, meta, counters, owner, keys, admin, errors, system };
}

export type Repos = ReturnType<typeof createRepos>;
