import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { FUNCTIONS, SPECIAL_ANGLES, coefDefaults, facts, formula, graph, keyPoints, magnet, periodText, quadrant, radians, trig, valueAt } from '../src/shared/lab/math.ts';
import type { Coef, FnId } from '../src/shared/lab/math.ts';

const near = (got: number | null, want: number, what = ''): void => assert.ok(got !== null && Math.abs(got - want) < 1e-9, `${what} got ${got}, want ${want}`);
const fact = (id: FnId, v: Coef, label: string): string => {
  const found = facts(id, v).find((f) => f.label === label);
  assert.ok(found, `${id} ${JSON.stringify(v)}: no «${label}» among ${facts(id, v).map((f) => f.label).join(', ')}`);
  return found.text;
};

describe('formula as a textbook writes it', () => {
  it('drops coefficients of one and zero terms', () => {
    assert.equal(formula('quadratic', { a: 1, b: -2, c: -3 }), 'y = x² − 2x − 3');
    assert.equal(formula('quadratic', { a: -1, b: 0, c: 4 }), 'y = −x² + 4');
    assert.equal(formula('quadratic', { a: 0, b: 0, c: 0 }), 'y = 0');
    assert.equal(formula('linear', { k: 0.5, b: 0 }), 'y = 0,5x');
    assert.equal(formula('linear', { k: -1, b: 2.5 }), 'y = −x + 2,5');
  });
  it('writes shifts, roots, modules, waves and bases', () => {
    assert.equal(formula('root', { a: 2, m: 3, n: -1 }), 'y = 2√(x − 3) − 1');
    assert.equal(formula('root', { a: 1, m: -2, n: 0 }), 'y = √(x + 2)');
    assert.equal(formula('abs', { a: -1, m: 0, n: 2 }), 'y = −|x| + 2');
    assert.equal(formula('inverse', { k: -4 }), 'y = −4 / x');
    assert.equal(formula('sine', { a: 2, k: 1, m: 0 }), 'y = 2 sin x');
    assert.equal(formula('sine', { a: 1, k: 2, m: -1 }), 'y = sin 2x − 1');
    assert.equal(formula('exp', { a: 2 }), 'y = 2ˣ');
    assert.equal(formula('log', { a: 2 }), 'y = log₂ x');
    assert.equal(formula('log', { a: 0.5 }), 'y = log x по основанию 0,5');
  });
});

describe('values and the drawn curve', () => {
  it('knows where a function is not defined', () => {
    assert.equal(valueAt('inverse', { k: 4 }, 0), null);
    assert.equal(valueAt('root', { a: 1, m: 3, n: 0 }, 2.9), null);
    near(valueAt('root', { a: 1, m: 3, n: 5 }, 3), 5);
    assert.equal(valueAt('log', { a: 2 }, 0), null);
    assert.equal(valueAt('log', { a: 1 }, 5), null);
    near(valueAt('log', { a: 2 }, 8), 3);
  });
  it('breaks the hyperbola at the asymptote and keeps the points near the picture', () => {
    const lines = graph('inverse', { k: 4 }, 10);
    assert.equal(lines.length, 2);
    assert.ok(lines[0]!.every((p) => p.x < 0 && p.y < 0));
    assert.ok(lines[1]!.every((p) => p.x > 0 && p.y > 0));
    for (const p of lines.flat()) assert.ok(Math.abs(p.y) <= 40);
    for (const p of graph('exp', { a: 4 }, 10).flat()) assert.ok(Math.abs(p.y) <= 40);
  });
  it('starts the root at its corner and draws nothing when it is off the picture', () => {
    const [line] = graph('root', { a: 1, m: 3, n: 0 }, 10);
    near(line![0]!.x, 3);
    assert.ok(line!.every((p) => p.x >= 3));
    assert.equal(graph('root', { a: 1, m: 12, n: 0 }, 10).length, 0);
  });
  it('draws every function with its default coefficients, on the curve itself', () => {
    for (const def of FUNCTIONS) {
      const coef = coefDefaults(def);
      const points = graph(def.id, coef, 10).flat();
      assert.ok(points.length > 100, def.id);
      for (const p of points.slice(0, 50)) near(valueAt(def.id, coef, p.x), p.y, def.id);
      for (const p of keyPoints(def.id, coef)) near(valueAt(def.id, coef, p.x), p.y, `${def.id} key point`);
    }
  });
});

describe('properties worked out from the coefficients', () => {
  it('solves the parabola', () => {
    const v = { a: 1, b: -2, c: -3 };
    assert.equal(fact('quadratic', v, 'Дискриминант'), 'D = b² − 4ac = 16');
    assert.equal(fact('quadratic', v, 'Нули функции'), 'x = −1 и x = 3');
    assert.equal(fact('quadratic', v, 'Вершина параболы'), '(1; −4)');
    assert.equal(fact('quadratic', v, 'Область значений'), '[−4; +∞)');
    assert.equal(fact('quadratic', v, 'Монотонность'), 'убывает на (−∞; 1], возрастает на [1; +∞)');
    assert.equal(fact('quadratic', v, 'Пересекает ось y'), '(0; −3)');
  });
  it('handles no roots, one root and branches down', () => {
    const down = { a: -1, b: 2, c: -3 };
    assert.equal(fact('quadratic', down, 'Нули функции'), 'нет: D < 0');
    assert.equal(fact('quadratic', down, 'Область значений'), '(−∞; −2]');
    assert.match(fact('quadratic', down, 'Ветви'), /^вниз/);
    assert.equal(fact('quadratic', { a: 1, b: -4, c: 4 }, 'Нули функции'), 'x = 2');
  });
  it('falls back to a line when a = 0', () => {
    assert.match(fact('quadratic', { a: 0, b: 2, c: -4 }, 'Вид'), /не парабола/);
    assert.equal(fact('quadratic', { a: 0, b: 2, c: -4 }, 'Нуль функции'), 'x = 2');
    assert.equal(fact('quadratic', { a: 0, b: 0, c: 3 }, 'Это'), 'постоянная функция y = 3');
  });
  it('covers the other functions', () => {
    assert.match(fact('inverse', { k: 4 }, 'Ветви гиперболы'), /I и III/);
    assert.match(fact('inverse', { k: 4 }, 'Монотонность'), /^убывает/);
    assert.match(fact('inverse', { k: -4 }, 'Монотонность'), /^возрастает/);
    assert.equal(fact('abs', { a: 1, m: 1, n: -2 }, 'Нули функции'), 'x = −1 и x = 3');
    assert.equal(fact('root', { a: 1, m: 0, n: -2 }, 'Нуль функции'), 'x = 4');
    assert.equal(fact('root', { a: 1, m: 0, n: 2 }, 'Нуль функции'), 'нет');
    assert.match(fact('root', { a: 1, m: 2, n: 0 }, 'Пересекает ось y'), /^нет/);
    assert.match(fact('exp', { a: 0.5 }, 'Монотонность'), /^убывает/);
    assert.equal(fact('log', { a: 2 }, 'Нуль функции'), 'x = 1');
    assert.match(fact('log', { a: 1 }, 'Основание 1'), /не бывает/);
  });
  it('writes the period and the zeros of the sine with π', () => {
    assert.deepEqual([0.5, 1, 1.5, 2, 3, 4].map(periodText), ['4π', '2π', '4π/3', 'π', '2π/3', 'π/2']);
    const zeros = (k: number): string => fact('sine', { a: 2, k, m: 0 }, 'Нули функции');
    assert.equal(zeros(0.5), 'x = 2πn, n — целое');
    assert.equal(zeros(1), 'x = πn, n — целое');
    assert.equal(zeros(1.5), 'x = 2πn/3, n — целое');
    assert.equal(zeros(2), 'x = πn/2, n — целое');
    assert.equal(fact('sine', { a: 2, k: 1, m: 0 }, 'Область значений'), '[−2; 2]');
    assert.equal(fact('sine', { a: 1, k: 1, m: 3 }, 'Нули функции'), 'нет');
  });
  it('never shows broken text for any slider position', () => {
    for (const def of FUNCTIONS) {
      let combos: Coef[] = [{}];
      for (const p of def.params) {
        const values = [...new Set([p.min, p.max, p.value, 0, 1].filter((x) => x >= p.min && x <= p.max))];
        combos = combos.flatMap((c) => values.map((x) => ({ ...c, [p.id]: x })));
      }
      for (const coef of combos) {
        const list = facts(def.id, coef);
        const where = `${def.id} ${JSON.stringify(coef)}`;
        assert.ok(list.length > 0, where);
        assert.equal(new Set(list.map((f) => f.label)).size, list.length, `${where}: repeated label`);
        for (const text of [formula(def.id, coef), ...list.map((f) => f.text)]) assert.doesNotMatch(text, /NaN|Infinity|undefined|null/, `${where}: ${text}`);
        for (const p of keyPoints(def.id, coef)) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y), where);
      }
    }
  });
});

describe('the unit circle', () => {
  const read = (s: string): number => {
    const part = (t: string): number => (t.startsWith('√') ? Math.sqrt(Number(t.slice(1))) : Number(t));
    const [top, bottom = '1'] = s.replace('−', '').split('/');
    return (s.startsWith('−') ? -1 : 1) * (part(top!) / part(bottom));
  };
  it('gives exact values that agree with the decimals at every special angle', () => {
    for (const angle of SPECIAL_ANGLES) {
      for (const [name, t] of Object.entries(trig(angle))) {
        if (t.value === null) assert.equal(t.exact, null, `${name} ${angle}`);
        else near(read(t.exact!), t.value, `${name} ${angle}: ${t.exact}`);
      }
    }
  });
  it('gets signs by quadrant and says where tg and ctg do not exist', () => {
    assert.equal(trig(30).sin.exact, '1/2');
    assert.equal(trig(150).cos.exact, '−√3/2');
    assert.equal(trig(225).tg.exact, '1');
    assert.equal(trig(-30).sin.exact, '−1/2');
    assert.equal(trig(90).tg.value, null);
    assert.equal(trig(270).tg.value, null);
    assert.equal(trig(0).ctg.value, null);
    assert.equal(trig(180).ctg.value, null);
    assert.equal(trig(180).tg.exact, '0');
    assert.equal(trig(37).sin.exact, null);
    near(trig(37).sin.value, Math.sin((37 * Math.PI) / 180));
  });
  it('names angles in radians and quadrants', () => {
    assert.deepEqual([0, 30, 150, 180, 270, 360, 37].map(radians), ['0', 'π/6', '5π/6', 'π', '3π/2', '2π', '≈ 0,65']);
    assert.equal(quadrant(30), 'I четверть');
    assert.equal(quadrant(200), 'III четверть');
    assert.equal(quadrant(90), 'на оси');
  });
  it('pulls a dragged angle to a special one close by', () => {
    assert.deepEqual([29, 37, 358, -10, 134].map(magnet), [30, 37, 0, 350, 135]);
  });
});
