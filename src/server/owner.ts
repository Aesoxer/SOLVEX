/**
 * The Owner: the one person who runs the service. Not an account with a password but a key.
 *
 * - There is exactly one owner: the table has one row (id = 1 is the only value its CHECK allows).
 * - The first key comes from the server's environment (OWNER_KEY). Only a hash (scrypt) is stored. After the owner has rotated
 *   the key in the panel, the environment is ignored (OWNER_KEY_FORCE=true puts the environment key back: the way out when the key is lost).
 * - The owner signs in with the key and gets a cookie of their own (HttpOnly, SameSite=Strict, valid for /api/owner only, never sent
 *   with ordinary requests). Its value is a random token; the server keeps only its hash, an absolute and an idle lifetime.
 * - Whether a request comes from the owner is decided here, on the server, from that cookie. Nothing the page sends can change it.
 *
 * Access keys (what the owner hands out) live in the same file: random, only a hash is stored, shown once at creation.
 */
import { createHash, randomBytes } from 'node:crypto';
import { hashPassword, hashPasswordSync, hashToken, newSessionToken, verifyDummy, verifyPassword, verifyPasswordSync } from './auth.ts';
import type { OwnerAccountState, OwnerPanelHint } from '../shared/owner.ts';
import type { Config } from './config.ts';
import type { RateLimiter } from './http.ts';
import type { Logger } from './logger.ts';
import type { Repos } from './repo.ts';

/** The owner session's cookie goes to the owner's API only and never rides along with a link from another site. */
export const OWNER_COOKIE_OPTS = { path: '/api/owner', sameSite: 'Strict' } as const;
export const OWNER_COOKIE = 'sx_owner';
export const OWNER_KEY_MIN = 16;

/** A message when the key is unacceptable for the owner, otherwise null. The key itself never appears in a message. */
export function ownerKeyProblem(key: string): string | null {
  if (key.length < OWNER_KEY_MIN) return `Ключ владельца должен быть не короче ${OWNER_KEY_MIN} символов`;
  if (key.length > 200) return 'Ключ владельца слишком длинный (до 200 символов)';
  if (new Set(key).size < 6) return 'В ключе слишком мало разных символов';
  return null;
}

// Crockford's base32: no I, L, O, U, so a key read from a screen and typed on a phone survives O/0 and I/1 mix-ups.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const randomChars = (n: number): string => Array.from(randomBytes(n), (b) => ALPHABET[b & 31]).join('');
const chunks = (s: string, size: number): string[] => s.match(new RegExp(`.{1,${size}}`, 'g')) ?? [];

/** A fresh owner key (160 bits) for the rotation in the panel: shown once. */
export const generateOwnerKey = (): string => `OWN-${chunks(randomChars(32), 8).join('-')}`;

/** A fresh access key: SVX- and five groups of four characters, 100 bits. */
export const generateAccessKey = (): string => `SVX-${chunks(randomChars(20), 4).join('-')}`;

/**
 * The 20 characters of an access key however it was typed (lower case, spaces, a missing prefix, O for 0, I or L for 1),
 * or null when the text cannot be a key.
 */
export function normalizeAccessKey(input: string): string | null {
  let t = input.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (t.length === 23 && t.startsWith('SVX')) t = t.slice(3);
  return t.length === 20 && [...t].every((ch) => ALPHABET.includes(ch)) ? t : null;
}

/**
 * Hash for lookup. An access key is 100 random bits, so a fast hash is enough (there is nothing to guess and no dictionary to
 * precompute): the same reasoning as for the session tokens. A slow hash would only make every lookup slow.
 */
export const hashAccessKey = (normalized: string): string => createHash('sha256').update(`solvex-access-key:v1:${normalized}`).digest('hex');
/** The first group: enough for the owner to tell keys apart in the list, not enough to use a key. */
export const accessKeyHint = (normalized: string): string => normalized.slice(0, 4);

/** Wrong owner keys: so many per address and so many for the whole server in a window, wherever a key is tried. */
export const OWNER_GUESS = { ipMax: 5, ipWindowMs: 15 * 60_000, allMax: 60, allWindowMs: 3600_000 } as const;

/**
 * The counters of wrong owner keys. The sign-in, the check of the current key and the registration of the reserved login all
 * share them, so none of those doors is a looser way to guess the key than the others.
 */
export function ownerGuessGuard(limiter: RateLimiter): { wait(ipHash: string): number; record(ipHash: string): void } {
  return {
    wait: (ipHash) => Math.max(limiter.exceeded(`ownerfail:ip:${ipHash}`, OWNER_GUESS.ipMax, OWNER_GUESS.ipWindowMs), limiter.exceeded('ownerfail:all', OWNER_GUESS.allMax, OWNER_GUESS.allWindowMs)),
    record(ipHash) {
      limiter.record(`ownerfail:ip:${ipHash}`);
      limiter.record('ownerfail:all');
    },
  };
}

export interface OwnerService {
  /** an owner exists (a key was set from the environment or in the panel) */
  enabled(): boolean;
  /** The account this panel is tied to (OWNER_LOGIN), or '' when the key alone decides. */
  boundLogin(): string;
  /** Is this account allowed to use the panel at all (the right one, or any when no account is required)? */
  accountOk(login: string | null): boolean;
  accountState(login: string | null): OwnerAccountState;
  /** What the account is told about the panel: only the owner's own account hears anything. */
  panelHint(login: string): OwnerPanelHint | null;
  /** May this login be created by an ordinary registration? The reserved login needs the owner's key. */
  isReserved(login: string): boolean;
  /** Takes as long for a wrong key and for "no owner", so the answer does not give the difference away. */
  verifyKey(key: string): Promise<boolean>;
  startSession(info: { ipHash: string; userAgent: string }): { token: string; expiresAt: number };
  /** The session of this cookie value when it is valid (not expired, not idle too long). It also counts as activity. */
  session(token: string | undefined): { id: string; expiresAt: number } | null;
  endSession(id: string): void;
  /** Sets a new key; every other session ends, the given one stays. */
  rotate(newKey: string, keepSession: string | null): Promise<void>;
  sessionCount(): number;
  /** removes the sessions that have expired */
  purge(): void;
}

export function createOwnerService(deps: { config: Config; repos: Repos; log: Logger; now?: () => number }): OwnerService {
  const { config, repos, log } = deps;
  const clock = deps.now ?? (() => Date.now());

  function bootstrap(): void {
    if (config.owner.loginInvalid) log.error('owner: OWNER_LOGIN is not a valid login (3–32 characters: a-z, 0-9, _ . -); it is ignored, the key alone opens the panel');
    const key = config.owner.key;
    const row = repos.owner.get();
    if (!key) {
      if (!row) log.info('owner: OWNER_KEY is not set, the owner panel is switched off');
      return;
    }
    const problem = ownerKeyProblem(key);
    if (problem) {
      log.error(`owner: OWNER_KEY is not accepted (${problem}); the owner was not changed`);
      return;
    }
    if (!row) {
      const h = hashPasswordSync(key);
      repos.owner.setKey(h.salt, h.hash, h.params, 'env', clock());
      repos.admin.log('owner.create', null, 'ключ из переменной окружения', null, clock());
      log.info('owner: created from OWNER_KEY');
      return;
    }
    if (verifyPasswordSync(key, row.key_salt, row.key_hash, row.key_params)) return;
    if (row.key_source === 'env' || config.owner.force) {
      const h = hashPasswordSync(key);
      repos.owner.setKey(h.salt, h.hash, h.params, 'env', clock());
      repos.owner.sessions.deleteAll();
      repos.admin.log('owner.key.env', null, config.owner.force ? 'ключ возвращён из окружения (OWNER_KEY_FORCE)' : 'ключ обновлён из окружения', null, clock());
      log.warn('owner: the key was replaced by the value of OWNER_KEY; all owner sessions ended');
    } else {
      log.warn('owner: OWNER_KEY differs from the key set in the panel and is ignored (OWNER_KEY_FORCE=true takes it back)');
    }
  }
  bootstrap();

  const bound = (): string => config.owner.login;
  const enabled = (): boolean => repos.owner.get() !== undefined;
  return {
    enabled,
    boundLogin: bound,
    accountOk: (login) => bound() === '' || login === bound(),
    accountState: (login) => (bound() === '' || login === bound() ? 'ok' : login === null ? 'none' : 'wrong'),
    panelHint: (login) => (bound() !== '' && login === bound() ? (enabled() ? 'ready' : 'no_key') : null),
    isReserved: (login) => bound() !== '' && login === bound(),
    async verifyKey(key) {
      const row = repos.owner.get();
      if (!row || key.length === 0 || key.length > 200) {
        await verifyDummy(key.slice(0, 200));
        return false;
      }
      return verifyPassword(key, row.key_salt, row.key_hash, row.key_params);
    },
    startSession({ ipHash, userAgent }) {
      const { token, idHash } = newSessionToken();
      const now = clock();
      const expiresAt = now + config.owner.sessionHours * 3600_000;
      repos.owner.sessions.create(idHash, expiresAt, userAgent, ipHash, now);
      return { token, expiresAt };
    },
    session(token) {
      if (!token || token.length > 128) return null;
      const id = hashToken(token);
      const s = repos.owner.sessions.get(id);
      if (!s) return null;
      const now = clock();
      if (s.expiresAt <= now || now - s.lastSeenAt > config.owner.idleMinutes * 60_000) {
        repos.owner.sessions.delete(id);
        return null;
      }
      if (now - s.lastSeenAt > 30_000) repos.owner.sessions.touch(id, now);
      return { id, expiresAt: s.expiresAt };
    },
    endSession: (id) => repos.owner.sessions.delete(id),
    async rotate(newKey, keepSession) {
      const problem = ownerKeyProblem(newKey);
      if (problem) throw new Error(problem);
      const h = await hashPassword(newKey);
      repos.owner.setKey(h.salt, h.hash, h.params, 'panel', clock());
      if (keepSession) repos.owner.sessions.deleteOthers(keepSession);
      else repos.owner.sessions.deleteAll();
    },
    sessionCount: () => repos.owner.sessions.count(clock()),
    purge: () => void repos.owner.sessions.purge(clock(), config.owner.idleMinutes * 60_000),
  };
}
