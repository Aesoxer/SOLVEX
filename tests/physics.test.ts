import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { FORMULAS, TOPICS, circuit, flight, parse, show, solve } from '../src/shared/lab/physics.ts';
import type { Values } from '../src/shared/lab/physics.ts';

const near = (got: number, want: number, what = ''): void => assert.ok(Math.abs(got - want) <= 1e-9 * Math.max(1, Math.abs(want)), `${what}: got ${got}, want ${want}`);
/** the substitution shown to the pupil, computed as written */
const evaluate = (numbers: string): number => {
  const up = '⁻⁰¹²³⁴⁵⁶⁷⁸⁹';
  const expr = numbers.split(' = ')[1]!.replace(/·10([⁻⁰¹²³⁴⁵⁶⁷⁸⁹]+)/g, (_, power: string) => `e${[...power].map((c) => '-0123456789'[up.indexOf(c)]).join('')}`);
  const js = expr.replaceAll(',', '.').replaceAll('−', '-').replaceAll('·', '*').replaceAll('²', '**2').replaceAll('√', 'Math.sqrt').replaceAll('π', 'Math.PI');
  return new Function(`return ${js}`)() as number;
};

describe('the formula table', () => {
  it('has every topic filled and unique ids', () => {
    for (const t of TOPICS) assert.ok(FORMULAS.some((f) => f.topic === t.id), t.id);
    assert.equal(new Set(FORMULAS.map((f) => f.id)).size, FORMULAS.length);
    for (const f of FORMULAS) assert.deepEqual(Object.keys(f.solve).sort(), f.vars.map((v) => v.id).sort(), f.id);
  });

  it('solves every formula for every quantity, and the parts agree with one another', () => {
    for (const f of FORMULAS) {
      const values: Values = Object.fromEntries(f.vars.map((v) => [v.id, v.example]));
      const first = f.vars[0]!.id;
      values[first] = solve(f, first, values)!.value;
      for (const v of f.vars) {
        const got = solve(f, v.id, values);
        assert.ok(got, `${f.id}: ${v.id}`);
        near(got.value, values[v.id]!, `${f.id}: ${v.id}`);
      }
    }
  });

  it('shows a substitution that really gives the answer', () => {
    for (const f of FORMULAS) {
      const values: Values = Object.fromEntries(f.vars.map((v) => [v.id, v.example]));
      for (const v of f.vars) {
        const got = solve(f, v.id, values);
        if (!got) continue;
        // shown values are rounded to four digits
        const written = evaluate(got.numbers);
        assert.ok(Math.abs(written - got.value) <= 2e-3 * Math.max(Math.abs(got.value), 1e-3), `${f.id}/${v.id}: ${got.numbers} computes to ${written}, not ${got.value}`);
      }
    }
  });

  it('writes the letters and the numbers', () => {
    const ohm = FORMULAS.find((f) => f.id === 'ohm')!;
    const got = solve(ohm, 'I', { U: 12, R: 4, I: 0 })!;
    assert.equal(got.letters, 'I = U / R');
    assert.equal(got.numbers, 'I = 12 / 4 = 3 А');
    const path = FORMULAS.find((f) => f.id === 'path')!;
    near(solve(path, 't', { s: 16, v0: 10, a: -2, t: 0 })!.value, 2); // braking: the first moment it is there
    near(solve(path, 't', { s: 16, v0: 4, a: 0, t: 0 })!.value, 4);
    assert.equal(solve(path, 't', { s: 16, v0: 4, a: 0, t: 0 })!.letters, 't = s / v₀');
  });

  it('says nothing when the numbers do not allow an answer', () => {
    const ohm = FORMULAS.find((f) => f.id === 'ohm')!;
    assert.equal(solve(ohm, 'I', { U: 12, R: 0, I: 0 }), null);
    assert.equal(solve(ohm, 'I', { U: Number.NaN, R: 4, I: 0 }), null);
    const path = FORMULAS.find((f) => f.id === 'path')!;
    assert.equal(solve(path, 't', { s: 100, v0: 2, a: -3, t: 0 }), null); // it stops before 100 m
    const accel = FORMULAS.find((f) => f.id === 'accel')!;
    assert.equal(solve(accel, 't', { v: 1, v0: 5, a: 2, t: 0 }), null); // time would be negative
  });

  it('reads what a person types and writes large numbers in powers of ten', () => {
    assert.equal(parse('9,8'), 9.8);
    assert.equal(parse(' −2 '), -2);
    assert.equal(parse('27 000 000'), 27000000);
    assert.ok(Number.isNaN(parse('')));
    assert.ok(Number.isNaN(parse('abc')));
    assert.equal(show(27000000), '2,7·10⁷');
    assert.equal(show(0.000012), '1,2·10⁻⁵');
    assert.equal(show(-3.14159), '−3,142');
    assert.equal(show(0), '0');
  });
});

describe('a thrown body', () => {
  it('flies 20 m/s at 45° about 40.8 m in 2.89 s', () => {
    const f = flight({ v: 20, angle: 45, h: 0, g: 9.8 });
    near(f.range, 400 / 9.8);
    near(f.time, (2 * 20 * Math.SQRT1_2) / 9.8);
    near(f.apex, 200 / 19.6);
    near(f.landing, 20);
    near(f.at(f.time).y, 0);
  });
  it('falls straight down from a height and straight up and back', () => {
    const down = flight({ v: 10, angle: 0, h: 4.9, g: 9.8 });
    near(down.time, 1);
    near(down.range, 10);
    near(down.apex, 4.9);
    const up = flight({ v: 9.8, angle: 90, h: 0, g: 9.8 });
    assert.equal(up.range, 0);
    near(up.time, 2);
    near(up.apex, 4.9);
  });
});

describe('three resistors', () => {
  const U = 12;
  const R: [number, number, number] = [2, 3, 6];
  it('adds up in series, divides in parallel and mixes', () => {
    const s = circuit('series', U, R);
    near(s.total, 11);
    near(s.each[0].u + s.each[1].u + s.each[2].u, U);
    near(s.each[1].i, s.current);
    const p = circuit('parallel', U, R);
    near(p.total, 1);
    near(p.current, 12);
    near(p.each[0].i + p.each[1].i + p.each[2].i, p.current);
    const m = circuit('mixed', U, R);
    near(m.total, 4);
    near(m.current, 3);
    near(m.each[0].u, 6);
    near(m.each[1].i, 2);
    near(m.each[2].i, 1);
  });
  it('keeps the power balance', () => {
    for (const wiring of ['series', 'parallel', 'mixed'] as const) {
      const c = circuit(wiring, U, R);
      near(c.each[0].p + c.each[1].p + c.each[2].p, c.power, wiring);
    }
  });
});
