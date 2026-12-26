/**
 * School maths for the «Математика» tool: the graphs of the usual functions with their properties worked out from the
 * coefficients, and the unit circle with exact values for the special angles. Pure: the screen draws what these return.
 */
import { num } from './format.ts';

export interface Pt {
  x: number;
  y: number;
}
export type FnId = 'linear' | 'quadratic' | 'inverse' | 'root' | 'abs' | 'sine' | 'exp' | 'log';
export interface FnParam {
  id: string;
  min: number;
  max: number;
  step: number;
  value: number;
  /** what the coefficient does to the picture, in a few words */
  hint: string;
}
export interface FnDef {
  id: FnId;
  name: string;
  /** the general form */
  form: string;
  params: FnParam[];
}
export type Coef = Record<string, number>;
export interface Fact {
  label: string;
  text: string;
}

const p = (id: string, min: number, max: number, step: number, value: number, hint: string): FnParam => ({ id, min, max, step, value, hint });

export const FUNCTIONS: FnDef[] = [
  { id: 'linear', name: 'Линейная', form: 'y = kx + b', params: [p('k', -5, 5, 0.5, 2, 'наклон прямой'), p('b', -6, 6, 0.5, -1, 'где прямая пересекает ось y')] },
  { id: 'quadratic', name: 'Квадратичная', form: 'y = ax² + bx + c', params: [p('a', -3, 3, 0.5, 1, 'ветви вверх или вниз, уже или шире'), p('b', -6, 6, 0.5, -2, 'двигает вершину'), p('c', -8, 8, 0.5, -3, 'где парабола пересекает ось y')] },
  { id: 'inverse', name: 'Обратная пропорциональность', form: 'y = k / x', params: [p('k', -8, 8, 0.5, 4, 'насколько ветви отходят от осей')] },
  { id: 'root', name: 'Квадратный корень', form: 'y = a√(x − m) + n', params: [p('a', -3, 3, 0.5, 1, 'растяжение'), p('m', -6, 6, 0.5, 0, 'сдвиг вправо или влево'), p('n', -6, 6, 0.5, 0, 'сдвиг вверх или вниз')] },
  { id: 'abs', name: 'Модуль', form: 'y = a|x − m| + n', params: [p('a', -3, 3, 0.5, 1, 'насколько узок угол'), p('m', -6, 6, 0.5, 1, 'сдвиг вправо или влево'), p('n', -6, 6, 0.5, -2, 'сдвиг вверх или вниз')] },
  { id: 'sine', name: 'Синус', form: 'y = a·sin kx + m', params: [p('a', -4, 4, 0.5, 2, 'амплитуда: высота волны'), p('k', 0.5, 4, 0.5, 1, 'частота: как часто идут волны'), p('m', -3, 3, 0.5, 0, 'сдвиг вверх или вниз')] },
  { id: 'exp', name: 'Показательная', form: 'y = aˣ', params: [p('a', 0.2, 4, 0.1, 2, 'основание степени')] },
  { id: 'log', name: 'Логарифм', form: 'y = logₐx', params: [p('a', 0.2, 5, 0.1, 2, 'основание логарифма')] },
];

export const fnDef = (id: FnId): FnDef => FUNCTIONS.find((f) => f.id === id)!;
export const coefDefaults = (def: FnDef): Coef => Object.fromEntries(def.params.map((q) => [q.id, q.value]));

const n = (x: number): string => num(x, 2);
const SUB = '₀₁₂₃₄₅₆₇₈₉';

/** «2x² − 3x + 1»: coefficients of one are not written, zero terms vanish */
function sum(terms: [number, string][]): string {
  let out = '';
  for (const [c, v] of terms) {
    if (c === 0) continue;
    const size = Math.abs(c);
    const body = v === '' ? n(size) : size === 1 ? v : `${n(size)}${/^(sin|log)/.test(v) ? ' ' : ''}${v}`;
    out += out === '' ? (c < 0 ? '−' : '') + body : (c < 0 ? ' − ' : ' + ') + body;
  }
  return out || '0';
}
/** «x − 3», «x + 1», «x» */
const shifted = (m: number): string => (m === 0 ? 'x' : `x ${m > 0 ? '−' : '+'} ${n(Math.abs(m))}`);

export function formula(id: FnId, v: Coef): string {
  const { a = 0, b = 0, c = 0, k = 0, m = 0 } = v;
  switch (id) {
    case 'linear':
      return `y = ${sum([[k, 'x'], [b, '']])}`;
    case 'quadratic':
      return `y = ${sum([[a, 'x²'], [b, 'x'], [c, '']])}`;
    case 'inverse':
      return `y = ${k < 0 ? '−' : ''}${n(Math.abs(k))} / x`;
    case 'root':
      return `y = ${sum([[a, m === 0 ? '√x' : `√(${shifted(m)})`], [v.n ?? 0, '']])}`;
    case 'abs':
      return `y = ${sum([[a, `|${shifted(m)}|`], [v.n ?? 0, '']])}`;
    case 'sine':
      return `y = ${sum([[a, `sin ${k === 1 ? '' : n(k)}x`], [m, '']])}`;
    case 'exp':
      return `y = ${n(a)}ˣ`;
    case 'log':
      return Number.isInteger(a) ? `y = log${SUB[a] ?? a} x` : `y = log x по основанию ${n(a)}`;
  }
}

/** the value, or null outside the domain */
export function valueAt(id: FnId, v: Coef, x: number): number | null {
  const { a = 0, b = 0, c = 0, k = 0, m = 0 } = v;
  switch (id) {
    case 'linear':
      return k * x + b;
    case 'quadratic':
      return a * x * x + b * x + c;
    case 'inverse':
      return x === 0 ? null : k / x;
    case 'root':
      return x < m ? null : a * Math.sqrt(x - m) + (v.n ?? 0);
    case 'abs':
      return a * Math.abs(x - m) + (v.n ?? 0);
    case 'sine':
      return a * Math.sin(k * x) + m;
    case 'exp':
      return a ** x;
    case 'log':
      return x <= 0 || a === 1 ? null : Math.log(x) / Math.log(a);
  }
}

/** Points of the graph inside the square −R…R, cut where the function breaks off or leaves far beyond the picture. */
export function graph(id: FnId, v: Coef, R: number, steps = 480): Pt[][] {
  const m = v.m ?? 0;
  // [from, to, where the points must crowd: towards `from` (1), towards `to` (-1), or nowhere (0)]
  const spans: [number, number, number][] =
    id === 'inverse' ? [[-R, -1e-3, -1], [1e-3, R, 1]] : id === 'log' ? [[1e-6, R, 1]] : id === 'root' ? [[Math.max(-R, m), R, 1]] : [[-R, R, 0]];
  const lines: Pt[][] = [];
  for (const [from, to, crowd] of spans) {
    if (!(to > from)) continue;
    let run: Pt[] = [];
    for (let i = 0; i <= steps; i++) {
      const s = i / steps;
      const t = crowd === 1 ? s * s : crowd === -1 ? 1 - (1 - s) * (1 - s) : s;
      const x = from + (to - from) * t;
      const y = valueAt(id, v, x);
      if (y === null || !Number.isFinite(y) || Math.abs(y) > 4 * R) {
        if (run.length > 1) lines.push(run);
        run = [];
      } else run.push({ x, y });
    }
    if (run.length > 1) lines.push(run);
  }
  return lines;
}

const span = (from: number | null, to: number | null, closedFrom = true, closedTo = true): string =>
  `${from === null ? '(−∞' : `${closedFrom ? '[' : '('}${n(from)}`}; ${to === null ? '+∞)' : `${n(to)}${closedTo ? ']' : ')'}`}`;
const point = (x: number, y: number): string => `(${n(x)}; ${n(y)})`;
const ALL = 'все числа';

const gcd = (x: number, y: number): number => (y === 0 ? x : gcd(y, x % y));

/** (top/bottom)·π, reduced: 2π, πn/2, 4π/3 */
function piTimes(top: number, bottom: number, letter = ''): string {
  const g = gcd(top, bottom);
  const up = top / g;
  const down = bottom / g;
  return `${up === 1 ? '' : up}π${letter}${down === 1 ? '' : `/${down}`}`;
}

/** 2π / k written with π (k comes in halves) */
export const periodText = (k: number): string => piTimes(4, Math.round(k * 2));

/** The properties a school asks for, worked out from the coefficients. */
export function facts(id: FnId, v: Coef): Fact[] {
  const { a = 0, b = 0, c = 0, k = 0, m = 0 } = v;
  const list: Fact[] = [];
  const add = (label: string, text: string): void => void list.push({ label, text });
  const rising = (up: boolean): string => (up ? 'возрастает' : 'убывает');
  const constant = (y: number): Fact[] => {
    add('Это', `постоянная функция y = ${n(y)}`);
    add('Область определения', ALL);
    add('Область значений', `только ${n(y)}`);
    return list;
  };

  switch (id) {
    case 'linear':
      if (k === 0) return constant(b);
      add('Область определения и значений', ALL);
      add('Нуль функции', `x = ${n(-b / k)}`);
      add('Пересекает ось y', point(0, b));
      add('Монотонность', `${rising(k > 0)} на всей прямой`);
      break;
    case 'quadratic': {
      if (a === 0) {
        add('Вид', 'не парабола: при a = 0 функция линейная');
        return [...list, ...facts('linear', { k: b, b: c })];
      }
      const D = b * b - 4 * a * c;
      const x0 = -b / (2 * a) || 0;
      const y0 = c - (b * b) / (4 * a) || 0;
      add('Дискриминант', `D = b² − 4ac = ${n(D)}`);
      if (D > 0) {
        const roots = [(-b - Math.sqrt(D)) / (2 * a), (-b + Math.sqrt(D)) / (2 * a)].sort((x, y) => x - y);
        add('Нули функции', `x = ${n(roots[0]!)} и x = ${n(roots[1]!)}`);
      } else add('Нули функции', D === 0 ? `x = ${n(x0)}` : 'нет: D < 0');
      add('Вершина параболы', point(x0, y0));
      add('Ось симметрии', `x = ${n(x0)}`);
      add('Ветви', a > 0 ? 'вверх, так как a > 0' : 'вниз, так как a < 0');
      add('Область значений', a > 0 ? span(y0, null) : span(null, y0));
      add('Монотонность', `${rising(a < 0)} на ${span(null, x0)}, ${rising(a > 0)} на ${span(x0, null)}`);
      add('Пересекает ось y', point(0, c));
      break;
    }
    case 'inverse':
      if (k === 0) {
        add('Это', 'y = 0 при всех x, кроме нуля');
        break;
      }
      add('Область определения', 'x ≠ 0');
      add('Область значений', 'y ≠ 0');
      add('Нули функции', 'нет');
      add('Асимптоты', 'оси координат: x = 0 и y = 0');
      add('Ветви гиперболы', k > 0 ? 'в I и III четвертях' : 'во II и IV четвертях');
      add('Монотонность', `${rising(k < 0)} на каждом из промежутков (−∞; 0) и (0; +∞)`);
      break;
    case 'root': {
      const e = v.n ?? 0;
      if (a === 0) {
        add('Это', `y = ${n(e)} при x ≥ ${n(m)}`);
        break;
      }
      add('Область определения', span(m, null));
      add('Область значений', a > 0 ? span(e, null) : span(null, e));
      add('Начало графика', point(m, e));
      const q = -e / a;
      add('Нуль функции', q >= 0 ? `x = ${n(m + q * q)}` : 'нет');
      add('Пересекает ось y', m <= 0 ? point(0, a * Math.sqrt(-m) + e) : 'нет: при x = 0 функция не определена');
      add('Монотонность', `${rising(a > 0)} на всей области определения`);
      break;
    }
    case 'abs': {
      const e = v.n ?? 0;
      if (a === 0) return constant(e);
      const q = -e / a || 0;
      add('Область определения', ALL);
      add('Область значений', a > 0 ? span(e, null) : span(null, e));
      add('Вершина', point(m, e));
      add('Нули функции', q > 0 ? `x = ${n(m - q)} и x = ${n(m + q)}` : q === 0 ? `x = ${n(m)}` : 'нет');
      add('Монотонность', `${rising(a < 0)} на ${span(null, m)}, ${rising(a > 0)} на ${span(m, null)}`);
      add('Пересекает ось y', point(0, a * Math.abs(m) + e));
      break;
    }
    case 'sine': {
      if (a === 0) return constant(m);
      add('Область определения', ALL);
      add('Область значений', span(m - Math.abs(a), m + Math.abs(a)));
      add('Амплитуда', n(Math.abs(a)));
      add('Период', `T = 2π / k = ${periodText(k)}`);
      const inside = Math.abs(m) <= Math.abs(a);
      add('Нули функции', m === 0 ? `x = ${piTimes(2, Math.round(k * 2), 'n')}, n — целое` : inside ? 'есть, повторяются с периодом T' : 'нет');
      break;
    }
    case 'exp':
      if (a === 1) return constant(1);
      add('Область определения', ALL);
      add('Область значений', '(0; +∞)');
      add('Проходит через', point(0, 1));
      add('Монотонность', `${rising(a > 1)}, так как ${a > 1 ? 'a > 1' : '0 < a < 1'}`);
      add('Асимптота', 'y = 0');
      break;
    case 'log':
      if (a === 1) {
        add('Основание 1', 'такого логарифма не бывает: a > 0 и a ≠ 1');
        break;
      }
      add('Область определения', 'x > 0');
      add('Область значений', ALL);
      add('Нуль функции', 'x = 1');
      add('Монотонность', `${rising(a > 1)}, так как ${a > 1 ? 'a > 1' : '0 < a < 1'}`);
      add('Асимптота', 'x = 0');
      break;
  }
  return list;
}

/** Points worth a dot on the picture: the zeros and the vertex. */
export function keyPoints(id: FnId, v: Coef): Pt[] {
  const { a = 0, b = 0, c = 0, k = 0, m = 0 } = v;
  const at = (x: number): Pt => ({ x, y: valueAt(id, v, x) ?? 0 });
  if (id === 'linear') return k === 0 ? [] : [{ x: -b / k, y: 0 }, { x: 0, y: b }];
  if (id === 'quadratic' && a !== 0) {
    const D = b * b - 4 * a * c;
    const roots = D > 0 ? [(-b - Math.sqrt(D)) / (2 * a), (-b + Math.sqrt(D)) / (2 * a)] : [];
    return [...roots.map((x) => ({ x, y: 0 })), at(-b / (2 * a))];
  }
  if (id === 'abs' && a !== 0) {
    const q = -(v.n ?? 0) / a;
    return [{ x: m, y: v.n ?? 0 }, ...(q > 0 ? [{ x: m - q, y: 0 }, { x: m + q, y: 0 }] : [])];
  }
  if (id === 'root' && a !== 0) return [{ x: m, y: v.n ?? 0 }];
  if (id === 'exp' && a !== 1) return [{ x: 0, y: 1 }];
  if (id === 'log' && a !== 1) return [{ x: 1, y: 0 }];
  return [];
}

// ── the unit circle ─────────────────────────────────────────────────────────────────────────────────────────────

export const SPECIAL_ANGLES = [0, 30, 45, 60, 90, 120, 135, 150, 180, 210, 225, 240, 270, 300, 315, 330, 360];

export interface Trig {
  /** null when the value does not exist (tg 90°) */
  value: number | null;
  /** the exact value for the special angles («−√3/2»), null for the others */
  exact: string | null;
}

const SIN: Record<number, string> = { 0: '0', 30: '1/2', 45: '√2/2', 60: '√3/2', 90: '1' };
const TG: Record<number, string | null> = { 0: '0', 30: '√3/3', 45: '1', 60: '√3', 90: null };
const CTG: Record<number, string | null> = { 0: null, 30: '√3', 45: '1', 60: '√3/3', 90: '0' };
const signed = (s: string | null | undefined, negative: boolean): string | null => (s == null ? null : negative && s !== '0' ? `−${s}` : s);

export function trig(degrees: number): { sin: Trig; cos: Trig; tg: Trig; ctg: Trig } {
  const d = ((degrees % 360) + 360) % 360;
  // the acute angle to the x axis decides the size, the quadrant the sign
  const acute = d % 180 <= 90 ? d % 180 : 180 - (d % 180);
  const sinNeg = d > 180;
  const cosNeg = d > 90 && d < 270;
  const r = (d * Math.PI) / 180;
  const clean = (x: number): number => (Math.abs(x) < 1e-12 ? 0 : x);
  const exact = acute in SIN;
  return {
    sin: { value: clean(Math.sin(r)), exact: exact ? signed(SIN[acute], sinNeg) : null },
    cos: { value: clean(Math.cos(r)), exact: exact ? signed(SIN[90 - acute], cosNeg) : null },
    tg: { value: acute === 90 ? null : clean(Math.tan(r)), exact: exact ? signed(TG[acute], sinNeg !== cosNeg) : null },
    ctg: { value: acute === 0 ? null : clean(1 / Math.tan(r)), exact: exact ? signed(CTG[acute], sinNeg !== cosNeg) : null },
  };
}

/** 150° → «5π/6»; angles that are not multiples of 15° get a decimal */
export function radians(degrees: number): string {
  if (degrees % 15 !== 0) return `≈ ${n((degrees * Math.PI) / 180)}`;
  return degrees === 0 ? '0' : piTimes(degrees, 180);
}

export function quadrant(degrees: number): string {
  const d = ((degrees % 360) + 360) % 360;
  if (d % 90 === 0) return 'на оси';
  return `${['I', 'II', 'III', 'IV'][Math.floor(d / 90)]} четверть`;
}

/** A dragged angle: whole degrees, pulled to a special angle that is close by. */
export function magnet(degrees: number): number {
  const d = ((degrees % 360) + 360) % 360;
  const near = SPECIAL_ANGLES.find((s) => Math.abs(s - d) <= 3);
  return (near ?? Math.round(d)) % 360;
}
