/**
 * SQLite storage (node:sqlite, FTS5). All SQL lives in this file and repo.ts, so the data layer can be moved to
 * PostgreSQL by re-implementing the repository functions: nothing else in the server touches SQL.
 */
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const MIGRATIONS: string[] = [
  `
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    login TEXT NOT NULL UNIQUE,
    display_name TEXT,
    pass_salt BLOB NOT NULL,
    pass_hash BLOB NOT NULL,
    pass_params TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    settings_json TEXT,
    settings_updated_at INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    user_agent TEXT NOT NULL DEFAULT '',
    ip_hash TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX sessions_user ON sessions(user_id);
  CREATE TABLE history (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    favorite INTEGER NOT NULL DEFAULT 0,
    subject TEXT NOT NULL,
    textbook_id TEXT,
    preview TEXT NOT NULL,
    result_json TEXT NOT NULL
  );
  CREATE INDEX history_user_time ON history(user_id, created_at DESC);
  CREATE TABLE favorites (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    ref_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, kind, ref_id)
  );
  CREATE TABLE exercises (
    id TEXT PRIMARY KEY,
    textbook_id TEXT NOT NULL,
    number_norm TEXT NOT NULL,
    number_raw TEXT NOT NULL,
    subject TEXT NOT NULL,
    grade INTEGER,
    text TEXT NOT NULL,
    text_norm TEXT NOT NULL,
    text_hash TEXT NOT NULL,
    source TEXT NOT NULL,
    verified INTEGER NOT NULL DEFAULT 0,
    confirmations INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (textbook_id, number_norm, text_hash)
  );
  CREATE INDEX exercises_lookup ON exercises(textbook_id, number_norm);
  CREATE INDEX exercises_subject ON exercises(subject);
  CREATE TABLE exercise_votes (
    exercise_id TEXT NOT NULL REFERENCES exercises(id) ON DELETE CASCADE,
    voter TEXT NOT NULL,
    PRIMARY KEY (exercise_id, voter)
  );
  CREATE VIRTUAL TABLE exercises_fts USING fts5(text_norm, content='exercises', content_rowid='rowid', tokenize='unicode61 remove_diacritics 2');
  CREATE TRIGGER exercises_ai AFTER INSERT ON exercises BEGIN
    INSERT INTO exercises_fts(rowid, text_norm) VALUES (new.rowid, new.text_norm);
  END;
  CREATE TRIGGER exercises_ad AFTER DELETE ON exercises BEGIN
    INSERT INTO exercises_fts(exercises_fts, rowid, text_norm) VALUES ('delete', old.rowid, old.text_norm);
  END;
  CREATE TRIGGER exercises_au AFTER UPDATE OF text_norm ON exercises BEGIN
    INSERT INTO exercises_fts(exercises_fts, rowid, text_norm) VALUES ('delete', old.rowid, old.text_norm);
    INSERT INTO exercises_fts(rowid, text_norm) VALUES (new.rowid, new.text_norm);
  END;
  CREATE TABLE usage_daily (
    day TEXT NOT NULL,
    owner TEXT NOT NULL,
    kind TEXT NOT NULL,
    count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, owner, kind)
  );
  `,
  // 2: the owner (one row, one key), access keys, blocking of users, the administrators' journal, errors, totals
  `
  ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'active';
  ALTER TABLE users ADD COLUMN blocked_at INTEGER;
  ALTER TABLE users ADD COLUMN last_seen_at INTEGER;
  UPDATE users SET last_seen_at = created_at WHERE last_seen_at IS NULL;
  CREATE INDEX users_created ON users(created_at DESC);
  CREATE TABLE owner (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    key_salt BLOB NOT NULL,
    key_hash BLOB NOT NULL,
    key_params TEXT NOT NULL,
    key_source TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    rotated_at INTEGER NOT NULL
  );
  CREATE TABLE owner_sessions (
    id TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    user_agent TEXT NOT NULL DEFAULT '',
    ip_hash TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE access_keys (
    id TEXT PRIMARY KEY,
    key_hash TEXT NOT NULL UNIQUE,
    hint TEXT NOT NULL,
    label TEXT,
    created_at INTEGER NOT NULL,
    expires_at INTEGER,
    max_activations INTEGER NOT NULL,
    activations INTEGER NOT NULL DEFAULT 0,
    revoked_at INTEGER
  );
  CREATE INDEX access_keys_created ON access_keys(created_at DESC);
  CREATE TABLE key_activations (
    key_id TEXT NOT NULL REFERENCES access_keys(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    activated_at INTEGER NOT NULL,
    PRIMARY KEY (key_id, user_id)
  );
  CREATE INDEX key_activations_user ON key_activations(user_id);
  CREATE TABLE admin_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at INTEGER NOT NULL,
    action TEXT NOT NULL,
    target TEXT,
    detail TEXT,
    ip_hash TEXT
  );
  CREATE TABLE error_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at INTEGER NOT NULL,
    area TEXT NOT NULL,
    code TEXT NOT NULL,
    message TEXT NOT NULL,
    detail TEXT
  );
  CREATE TABLE counters (
    key TEXT PRIMARY KEY,
    value INTEGER NOT NULL DEFAULT 0
  );
  `,
];

export type Db = DatabaseSync;

/** How many migrations this build knows. A copy of the database made by a newer build (a higher number) is not opened by an older one. */
export const SCHEMA_VERSION = MIGRATIONS.length;

export function openDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;');
  migrate(db);
  return db;
}

function migrate(db: Db): void {
  db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)');
  const row = db.prepare('SELECT MAX(version) AS v FROM schema_version').get() as { v: number | null };
  let current = row.v ?? 0;
  while (current < MIGRATIONS.length) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[current] as string);
      current++;
      db.prepare('INSERT INTO schema_version (version) VALUES (?)').run(current);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
}

export function tx<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
