import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/server/db.ts';
import { createRepos } from '../src/server/repo.ts';
import { hashPassword, hashToken, newSessionToken, passwordProblem, verifyDummy, verifyPassword } from '../src/server/auth.ts';
import type { SolveResult } from '../src/shared/types.ts';

const fakeResult = (id: string, text: string, subject: SolveResult['task']['subject'] = 'algebra'): SolveResult => ({
  id,
  createdAt: new Date().toISOString(),
  task: { text, subject, grade: 8, textbookId: null, exerciseNumber: null, origin: 'manual', category: 'computational' },
  answer: '4',
  variants: [{ id: 'v1', kind: 'detailed', title: 'Подробное решение', body: 'x = 4' }],
  provenance: { origin: 'local', provider: 'local', model: null, note: null },
  verification: { performed: true, method: 'local-solver', verdict: 'match', note: null },
  exactMatch: null,
  similar: [],
  externalLinks: [],
  warnings: [],
});

async function setup() {
  const db = openDb(':memory:');
  const repos = createRepos(db);
  const { salt, hash, params } = await hashPassword('correct horse battery');
  const user = repos.users.create('anna', 'Анна', salt, hash, params);
  return { db, repos, user };
}

test('passwords: scrypt verify, wrong password, dummy path, policy', async () => {
  const { salt, hash, params } = await hashPassword('Секретный-пароль-1');
  assert.equal(await verifyPassword('Секретный-пароль-1', salt, hash, params), true);
  assert.equal(await verifyPassword('секретный-пароль-1', salt, hash, params), false);
  assert.equal(await verifyDummy('anything'), false);
  assert.ok(passwordProblem('password1', 'anna'));
  assert.ok(passwordProblem('annasmith123', 'annasmith'));
  assert.equal(passwordProblem('Zebra-flower-91', 'anna'), null);
});

test('users: unique login and cascade delete', async () => {
  const { repos, user, db } = await setup();
  const { salt, hash, params } = await hashPassword('another password');
  assert.throws(() => repos.users.create('anna', null, salt, hash, params), /UNIQUE/);
  repos.history.insert(user.id, fakeResult('h1', 'x + 1 = 2'), false);
  repos.favorites.add(user.id, 'textbook', 'book-1');
  const t = newSessionToken();
  repos.sessions.create(t.idHash, user.id, Date.now() + 1000, 'UA', 'ip');
  repos.users.delete(user.id);
  for (const table of ['history', 'favorites', 'sessions']) {
    assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n, 0, table);
  }
});

test('sessions: valid, expired, list and revoke by public id', async () => {
  const { repos, user } = await setup();
  const a = newSessionToken();
  const b = newSessionToken();
  repos.sessions.create(a.idHash, user.id, Date.now() + 60_000, 'iPhone', 'h1');
  repos.sessions.create(b.idHash, user.id, Date.now() + 60_000, 'Windows', 'h2');
  assert.equal(repos.sessions.get(hashToken(a.token))?.user.login, 'anna');
  assert.equal(repos.sessions.get('nope'), undefined);
  const list = repos.sessions.list(user.id, a.idHash);
  assert.equal(list.length, 2);
  assert.equal(list.filter((s) => s.current).length, 1);
  const other = list.find((s) => !s.current);
  assert.equal(repos.sessions.deleteByPublicId(user.id, other?.id ?? ''), 1);
  assert.equal(repos.sessions.list(user.id, a.idHash).length, 1);
  repos.sessions.create('expired', user.id, Date.now() - 1, 'UA', 'x');
  assert.equal(repos.sessions.get('expired'), undefined);
});

test('history: list, search, favorites, prune keeps favorites', async () => {
  const { repos, user } = await setup();
  for (let i = 0; i < 6; i++) repos.history.insert(user.id, { ...fakeResult(`h${i}`, `Решите уравнение ${i}x = 8`), createdAt: new Date(2026, 0, 1, 10, i).toISOString() }, false);
  repos.history.insert(user.id, fakeResult('geo', 'Найдите площадь треугольника', 'geometry'), true);
  assert.equal(repos.history.list(user.id, { limit: 50, offset: 0 }).total, 7);
  assert.equal(repos.history.list(user.id, { q: 'треугольника', limit: 50, offset: 0 }).total, 1);
  assert.equal(repos.history.list(user.id, { subject: 'algebra', limit: 2, offset: 0 }).items.length, 2);
  assert.equal(repos.history.list(user.id, { favorite: true, limit: 50, offset: 0 }).total, 1);
  assert.equal(repos.history.list(user.id, { q: '100%', limit: 50, offset: 0 }).total, 0, 'LIKE wildcards are escaped');
  assert.equal(repos.history.prune(user.id, 2), 4);
  assert.equal(repos.history.list(user.id, { limit: 50, offset: 0 }).total, 3);
  assert.equal(repos.history.setFavorite(user.id, 'h5', true), 1);
  assert.equal(repos.history.get(user.id, 'h5')?.favorite, true);
  assert.equal(repos.history.get('someone-else', 'h5'), undefined, 'history is private per user');
});

test('exercises: exact lookup by normalised number, confirmations, similar search', async () => {
  const { repos } = await setup();
  const base = { textbookId: 'makarychev-algebra-7', subject: 'algebra' as const, grade: 7, source: 'user' as const };
  const first = repos.exercises.upsert({ ...base, number: '№ 123а', text: 'Решите уравнение 3x - 5 = 10', voter: 'u1' });
  assert.equal(first.created, true);
  assert.equal(first.exercise.confirmations, 1);
  const same = repos.exercises.upsert({ ...base, number: 'упр. 123 А', text: 'решите уравнение  3x - 5 = 10', voter: 'u2' });
  assert.equal(same.created, false, 'same text, same normalised number');
  assert.equal(same.exercise.confirmations, 2);
  const again = repos.exercises.upsert({ ...base, number: '123а', text: 'Решите уравнение 3x - 5 = 10', voter: 'u2' });
  assert.equal(again.exercise.confirmations, 2, 'one vote per voter');
  repos.exercises.upsert({ ...base, number: '123а', text: 'Решите уравнение 3x - 7 = 10 (другой тираж)', voter: 'u3' });
  const found = repos.exercises.byNumber('makarychev-algebra-7', '№123 а');
  assert.equal(found.length, 2);
  assert.equal(found[0]?.confirmations, 2, 'most confirmed first');
  assert.ok(found.every((f) => f.match === 'exact'));
  repos.exercises.upsert({ ...base, number: '124', text: 'Найдите корень уравнения 2x + 9 = 1', voter: 'u1' });
  const sim = repos.exercises.similar('Решите уравнение 3x - 6 = 10', 'algebra');
  assert.ok(sim.length >= 1);
  assert.ok(sim.every((s) => s.match === 'similar'), 'similar results are never labelled exact');
  assert.equal(repos.exercises.similar('Решите уравнение 3x - 6 = 10', 'physics').length, 0, 'subject filter');
  assert.equal(repos.exercises.similar('совсем другая тема про клеточное строение', 'algebra').length, 0);
  assert.equal(repos.exercises.countsByTextbook().get('makarychev-algebra-7'), 3);
  const page = repos.exercises.listForTextbook('makarychev-algebra-7', 2, 0);
  assert.equal(page.total, 3);
  assert.equal(page.items.length, 2);
});

test('usage counters and settings blob', async () => {
  const { repos, user } = await setup();
  assert.equal(repos.usage.increment('u:1', 'solve', '2026-12-08'), 1);
  assert.equal(repos.usage.increment('u:1', 'solve', '2026-12-08'), 2);
  assert.equal(repos.usage.get('u:1', 'solve', '2026-12-09'), 0);
  assert.equal(repos.users.getSettings(user.id), null);
  repos.users.setSettings(user.id, '{"v":1}', 5);
  assert.deepEqual(repos.users.getSettings(user.id), { json: '{"v":1}', updatedAt: 5 });
});
