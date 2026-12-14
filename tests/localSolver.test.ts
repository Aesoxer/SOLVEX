import { test } from 'node:test';
import assert from 'node:assert/strict';
import { solveLocally } from '../src/shared/localSolver/solve.ts';
import type { LocalSolution } from '../src/shared/localSolver/solve.ts';
import { compareWithLocal, crossCheck, extractNumbers } from '../src/shared/localSolver/answerCheck.ts';
import { fmtText, normalizeMathText, parseStatement } from '../src/shared/localSolver/math.ts';

function ok(text: string): LocalSolution {
  const r = solveLocally(text);
  assert.equal(r.ok, true, `${text}: ${r.ok ? '' : r.message}`);
  return (r as { ok: true; solution: LocalSolution }).solution;
}

test('wording and symbols are normalised', () => {
  assert.equal(normalizeMathText('Решите уравнение: 2х + 3 = 11')?.text, '2x + 3 = 11');
  assert.equal(normalizeMathText('№ 123. Вычислите: 3·4')?.text, '3*4');
  assert.equal(normalizeMathText('-2^2')?.text, '-2^2');
  assert.equal(normalizeMathText('5 см + 3'), null);
  assert.equal(normalizeMathText('1) 2+3')?.text, '2+3');
  assert.equal(normalizeMathText('2 3/4 + 1')?.text, '(2+3/4) + 1');
});

test('order of operations and exact fractions', () => {
  assert.equal(ok('2 + 3 · 4').answer, '14');
  assert.equal(ok('-2^2').answer, '−4');
  assert.equal(ok('(-2)^2').answer, '4');
  assert.equal(ok('(1/2 + 1/3) : 5/6').answer, '1');
  assert.equal(ok('1/2 + 1/3').answer, '5/6');
  assert.equal(ok('2 3/4 + 1 1/4').answer, '4');
  assert.equal(ok('0,25 + 0,5').answer, '3/4 = 0,75');
  assert.equal(ok('7/4').answer, '7/4 = 1 3/4 = 1,75');
  assert.equal(ok('10^-2').answer, '1/100 = 0,01');
  assert.equal(ok('12 : 4 - 3 * 2').answer, '−3');
  assert.equal(ok('2^3^2').answer, '512');
});

test('steps follow school order: brackets, powers, ×÷, +−', () => {
  const s = ok('2 + 3 · (4 - 1)^2');
  const detailed = s.variants.find((v) => v.kind === 'detailed')?.body ?? '';
  const order = ['4 - 1 = 3', '3^{2} = 9', '3 \\cdot 9 = 27', '2 + 27 = 29'].map((x) => detailed.indexOf(x));
  assert.ok(order.every((i) => i >= 0), detailed);
  assert.deepEqual([...order].sort((a, b) => a - b), order);
});

test('linear equations', () => {
  assert.equal(ok('2x + 3 = 11').answer, 'x = 4');
  assert.equal(ok('3(x - 1) = x + 5').answer, 'x = 4');
  assert.equal(ok('x/2 + x/3 = 5').answer, 'x = 6');
  assert.equal(ok('0,5x - 1,5 = 2').answer, 'x = 7');
  assert.equal(ok('5x = 5x + 1').answer, 'решений нет');
  assert.equal(ok('2x + 1 = 2x + 1').roots, 'all');
  assert.equal(ok('7x = 5').answer, 'x = 5/7');
});

test('quadratic equations: every kind of root', () => {
  assert.deepEqual((ok('x^2 - 5x + 6 = 0').roots as never[]).map(fmtText), ['2', '3']);
  assert.deepEqual((ok('2x² - 3x - 5 = 0').roots as never[]).map(fmtText), ['−1', '5/2']);
  assert.equal(ok('x^2 - 6x + 9 = 0').answer, 'x = 3');
  assert.equal(ok('x^2 + 1 = 0').roots, 'none');
  assert.deepEqual((ok('3x^2 - 12x = 0').roots as never[]).map(fmtText), ['0', '4']);
  assert.deepEqual((ok('x^2 = 16').roots as never[]).map(fmtText), ['−4', '4']);
  const irr = ok('x^2 - 2x - 1 = 0');
  assert.equal(irr.rootsExact, false);
  assert.match(irr.answer, /1−√2.*1\+√2/);
  assert.ok(irr.variants.some((v) => v.kind === 'alternative'));
  assert.equal(irr.verification.verdict, 'match');
});

test('every solution carries a passing check and the variant plan order', () => {
  for (const t of ['2x + 3 = 11', 'x^2 - 5x + 6 = 0', 'x^2 - 2x - 1 = 0', '2x - 3 > 7', '1/2 + 1/3', 'x^2 + 1 = 0']) {
    const s = ok(t);
    assert.equal(s.verification.verdict, 'match', t);
    assert.equal(s.variants[0]?.kind, 'detailed', t);
    assert.equal(new Set(s.variants.map((v) => v.id)).size, s.variants.length, `unique variant ids for ${t}`);
  }
});

test('inequalities flip the sign when dividing by a negative number', () => {
  assert.equal(ok('2x - 3 > 7').answer, 'x > 5');
  assert.equal(ok('-3x + 1 <= 10').answer, 'x ≥ −3');
  assert.match(ok('-3x + 1 <= 10').variants[0]?.body ?? '', /меняется на противоположный/);
});

test('simplification and statements without a variable', () => {
  assert.equal(ok('3(x+2) - x').answer, '2x + 6');
  assert.equal(ok('3 + 4 = 7').answer, 'верно');
  assert.equal(ok('3 + 4 = 8').answer, 'неверно');
});

test('unsupported and invalid input is reported, never guessed', () => {
  for (const t of ['x^3 - 1 = 0', 'x + y = 3', '5 см + 3', 'Найдите площадь круга радиусом 3', '2^0.5 + 1', '1/(x-1) = 2']) {
    const r = solveLocally(t);
    assert.equal(r.ok, false, t);
  }
  const z = solveLocally('1/0');
  assert.equal(z.ok, false);
  assert.match((z as { message: string }).message, /деление на ноль/);
  assert.throws(() => parseStatement('2 = 3 = 4'), /несколько знаков/);
});

test('extractNumbers understands the ways answers are written', () => {
  assert.deepEqual(extractNumbers('x₁ = −1, x₂ = 5/2').map(fmtText), ['−1', '5/2']);
  assert.deepEqual(extractNumbers('x = ±3').map(fmtText), ['3', '−3']);
  assert.deepEqual(extractNumbers('Ответ: 2 1/2').map(fmtText), ['5/2']);
  assert.deepEqual(extractNumbers('x = 0,75').map(fmtText), ['3/4']);
  assert.deepEqual(extractNumbers('x1 = 2; x2 = 3').map(fmtText), ['2', '3']);
});

test('model answers are cross-checked against the exact solution', () => {
  const task = '2x² - 3x - 5 = 0';
  assert.equal(crossCheck(task, 'x₁ = -1, x₂ = 2,5')?.verdict, 'match');
  assert.equal(crossCheck(task, 'x = 5/2 или x = -1')?.verdict, 'match');
  assert.equal(crossCheck(task, 'x₁ = 1, x₂ = 2,5')?.verdict, 'mismatch');
  assert.equal(crossCheck(task, 'корней нет')?.verdict, 'mismatch');
  assert.equal(crossCheck('x^2 + 1 = 0', 'действительных корней нет')?.verdict, 'match');
  assert.equal(crossCheck('x^2 + 1 = 0', 'x = 1')?.verdict, 'mismatch');
  assert.equal(crossCheck('2 + 3 · 4', '14')?.verdict, 'match');
  assert.equal(crossCheck('2 + 3 · 4', '20')?.verdict, 'mismatch');
  assert.equal(crossCheck('5x = 5x + 1', 'нет решений')?.verdict, 'match');
  assert.equal(crossCheck('Найдите площадь круга', '28,26'), null);
  assert.equal(crossCheck('2 + 3', null), null);
  const irr = ok('x^2 - 2x - 1 = 0');
  assert.equal(compareWithLocal(irr, 'x = 1 ± √2').verdict, 'unknown');
});
