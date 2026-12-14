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
    touch: (idHash: string, now = Date.now()): void => void db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(now, idHash),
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

  const usage = {
    increment(owner: string, kind: string, day: string): number {
      db.prepare('INSERT INTO usage_daily (day, owner, kind, count) VALUES (?, ?, ?, 1) ON CONFLICT(day, owner, kind) DO UPDATE SET count = count + 1').run(day, owner, kind);
      return usage.get(owner, kind, day);
    },
    get: (owner: string, kind: string, day: string): number => (db.prepare('SELECT count FROM usage_daily WHERE day = ? AND owner = ? AND kind = ?').get(day, owner, kind) as { count: number } | undefined)?.count ?? 0,
    purgeBefore: (day: string): void => void db.prepare('DELETE FROM usage_daily WHERE day < ?').run(day),
  };

  const meta = {
    get: (key: string): string | undefined => (db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined)?.value,
    set: (key: string, value: string): void => void db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value),
  };

  return { users, sessions, history, favorites, exercises, usage, meta };
}

export type Repos = ReturnType<typeof createRepos>;
