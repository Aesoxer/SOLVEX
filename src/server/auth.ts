import { createHash, randomBytes, scrypt, scryptSync, timingSafeEqual } from 'node:crypto';

export const SESSION_COOKIE = 'sx_session';
const KEYLEN = 64;
const COST = { N: 16384, r: 8, p: 1 };
const PARAMS_ID = `scrypt:${COST.N}:${COST.r}:${COST.p}`;

function derive(password: string, salt: Uint8Array, cost = COST): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password.normalize('NFKC'), salt, KEYLEN, { ...cost, maxmem: 64 * 1024 * 1024 }, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

export async function hashPassword(password: string): Promise<{ salt: Buffer; hash: Buffer; params: string }> {
  const salt = randomBytes(16);
  return { salt, hash: await derive(password, salt), params: PARAMS_ID };
}

/** The same hash, computed at once: only for the start of the server (the owner's key), never for a request. */
export function hashPasswordSync(password: string): { salt: Buffer; hash: Buffer; params: string } {
  const salt = randomBytes(16);
  return { salt, hash: scryptSync(password.normalize('NFKC'), salt, KEYLEN, { ...COST, maxmem: 64 * 1024 * 1024 }), params: PARAMS_ID };
}
export function verifyPasswordSync(password: string, salt: Uint8Array, hash: Uint8Array, params: string): boolean {
  const got = scryptSync(password.normalize('NFKC'), salt, KEYLEN, { ...costFrom(params), maxmem: 64 * 1024 * 1024 });
  return got.length === hash.length && timingSafeEqual(got, Buffer.from(hash));
}

function costFrom(params: string): typeof COST {
  const m = /^scrypt:(\d+):(\d+):(\d+)$/.exec(params);
  return m ? { N: Number(m[1]), r: Number(m[2]), p: Number(m[3]) } : COST;
}

export async function verifyPassword(password: string, salt: Uint8Array, hash: Uint8Array, params: string): Promise<boolean> {
  const got = await derive(password, salt, costFrom(params));
  return got.length === hash.length && timingSafeEqual(got, Buffer.from(hash));
}

/** Burns the same CPU time as a real check, so that unknown logins cannot be told apart by timing. */
const DUMMY_SALT = randomBytes(16);
const DUMMY_HASH = randomBytes(KEYLEN);
export async function verifyDummy(password: string): Promise<false> {
  await verifyPassword(password, DUMMY_SALT, DUMMY_HASH, PARAMS_ID);
  return false;
}

export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');
export function newSessionToken(): { token: string; idHash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, idHash: hashToken(token) };
}

const COMMON = new Set(['12345678', '123456789', '1234567890', 'password', 'password1', 'qwerty123', 'qwertyui', 'qwertyuiop', '11111111', '1q2w3e4r', 'iloveyou', 'abc12345', 'йцукенгшщ', '88888888', '00000000']);

/** Returns a message when the password is unacceptable. Length (≥ 8) is checked by the request schema. */
export function passwordProblem(password: string, login: string): string | null {
  const p = password.toLowerCase();
  if (COMMON.has(p)) return 'Слишком простой пароль, придумайте другой';
  if (p === login.toLowerCase() || p.includes(login.toLowerCase()) && login.length >= 5) return 'Пароль не должен содержать логин';
  if (/^(.)\1+$/.test(password)) return 'Пароль не должен состоять из одного повторяющегося символа';
  return null;
}
