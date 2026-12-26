/**
 * School physics for the «Физика» tool: a table of formulas that solves for any of its quantities and shows the
 * substitution, a thrown body, and a circuit of three resistors. Pure: the screen draws what these return.
 */
import { sig } from './format.ts';

export type Values = Record<string, number>;
export interface Quantity {
  id: string;
  symbol: string;
  name: string;
  unit: string;
  /** an example value, so a result is on the screen at once */
  example: number;
}
interface Solver {
  /** the right-hand side with {id} where a quantity goes: it is shown both with letters and with numbers */
  expr: string | ((v: Values) => string);
  f: (v: Values) => number | null;
}
export interface Formula {
  id: string;
  topic: TopicId;
  name: string;
  vars: Quantity[];
  solve: Record<string, Solver>;
}

export const TOPICS = [
  { id: 'motion', name: 'Движение' },
  { id: 'force', name: 'Силы' },
  { id: 'pressure', name: 'Давление' },
  { id: 'energy', name: 'Работа и энергия' },
  { id: 'heat', name: 'Тепло' },
  { id: 'electric', name: 'Электричество' },
  { id: 'waves', name: 'Колебания и волны' },
] as const;
export type TopicId = (typeof TOPICS)[number]['id'];

const q = (id: string, symbol: string, name: string, unit: string, example: number): Quantity => ({ id, symbol, name, unit, example });
const over = (a: number, b: number): number | null => (b === 0 ? null : a / b);
const root = (x: number): number | null => (x < 0 ? null : Math.sqrt(x));

/** z = x·y */
function product(id: string, topic: TopicId, name: string, z: Quantity, x: Quantity, y: Quantity): Formula {
  return {
    id, topic, name, vars: [z, x, y],
    solve: {
      [z.id]: { expr: `{${x.id}}·{${y.id}}`, f: (v) => v[x.id]! * v[y.id]! },
      [x.id]: { expr: `{${z.id}} / {${y.id}}`, f: (v) => over(v[z.id]!, v[y.id]!) },
      [y.id]: { expr: `{${z.id}} / {${x.id}}`, f: (v) => over(v[z.id]!, v[x.id]!) },
    },
  };
}
/** z = x / y */
function ratio(id: string, topic: TopicId, name: string, z: Quantity, x: Quantity, y: Quantity): Formula {
  return {
    id, topic, name, vars: [z, x, y],
    solve: {
      [z.id]: { expr: `{${x.id}} / {${y.id}}`, f: (v) => over(v[x.id]!, v[y.id]!) },
      [x.id]: { expr: `{${z.id}}·{${y.id}}`, f: (v) => v[z.id]! * v[y.id]! },
      [y.id]: { expr: `{${x.id}} / {${z.id}}`, f: (v) => over(v[x.id]!, v[z.id]!) },
    },
  };
}
/** z = a·b·c */
function product3(id: string, topic: TopicId, name: string, z: Quantity, a: Quantity, b: Quantity, c: Quantity): Formula {
  const rest = (self: Quantity, x: Quantity, y: Quantity): Solver => ({ expr: `{${z.id}} / ({${x.id}}·{${y.id}})`, f: (v) => over(v[z.id]!, v[x.id]! * v[y.id]!) });
  return {
    id, topic, name, vars: [z, a, b, c],
    solve: {
      [z.id]: { expr: `{${a.id}}·{${b.id}}·{${c.id}}`, f: (v) => v[a.id]! * v[b.id]! * v[c.id]! },
      [a.id]: rest(a, b, c),
      [b.id]: rest(b, a, c),
      [c.id]: rest(c, a, b),
    },
  };
}

const mass = q('m', 'm', 'масса', 'кг', 2);
const g = q('g', 'g', 'ускорение свободного падения', 'м/с²', 9.8);
const force = q('F', 'F', 'сила', 'Н', 20);
const time = q('t', 't', 'время', 'с', 4);
const speed = q('v', 'v', 'скорость', 'м/с', 5);
const density = q('rho', 'ρ', 'плотность', 'кг/м³', 1000);
const volume = q('V', 'V', 'объём', 'м³', 0.002);
const heat = q('Q', 'Q', 'количество теплоты', 'Дж', 1000);
const work = q('A', 'A', 'работа', 'Дж', 600);
const amps = q('I', 'I', 'сила тока', 'А', 2);
const ohms = q('R', 'R', 'сопротивление', 'Ом', 4);
const volts = q('U', 'U', 'напряжение', 'В', 12);

export const FORMULAS: Formula[] = [
  product('uniform', 'motion', 'Равномерное движение', q('s', 's', 'путь', 'м', 100), speed, time),
  {
    id: 'accel', topic: 'motion', name: 'Скорость при равноускоренном движении',
    vars: [q('v', 'v', 'скорость', 'м/с', 14), q('v0', 'v₀', 'начальная скорость', 'м/с', 2), q('a', 'a', 'ускорение', 'м/с²', 3), time],
    solve: {
      v: { expr: '{v0} + {a}·{t}', f: (v) => v.v0! + v.a! * v.t! },
      v0: { expr: '{v} − {a}·{t}', f: (v) => v.v! - v.a! * v.t! },
      a: { expr: '({v} − {v0}) / {t}', f: (v) => over(v.v! - v.v0!, v.t!) },
      t: { expr: '({v} − {v0}) / {a}', f: (v) => { const t = over(v.v! - v.v0!, v.a!); return t === null || t < 0 ? null : t; } },
    },
  },
  {
    id: 'path', topic: 'motion', name: 'Путь при равноускоренном движении',
    vars: [q('s', 's', 'путь', 'м', 32), q('v0', 'v₀', 'начальная скорость', 'м/с', 2), q('a', 'a', 'ускорение', 'м/с²', 3), time],
    solve: {
      s: { expr: '{v0}·{t} + {a}·{t}² / 2', f: (v) => v.v0! * v.t! + (v.a! * v.t! * v.t!) / 2 },
      v0: { expr: '({s} − {a}·{t}² / 2) / {t}', f: (v) => over(v.s! - (v.a! * v.t! * v.t!) / 2, v.t!) },
      a: { expr: '2·({s} − {v0}·{t}) / {t}²', f: (v) => over(2 * (v.s! - v.v0! * v.t!), v.t! * v.t!) },
      t: {
        expr: (v) => (v.a === 0 ? '{s} / {v0}' : '(−{v0} + √({v0}² + 2·{a}·{s})) / {a}'),
        f: (v) => {
          const d = root(v.v0! * v.v0! + 2 * v.a! * v.s!);
          const t = v.a === 0 ? over(v.s!, v.v0!) : d === null ? null : (-v.v0! + d) / v.a!;
          return t === null || t < 0 ? null : t;
        },
      },
    },
  },
  product('newton', 'force', 'Второй закон Ньютона', force, mass, q('a', 'a', 'ускорение', 'м/с²', 10)),
  product('weight', 'force', 'Сила тяжести', q('F', 'F', 'сила тяжести', 'Н', 19.6), mass, g),
  product('hooke', 'force', 'Закон Гука', q('F', 'F', 'сила упругости', 'Н', 20), q('k', 'k', 'жёсткость', 'Н/м', 200), q('x', 'x', 'удлинение', 'м', 0.1)),
  product('friction', 'force', 'Сила трения', q('F', 'F', 'сила трения', 'Н', 6), q('mu', 'μ', 'коэффициент трения', '', 0.3), q('N', 'N', 'сила нормального давления', 'Н', 20)),
  product('momentum', 'force', 'Импульс тела', q('p', 'p', 'импульс', 'кг·м/с', 10), mass, speed),
  product('moment', 'force', 'Момент силы', q('M', 'M', 'момент силы', 'Н·м', 10), force, q('l', 'l', 'плечо', 'м', 0.5)),
  ratio('density', 'pressure', 'Плотность вещества', density, mass, volume),
  ratio('press', 'pressure', 'Давление твёрдого тела', q('p', 'p', 'давление', 'Па', 400), force, q('S', 'S', 'площадь', 'м²', 0.05)),
  product3('liquid', 'pressure', 'Давление жидкости', q('p', 'p', 'давление', 'Па', 19600), density, g, q('h', 'h', 'высота столба', 'м', 2)),
  product3('archimedes', 'pressure', 'Сила Архимеда', q('F', 'F', 'выталкивающая сила', 'Н', 19.6), density, g, volume),
  product('work', 'energy', 'Механическая работа', work, force, q('s', 's', 'путь', 'м', 30)),
  ratio('power', 'energy', 'Мощность', q('N', 'N', 'мощность', 'Вт', 150), work, time),
  {
    id: 'kinetic', topic: 'energy', name: 'Кинетическая энергия',
    vars: [q('E', 'E', 'энергия', 'Дж', 25), mass, speed],
    solve: {
      E: { expr: '{m}·{v}² / 2', f: (v) => (v.m! * v.v! * v.v!) / 2 },
      m: { expr: '2·{E} / {v}²', f: (v) => over(2 * v.E!, v.v! * v.v!) },
      v: { expr: '√(2·{E} / {m})', f: (v) => (v.m === 0 ? null : root((2 * v.E!) / v.m!)) },
    },
  },
  product3('potential', 'energy', 'Потенциальная энергия', q('E', 'E', 'энергия', 'Дж', 196), mass, g, q('h', 'h', 'высота', 'м', 10)),
  product3('heating', 'heat', 'Нагревание и охлаждение', q('Q', 'Q', 'количество теплоты', 'Дж', 84000), q('c', 'c', 'удельная теплоёмкость', 'Дж/(кг·°C)', 4200), mass, q('dt', 'Δt', 'изменение температуры', '°C', 10)),
  product('melting', 'heat', 'Плавление', heat, q('lambda', 'λ', 'удельная теплота плавления', 'Дж/кг', 330000), mass),
  product('boiling', 'heat', 'Парообразование', heat, q('L', 'L', 'удельная теплота парообразования', 'Дж/кг', 2300000), mass),
  product('burning', 'heat', 'Сгорание топлива', heat, q('qf', 'q', 'удельная теплота сгорания', 'Дж/кг', 27000000), mass),
  ratio('ohm', 'electric', 'Закон Ома', amps, volts, ohms),
  product('electric-power', 'electric', 'Мощность тока', q('P', 'P', 'мощность', 'Вт', 24), volts, amps),
  {
    id: 'joule', topic: 'electric', name: 'Закон Джоуля — Ленца',
    vars: [q('Q', 'Q', 'количество теплоты', 'Дж', 960), amps, ohms, q('t', 't', 'время', 'с', 60)],
    solve: {
      Q: { expr: '{I}²·{R}·{t}', f: (v) => v.I! * v.I! * v.R! * v.t! },
      I: { expr: '√({Q} / ({R}·{t}))', f: (v) => (v.R! * v.t! === 0 ? null : root(v.Q! / (v.R! * v.t!))) },
      R: { expr: '{Q} / ({I}²·{t})', f: (v) => over(v.Q!, v.I! * v.I! * v.t!) },
      t: { expr: '{Q} / ({I}²·{R})', f: (v) => over(v.Q!, v.I! * v.I! * v.R!) },
    },
  },
  {
    id: 'pendulum', topic: 'waves', name: 'Период математического маятника',
    vars: [q('T', 'T', 'период', 'с', 2), q('l', 'l', 'длина нити', 'м', 1), g],
    solve: {
      T: { expr: '2·π·√({l} / {g})', f: (v) => (v.g === 0 ? null : (() => { const r = root(v.l! / v.g!); return r === null ? null : 2 * Math.PI * r; })()) },
      l: { expr: '{g}·{T}² / (4·π²)', f: (v) => (v.g! * v.T! * v.T!) / (4 * Math.PI ** 2) },
      g: { expr: '4·π²·{l} / {T}²', f: (v) => over(4 * Math.PI ** 2 * v.l!, v.T! * v.T!) },
    },
  },
  product('wave', 'waves', 'Скорость волны', q('v', 'v', 'скорость волны', 'м/с', 340), q('lambda', 'λ', 'длина волны', 'м', 0.5), q('nu', 'ν', 'частота', 'Гц', 680)),
  {
    id: 'frequency', topic: 'waves', name: 'Период и частота',
    vars: [q('T', 'T', 'период', 'с', 0.02), q('nu', 'ν', 'частота', 'Гц', 50)],
    solve: { T: { expr: '1 / {nu}', f: (v) => over(1, v.nu!) }, nu: { expr: '1 / {T}', f: (v) => over(1, v.T!) } },
  },
];

/** 6,2·10⁵ for very large and very small numbers, four significant digits otherwise */
export function show(x: number): string {
  const size = Math.abs(x);
  if (size !== 0 && (size >= 1e7 || size < 1e-4)) {
    const [mantissa, power] = x.toExponential(3).split('e') as [string, string];
    const up = String(Number(power)).replace(/./g, (c) => '⁻⁰¹²³⁴⁵⁶⁷⁸⁹'['-0123456789'.indexOf(c)]!);
    return `${sig(Number(mantissa), 4)}·10${up}`;
  }
  return sig(x, 4);
}

export interface Solved {
  value: number;
  /** «I = U / R» */
  letters: string;
  /** «I = 12 / 4 = 3 А» */
  numbers: string;
}

/** Solve a formula for `target`; null when the numbers do not allow it (division by zero, a negative root, a negative time). */
export function solve(formula: Formula, target: string, values: Values): Solved | null {
  const solver = formula.solve[target];
  const wanted = formula.vars.find((v) => v.id === target);
  if (!solver || !wanted) return null;
  if (formula.vars.some((v) => v.id !== target && !Number.isFinite(values[v.id]))) return null;
  const value = solver.f(values);
  if (value === null || !Number.isFinite(value)) return null;
  const expr = typeof solver.expr === 'function' ? solver.expr(values) : solver.expr;
  const symbol = (id: string): string => formula.vars.find((v) => v.id === id)!.symbol;
  const number = (id: string): string => (values[id]! < 0 ? `(${show(values[id]!)})` : show(values[id]!));
  const unit = wanted.unit ? ` ${wanted.unit}` : '';
  return {
    value,
    letters: `${wanted.symbol} = ${expr.replace(/\{(\w+)\}/g, (_, id) => symbol(id))}`,
    numbers: `${wanted.symbol} = ${expr.replace(/\{(\w+)\}/g, (_, id) => number(id))} = ${show(value)}${unit}`,
  };
}

/** what a person typed: «9,8», «−2», «1e3»; NaN when it is not a number */
export function parse(text: string): number {
  const t = text.trim().replace(/\s+/g, '').replace(',', '.').replace('−', '-');
  return t === '' ? Number.NaN : Number(t);
}

// ── a thrown body ───────────────────────────────────────────────────────────────────────────────────────────────

export const PLANETS = [
  { id: 'earth', name: 'Земля', g: 9.8 },
  { id: 'moon', name: 'Луна', g: 1.62 },
  { id: 'mars', name: 'Марс', g: 3.71 },
  { id: 'jupiter', name: 'Юпитер', g: 24.8 },
] as const;

export interface Throw {
  /** speed, m/s */
  v: number;
  /** angle above the horizon, degrees */
  angle: number;
  /** starting height, m */
  h: number;
  g: number;
}

export function flight({ v, angle, h, g: gravity }: Throw) {
  const a = (angle * Math.PI) / 180;
  const vx = Math.abs(Math.cos(a)) < 1e-12 ? 0 : v * Math.cos(a);
  const vy = v * Math.sin(a);
  const time = (vy + Math.sqrt(vy * vy + 2 * gravity * h)) / gravity;
  return {
    vx,
    vy,
    time,
    range: vx * time,
    apex: h + (vy > 0 ? (vy * vy) / (2 * gravity) : 0),
    landing: Math.sqrt(v * v + 2 * gravity * h),
    at: (t: number): { x: number; y: number; vx: number; vy: number } => ({ x: vx * t, y: Math.max(0, h + vy * t - (gravity * t * t) / 2), vx, vy: vy - gravity * t }),
  };
}

// ── three resistors ─────────────────────────────────────────────────────────────────────────────────────────────

export type Wiring = 'series' | 'parallel' | 'mixed';
export interface Resistor {
  r: number;
  u: number;
  i: number;
  p: number;
}

/** mixed: R1 in series with R2 ∥ R3 */
export function circuit(wiring: Wiring, U: number, R: [number, number, number]) {
  const [r1, r2, r3] = R;
  const pair = (r2 * r3) / (r2 + r3);
  const total = wiring === 'series' ? r1 + r2 + r3 : wiring === 'parallel' ? 1 / (1 / r1 + 1 / r2 + 1 / r3) : r1 + pair;
  const current = U / total;
  const each = R.map((r, n): Resistor => {
    const u = wiring === 'series' ? current * r : wiring === 'parallel' ? U : n === 0 ? current * r : U - current * r1;
    const i = u / r;
    return { r, u, i, p: u * i };
  }) as [Resistor, Resistor, Resistor];
  return { total, current, power: U * current, each };
}
