/**
 * Geometry for the «Фигуры» tool: the formulas of plane figures and solids with their numbers put in, the triangle made of three
 * points, and the solids as curves that remember the outward normals of the surfaces they border. With those normals an edge is
 * known to be hidden exactly when every surface next to it turns its back to the viewer, so hidden edges can be drawn dashed, as in
 * a textbook. Everything here is pure: the screen only draws what these functions return.
 */
import { num } from './format.ts';

export interface Pt {
  x: number;
  y: number;
}
export type Vec = [number, number, number];
export type Mat = [Vec, Vec, Vec];

export const toRad = (d: number): number => (d * Math.PI) / 180;
export const toDeg = (r: number): number => (r * 180) / Math.PI;
const sq = (x: number): number => x * x;
const dist = (p: Pt, q: Pt): number => Math.hypot(p.x - q.x, p.y - q.y);
const SAME = 1e-9;

// ── what the screen shows for every quantity ─────────────────────────────────────────────────────────────────────

export type Kind = 'len' | 'area' | 'vol' | 'deg' | 'num';

/** One line of the result: the name, the formula, the formula with the numbers put in (when it can be written exactly), the value. */
export interface Calc {
  id: string;
  label: string;
  formula: string;
  subst?: string;
  value: number;
  kind: Kind;
}

export type Unit = 'none' | 'cm' | 'm';
export const UNITS: { id: Unit; label: string }[] = [
  { id: 'none', label: 'Без единиц' },
  { id: 'cm', label: 'см' },
  { id: 'm', label: 'м' },
];
const POWER: Record<Kind, string> = { len: '', area: '²', vol: '³', deg: '', num: '' };

export function valueText(c: Pick<Calc, 'value' | 'kind'>, unit: Unit): string {
  if (c.kind === 'deg') return `${num(c.value, 1)}°`;
  const v = num(c.value, 2);
  if (c.kind === 'num' || unit === 'none') return v;
  return `${v} ${unit === 'cm' ? 'см' : 'м'}${POWER[c.kind]}`;
}

export interface Param {
  id: string;
  /** the letter on the slider: a, b, h, r, α */
  sym: string;
  name: string;
  min: number;
  max: number;
  step: number;
  value: number;
  kind: 'len' | 'deg' | 'count';
}
const len = (id: string, name: string, min: number, max: number, step: number, value: number): Param => ({ id, sym: id, name, min, max, step, value, kind: 'len' });
const ang = (id: string, sym: string, name: string, min: number, max: number, step: number, value: number): Param => ({ id, sym, name, min, max, step, value, kind: 'deg' });
const cnt = (id: string, name: string, min: number, max: number, value: number): Param => ({ id, sym: id, name, min, max, step: 1, value, kind: 'count' });

export type Values = Record<string, number>;
export const defaults = (params: readonly Param[]): Values => Object.fromEntries(params.map((p) => [p.id, p.value]));

const f = (x: number): string => num(x, 3);

// ── the triangle ────────────────────────────────────────────────────────────────────────────────────────────────

export type ByAngle = 'acute' | 'right' | 'obtuse';
export type BySide = 'equilateral' | 'isosceles' | 'scalene';

export interface TriangleInfo {
  /** false when the three points lie on one line */
  ok: boolean;
  /** the sides opposite to A, B, C */
  a: number;
  b: number;
  c: number;
  /** the angles in degrees */
  A: number;
  B: number;
  C: number;
  perimeter: number;
  area: number;
  /** radius of the inscribed and of the circumscribed circle */
  r: number;
  R: number;
  /** the heights dropped on the sides a, b, c */
  ha: number;
  hb: number;
  hc: number;
  byAngle: ByAngle;
  bySide: BySide;
  incenter: Pt;
  circumcenter: Pt;
}

export function triangleInfo(A: Pt, B: Pt, C: Pt): TriangleInfo {
  const a2 = sq(B.x - C.x) + sq(B.y - C.y);
  const b2 = sq(C.x - A.x) + sq(C.y - A.y);
  const c2 = sq(A.x - B.x) + sq(A.y - B.y);
  const a = Math.sqrt(a2);
  const b = Math.sqrt(b2);
  const c = Math.sqrt(c2);
  const twice = Math.abs((B.x - A.x) * (C.y - A.y) - (C.x - A.x) * (B.y - A.y));
  const empty = { x: 0, y: 0 };
  if (twice < SAME) {
    return { ok: false, a, b, c, A: 0, B: 0, C: 0, perimeter: a + b + c, area: 0, r: 0, R: 0, ha: 0, hb: 0, hc: 0, byAngle: 'acute', bySide: 'scalene', incenter: empty, circumcenter: empty };
  }
  const angle = (opp2: number, s1: number, s2: number, o1: number, o2: number): number => toDeg(Math.acos(Math.max(-1, Math.min(1, (o1 + o2 - opp2) / (2 * s1 * s2)))));
  const area = twice / 2;
  const p = (a + b + c) / 2;
  const big = Math.max(a2, b2, c2);
  const rest = a2 + b2 + c2 - big;
  const byAngle: ByAngle = Math.abs(big - rest) < SAME ? 'right' : big > rest ? 'obtuse' : 'acute';
  const eq = (x: number, y: number): boolean => Math.abs(x - y) < SAME;
  const bySide: BySide = eq(a2, b2) && eq(b2, c2) ? 'equilateral' : eq(a2, b2) || eq(b2, c2) || eq(a2, c2) ? 'isosceles' : 'scalene';
  const d = 2 * (A.x * (B.y - C.y) + B.x * (C.y - A.y) + C.x * (A.y - B.y));
  const ux = ((sq(A.x) + sq(A.y)) * (B.y - C.y) + (sq(B.x) + sq(B.y)) * (C.y - A.y) + (sq(C.x) + sq(C.y)) * (A.y - B.y)) / d;
  const uy = ((sq(A.x) + sq(A.y)) * (C.x - B.x) + (sq(B.x) + sq(B.y)) * (A.x - C.x) + (sq(C.x) + sq(C.y)) * (B.x - A.x)) / d;
  return {
    ok: true,
    a,
    b,
    c,
    A: angle(a2, b, c, b2, c2),
    B: angle(b2, a, c, a2, c2),
    C: angle(c2, a, b, a2, b2),
    perimeter: 2 * p,
    area,
    r: area / p,
    R: (a * b * c) / (4 * area),
    ha: (2 * area) / a,
    hb: (2 * area) / b,
    hc: (2 * area) / c,
    byAngle,
    bySide,
    incenter: { x: (a * A.x + b * B.x + c * C.x) / (2 * p), y: (a * A.y + b * B.y + c * C.y) / (2 * p) },
    circumcenter: { x: ux, y: uy },
  };
}

export const BY_ANGLE: Record<ByAngle, string> = { acute: 'остроугольный', right: 'прямоугольный', obtuse: 'тупоугольный' };
export const BY_SIDE: Record<BySide, string> = { equilateral: 'равносторонний', isosceles: 'равнобедренный', scalene: 'разносторонний' };

/** "Прямоугольный, равнобедренный" */
export function triangleKind(t: TriangleInfo): string {
  const s = `${BY_ANGLE[t.byAngle]}, ${BY_SIDE[t.bySide]}`;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function triangleCalcs(t: TriangleInfo): Calc[] {
  if (!t.ok) return [];
  const p = t.perimeter / 2;
  return [
    { id: 'a', label: 'Сторона a (напротив A)', formula: 'a = |BC|', value: t.a, kind: 'len' },
    { id: 'b', label: 'Сторона b (напротив B)', formula: 'b = |CA|', value: t.b, kind: 'len' },
    { id: 'c', label: 'Сторона c (напротив C)', formula: 'c = |AB|', value: t.c, kind: 'len' },
    { id: 'A', label: 'Угол A', formula: 'cos A = (b² + c² − a²) / (2bc)', value: t.A, kind: 'deg' },
    { id: 'B', label: 'Угол B', formula: 'cos B = (a² + c² − b²) / (2ac)', value: t.B, kind: 'deg' },
    { id: 'C', label: 'Угол C', formula: 'cos C = (a² + b² − c²) / (2ab)', value: t.C, kind: 'deg' },
    { id: 'P', label: 'Периметр', formula: 'P = a + b + c', value: t.perimeter, kind: 'len' },
    { id: 'S', label: 'Площадь', formula: 'S = √(p(p − a)(p − b)(p − c)), p = P / 2', value: t.area, kind: 'area' },
    { id: 'r', label: 'Радиус вписанной окружности', formula: 'r = S / p', value: t.area / p, kind: 'len' },
    { id: 'R', label: 'Радиус описанной окружности', formula: 'R = abc / (4S)', value: t.R, kind: 'len' },
    { id: 'ha', label: 'Высота к стороне a', formula: 'hₐ = 2S / a', value: t.ha, kind: 'len' },
  ];
}

// ── plane figures ──────────────────────────────────────────────────────────────────────────────────────────────

export type PlaneId = 'triangle' | 'rect' | 'parallelogram' | 'rhombus' | 'trapezoid' | 'polygon' | 'circle';

export interface PlaneDef {
  id: PlaneId;
  name: string;
  params: Param[];
}

export const PLANES: PlaneDef[] = [
  { id: 'triangle', name: 'Треугольник', params: [] },
  { id: 'rect', name: 'Прямоугольник', params: [len('a', 'длина', 1, 10, 0.5, 6), len('b', 'ширина', 1, 7, 0.5, 4)] },
  { id: 'parallelogram', name: 'Параллелограмм', params: [len('a', 'основание', 2, 8, 0.5, 6), len('b', 'боковая сторона', 2, 6, 0.5, 4), ang('alpha', 'α', 'угол между сторонами', 30, 150, 5, 60)] },
  { id: 'rhombus', name: 'Ромб', params: [len('a', 'сторона', 2, 7, 0.5, 5), ang('alpha', 'α', 'острый угол', 30, 150, 5, 60)] },
  { id: 'trapezoid', name: 'Трапеция', params: [len('a', 'нижнее основание', 2, 10, 0.5, 8), len('b', 'верхнее основание', 1, 10, 0.5, 4), len('h', 'высота', 1, 6, 0.5, 3)] },
  { id: 'polygon', name: 'Правильный многоугольник', params: [cnt('n', 'число сторон', 3, 12, 6), len('a', 'сторона', 1, 5, 0.5, 3)] },
  { id: 'circle', name: 'Окружность и круг', params: [len('r', 'радиус', 1, 4, 0.5, 3), ang('phi', 'φ', 'угол сектора', 10, 360, 5, 90)] },
];

export function planeCalcs(id: PlaneId, v: Values): Calc[] {
  const a = v.a ?? 0;
  const b = v.b ?? 0;
  const h = v.h ?? 0;
  const r = v.r ?? 0;
  const n = v.n ?? 0;
  const al = v.alpha ?? 0;
  const phi = v.phi ?? 0;
  switch (id) {
    case 'triangle':
      return [];
    case 'rect':
      return [
        { id: 'S', label: 'Площадь', formula: 'S = a · b', subst: `${f(a)} · ${f(b)}`, value: a * b, kind: 'area' },
        { id: 'P', label: 'Периметр', formula: 'P = 2 · (a + b)', subst: `2 · (${f(a)} + ${f(b)})`, value: 2 * (a + b), kind: 'len' },
        { id: 'd', label: 'Диагональ', formula: 'd = √(a² + b²)', subst: `√(${f(a)}² + ${f(b)}²)`, value: Math.hypot(a, b), kind: 'len' },
      ];
    case 'parallelogram': {
      const s = Math.sin(toRad(al));
      const c = Math.cos(toRad(al));
      return [
        { id: 'h', label: 'Высота к основанию a', formula: 'h = b · sin α', subst: `${f(b)} · sin(${f(al)}°)`, value: b * s, kind: 'len' },
        { id: 'S', label: 'Площадь', formula: 'S = a · b · sin α', subst: `${f(a)} · ${f(b)} · sin(${f(al)}°)`, value: a * b * s, kind: 'area' },
        { id: 'P', label: 'Периметр', formula: 'P = 2 · (a + b)', subst: `2 · (${f(a)} + ${f(b)})`, value: 2 * (a + b), kind: 'len' },
        { id: 'd1', label: 'Диагональ напротив угла α', formula: 'd₁ = √(a² + b² − 2ab · cos α)', subst: `√(${f(a)}² + ${f(b)}² − 2 · ${f(a)} · ${f(b)} · cos(${f(al)}°))`, value: Math.sqrt(a * a + b * b - 2 * a * b * c), kind: 'len' },
        { id: 'd2', label: 'Вторая диагональ', formula: 'd₂ = √(a² + b² + 2ab · cos α)', subst: `√(${f(a)}² + ${f(b)}² + 2 · ${f(a)} · ${f(b)} · cos(${f(al)}°))`, value: Math.sqrt(a * a + b * b + 2 * a * b * c), kind: 'len' },
      ];
    }
    case 'rhombus':
      return [
        { id: 'S', label: 'Площадь', formula: 'S = a² · sin α', subst: `${f(a)}² · sin(${f(al)}°)`, value: a * a * Math.sin(toRad(al)), kind: 'area' },
        { id: 'P', label: 'Периметр', formula: 'P = 4a', subst: `4 · ${f(a)}`, value: 4 * a, kind: 'len' },
        { id: 'h', label: 'Высота', formula: 'h = a · sin α', subst: `${f(a)} · sin(${f(al)}°)`, value: a * Math.sin(toRad(al)), kind: 'len' },
        { id: 'd1', label: 'Меньшая диагональ', formula: 'd₁ = 2a · sin(α / 2)', subst: `2 · ${f(a)} · sin(${f(al / 2)}°)`, value: 2 * a * Math.sin(toRad(al / 2)), kind: 'len' },
        { id: 'd2', label: 'Большая диагональ', formula: 'd₂ = 2a · cos(α / 2)', subst: `2 · ${f(a)} · cos(${f(al / 2)}°)`, value: 2 * a * Math.cos(toRad(al / 2)), kind: 'len' },
      ];
    case 'trapezoid': {
      const leg = Math.sqrt(h * h + sq((a - b) / 2));
      return [
        { id: 'm', label: 'Средняя линия', formula: 'm = (a + b) / 2', subst: `(${f(a)} + ${f(b)}) / 2`, value: (a + b) / 2, kind: 'len' },
        { id: 'S', label: 'Площадь', formula: 'S = (a + b) / 2 · h', subst: `(${f(a)} + ${f(b)}) / 2 · ${f(h)}`, value: ((a + b) / 2) * h, kind: 'area' },
        { id: 'l', label: 'Боковая сторона (трапеция равнобедренная)', formula: 'l = √(h² + ((a − b) / 2)²)', subst: `√(${f(h)}² + ((${f(a)} − ${f(b)}) / 2)²)`, value: leg, kind: 'len' },
        { id: 'P', label: 'Периметр', formula: 'P = a + b + 2l', subst: `${f(a)} + ${f(b)} + 2 · ${f(leg)}`, value: a + b + 2 * leg, kind: 'len' },
      ];
    }
    case 'polygon': {
      const t = Math.tan(Math.PI / n);
      return [
        { id: 'ang', label: 'Угол многоугольника', formula: 'α = (n − 2) · 180° / n', subst: `(${n} − 2) · 180 / ${n}`, value: ((n - 2) * 180) / n, kind: 'deg' },
        { id: 'sum', label: 'Сумма углов', formula: '(n − 2) · 180°', subst: `(${n} − 2) · 180`, value: (n - 2) * 180, kind: 'deg' },
        { id: 'diag', label: 'Число диагоналей', formula: 'n · (n − 3) / 2', subst: `${n} · (${n} − 3) / 2`, value: (n * (n - 3)) / 2, kind: 'num' },
        { id: 'P', label: 'Периметр', formula: 'P = n · a', subst: `${n} · ${f(a)}`, value: n * a, kind: 'len' },
        { id: 'r', label: 'Радиус вписанной окружности (апофема)', formula: 'r = a / (2 · tg(180° / n))', subst: `${f(a)} / (2 · tg(π / ${n}))`, value: a / (2 * t), kind: 'len' },
        { id: 'R', label: 'Радиус описанной окружности', formula: 'R = a / (2 · sin(180° / n))', subst: `${f(a)} / (2 · sin(π / ${n}))`, value: a / (2 * Math.sin(Math.PI / n)), kind: 'len' },
        { id: 'S', label: 'Площадь', formula: 'S = n · a² / (4 · tg(180° / n))', subst: `${n} · ${f(a)}² / (4 · tg(π / ${n}))`, value: (n * a * a) / (4 * t), kind: 'area' },
      ];
    }
    case 'circle':
      return [
        { id: 'd', label: 'Диаметр', formula: 'd = 2r', subst: `2 · ${f(r)}`, value: 2 * r, kind: 'len' },
        { id: 'C', label: 'Длина окружности', formula: 'C = 2πr', subst: `2 · π · ${f(r)}`, value: 2 * Math.PI * r, kind: 'len' },
        { id: 'S', label: 'Площадь круга', formula: 'S = πr²', subst: `π · ${f(r)}²`, value: Math.PI * r * r, kind: 'area' },
        { id: 'arc', label: 'Длина дуги сектора', formula: 'l = π · r · φ / 180°', subst: `π · ${f(r)} · ${f(phi)} / 180`, value: (Math.PI * r * phi) / 180, kind: 'len' },
        { id: 'sec', label: 'Площадь сектора', formula: 'S = π · r² · φ / 360°', subst: `π · ${f(r)}² · ${f(phi)} / 360`, value: (Math.PI * r * r * phi) / 360, kind: 'area' },
        { id: 'chord', label: 'Хорда сектора', formula: 'c = 2r · sin(φ / 2)', subst: `2 · ${f(r)} · sin(${f(phi / 2)}°)`, value: 2 * r * Math.sin(toRad(phi / 2)), kind: 'len' },
      ];
  }
}

/** What to draw for a plane figure; the origin is the middle of the figure, y points up. */
export interface PlaneDrawing {
  polygons: Pt[][];
  circles: { c: Pt; r: number }[];
  /** a sector from angle `from` to `to` (radians, counter-clockwise) */
  sectors: { c: Pt; r: number; from: number; to: number }[];
  lines: { a: Pt; b: Pt; dashed?: boolean }[];
  labels: { at: Pt; text: string }[];
}

const P = (x: number, y: number): Pt => ({ x, y });

export function planeDrawing(id: PlaneId, v: Values): PlaneDrawing {
  const d: PlaneDrawing = { polygons: [], circles: [], sectors: [], lines: [], labels: [] };
  const a = v.a ?? 0;
  const b = v.b ?? 0;
  const h = v.h ?? 0;
  const r = v.r ?? 0;
  const n = v.n ?? 3;
  const al = toRad(v.alpha ?? 60);
  switch (id) {
    case 'triangle':
      break;
    case 'rect':
      d.polygons.push([P(-a / 2, -b / 2), P(a / 2, -b / 2), P(a / 2, b / 2), P(-a / 2, b / 2)]);
      d.lines.push({ a: P(-a / 2, -b / 2), b: P(a / 2, b / 2), dashed: true });
      d.labels.push({ at: P(0, -b / 2 - 0.4), text: 'a' }, { at: P(a / 2 + 0.4, 0), text: 'b' }, { at: P(a * 0.14, b * 0.1), text: 'd' });
      break;
    case 'parallelogram': {
      const dx = b * Math.cos(al);
      const dy = b * Math.sin(al);
      const left = Math.min(0, dx);
      const right = Math.max(a, a + dx);
      const mx = (left + right) / 2;
      const my = dy / 2;
      const q = (x: number, y: number): Pt => P(x - mx, y - my);
      d.polygons.push([q(0, 0), q(a, 0), q(a + dx, dy), q(dx, dy)]);
      d.lines.push({ a: q(dx, dy), b: q(dx, 0), dashed: true });
      d.labels.push({ at: q(a / 2, -0.4), text: 'a' }, { at: q(dx / 2 - 0.4, dy / 2), text: 'b' }, { at: q(dx + 0.35, dy / 2), text: 'h' });
      break;
    }
    case 'rhombus': {
      const p = a * Math.cos(al / 2);
      const q = a * Math.sin(al / 2);
      d.polygons.push([P(-p, 0), P(0, -q), P(p, 0), P(0, q)]);
      d.lines.push({ a: P(-p, 0), b: P(p, 0), dashed: true }, { a: P(0, -q), b: P(0, q), dashed: true });
      d.labels.push({ at: P(p / 2 + 0.3, q / 2 + 0.3), text: 'a' }, { at: P(p / 2, -0.35), text: 'd₂' }, { at: P(0.35, q / 2), text: 'd₁' });
      break;
    }
    case 'trapezoid':
      d.polygons.push([P(-a / 2, -h / 2), P(a / 2, -h / 2), P(b / 2, h / 2), P(-b / 2, h / 2)]);
      d.lines.push({ a: P(b / 2, h / 2), b: P(b / 2, -h / 2), dashed: true }, { a: P(-(a + b) / 4, 0), b: P((a + b) / 4, 0), dashed: true });
      d.labels.push({ at: P(0, -h / 2 - 0.4), text: 'a' }, { at: P(0, h / 2 + 0.4), text: 'b' }, { at: P(b / 2 + 0.35, 0.45), text: 'h' }, { at: P(-(a + b) / 8, -0.4), text: 'm' });
      break;
    case 'polygon': {
      const big = v.a! / (2 * Math.sin(Math.PI / n));
      const small = v.a! / (2 * Math.tan(Math.PI / n));
      const pts: Pt[] = [];
      for (let k = 0; k < n; k++) {
        const th = -Math.PI / 2 - Math.PI / n + (2 * Math.PI * k) / n;
        pts.push(P(big * Math.cos(th), big * Math.sin(th)));
      }
      d.polygons.push(pts);
      d.lines.push({ a: P(0, 0), b: P(0, -small), dashed: true }, { a: P(0, 0), b: pts[1]!, dashed: true });
      d.labels.push({ at: P(0.3, -small / 2), text: 'r' }, { at: P(pts[1]!.x / 2 + 0.3, pts[1]!.y / 2 + 0.3), text: 'R' });
      break;
    }
    case 'circle': {
      const phi = toRad(v.phi ?? 90);
      d.circles.push({ c: P(0, 0), r });
      d.sectors.push({ c: P(0, 0), r, from: 0, to: phi });
      d.lines.push({ a: P(0, 0), b: P(r, 0) }, { a: P(0, 0), b: P(r * Math.cos(phi), r * Math.sin(phi)) }, { a: P(r, 0), b: P(r * Math.cos(phi), r * Math.sin(phi)), dashed: true });
      d.labels.push({ at: P(r / 2, -0.35), text: 'r' }, { at: P(0.55 * Math.cos(phi / 2), 0.55 * Math.sin(phi / 2)), text: 'φ' });
      break;
    }
  }
  return d;
}

// ── solids ─────────────────────────────────────────────────────────────────────────────────────────────────────

export type SolidId = 'cube' | 'box' | 'prism' | 'pyramid' | 'cylinder' | 'cone' | 'sphere';

export interface SolidDef {
  id: SolidId;
  name: string;
  params: Param[];
}

export const SOLIDS: SolidDef[] = [
  { id: 'cube', name: 'Куб', params: [len('a', 'ребро', 1, 8, 0.5, 5)] },
  { id: 'box', name: 'Параллелепипед', params: [len('a', 'длина', 1, 8, 0.5, 6), len('b', 'ширина', 1, 8, 0.5, 4), len('c', 'высота', 1, 8, 0.5, 3)] },
  { id: 'prism', name: 'Призма', params: [cnt('n', 'число сторон основания', 3, 8, 3), len('a', 'сторона основания', 1, 6, 0.5, 3), len('h', 'высота', 1, 8, 0.5, 5)] },
  { id: 'pyramid', name: 'Пирамида', params: [cnt('n', 'число сторон основания', 3, 8, 4), len('a', 'сторона основания', 1, 6, 0.5, 4), len('h', 'высота', 1, 8, 0.5, 5)] },
  { id: 'cylinder', name: 'Цилиндр', params: [len('r', 'радиус', 1, 4, 0.5, 2.5), len('h', 'высота', 1, 8, 0.5, 5)] },
  { id: 'cone', name: 'Конус', params: [len('r', 'радиус', 1, 4, 0.5, 3), len('h', 'высота', 1, 8, 0.5, 4)] },
  { id: 'sphere', name: 'Шар', params: [len('r', 'радиус', 1, 5, 0.5, 3)] },
];

export function solidCalcs(id: SolidId, v: Values): Calc[] {
  const a = v.a ?? 0;
  const b = v.b ?? 0;
  const c = v.c ?? 0;
  const h = v.h ?? 0;
  const r = v.r ?? 0;
  const n = v.n ?? 3;
  switch (id) {
    case 'cube':
      return [
        { id: 'V', label: 'Объём', formula: 'V = a³', subst: `${f(a)}³`, value: a ** 3, kind: 'vol' },
        { id: 'S', label: 'Площадь поверхности', formula: 'S = 6a²', subst: `6 · ${f(a)}²`, value: 6 * a * a, kind: 'area' },
        { id: 'd', label: 'Диагональ куба', formula: 'd = a · √3', subst: `${f(a)} · √(3)`, value: a * Math.sqrt(3), kind: 'len' },
      ];
    case 'box':
      return [
        { id: 'V', label: 'Объём', formula: 'V = a · b · c', subst: `${f(a)} · ${f(b)} · ${f(c)}`, value: a * b * c, kind: 'vol' },
        { id: 'S', label: 'Площадь поверхности', formula: 'S = 2 · (ab + bc + ca)', subst: `2 · (${f(a)} · ${f(b)} + ${f(b)} · ${f(c)} + ${f(c)} · ${f(a)})`, value: 2 * (a * b + b * c + c * a), kind: 'area' },
        { id: 'd', label: 'Диагональ', formula: 'd = √(a² + b² + c²)', subst: `√(${f(a)}² + ${f(b)}² + ${f(c)}²)`, value: Math.sqrt(a * a + b * b + c * c), kind: 'len' },
      ];
    case 'prism': {
      const base = (n * a * a) / (4 * Math.tan(Math.PI / n));
      const baseText = `${n} · ${f(a)}² / (4 · tg(π / ${n}))`;
      return [
        { id: 'Sb', label: 'Площадь основания', formula: 'S₀ = n · a² / (4 · tg(180° / n))', subst: baseText, value: base, kind: 'area' },
        { id: 'V', label: 'Объём', formula: 'V = S₀ · h', subst: `${baseText} · ${f(h)}`, value: base * h, kind: 'vol' },
        { id: 'Sl', label: 'Площадь боковой поверхности', formula: 'Sбок = n · a · h', subst: `${n} · ${f(a)} · ${f(h)}`, value: n * a * h, kind: 'area' },
        { id: 'S', label: 'Площадь полной поверхности', formula: 'S = 2 · S₀ + Sбок', subst: `2 · ${baseText} + ${n} · ${f(a)} · ${f(h)}`, value: 2 * base + n * a * h, kind: 'area' },
      ];
    }
    case 'pyramid': {
      const base = (n * a * a) / (4 * Math.tan(Math.PI / n));
      const baseText = `${n} · ${f(a)}² / (4 · tg(π / ${n}))`;
      const m = a / (2 * Math.tan(Math.PI / n));
      const slant = Math.sqrt(h * h + m * m);
      const slantText = `√(${f(h)}² + (${f(a)} / (2 · tg(π / ${n})))²)`;
      return [
        { id: 'Sb', label: 'Площадь основания', formula: 'S₀ = n · a² / (4 · tg(180° / n))', subst: baseText, value: base, kind: 'area' },
        { id: 'V', label: 'Объём', formula: 'V = S₀ · h / 3', subst: `${baseText} · ${f(h)} / 3`, value: (base * h) / 3, kind: 'vol' },
        { id: 'l', label: 'Апофема боковой грани', formula: 'l = √(h² + m²), m = a / (2 · tg(180° / n))', subst: slantText, value: slant, kind: 'len' },
        { id: 'Sl', label: 'Площадь боковой поверхности', formula: 'Sбок = n · a · l / 2', subst: `${n} · ${f(a)} · ${slantText} / 2`, value: (n * a * slant) / 2, kind: 'area' },
        { id: 'S', label: 'Площадь полной поверхности', formula: 'S = S₀ + Sбок', subst: `${baseText} + ${n} · ${f(a)} · ${slantText} / 2`, value: base + (n * a * slant) / 2, kind: 'area' },
      ];
    }
    case 'cylinder':
      return [
        { id: 'V', label: 'Объём', formula: 'V = π · r² · h', subst: `π · ${f(r)}² · ${f(h)}`, value: Math.PI * r * r * h, kind: 'vol' },
        { id: 'Sl', label: 'Площадь боковой поверхности', formula: 'Sбок = 2π · r · h', subst: `2 · π · ${f(r)} · ${f(h)}`, value: 2 * Math.PI * r * h, kind: 'area' },
        { id: 'S', label: 'Площадь полной поверхности', formula: 'S = 2π · r · (r + h)', subst: `2 · π · ${f(r)} · (${f(r)} + ${f(h)})`, value: 2 * Math.PI * r * (r + h), kind: 'area' },
      ];
    case 'cone': {
      const l = Math.hypot(r, h);
      return [
        { id: 'l', label: 'Образующая', formula: 'l = √(r² + h²)', subst: `√(${f(r)}² + ${f(h)}²)`, value: l, kind: 'len' },
        { id: 'V', label: 'Объём', formula: 'V = π · r² · h / 3', subst: `π · ${f(r)}² · ${f(h)} / 3`, value: (Math.PI * r * r * h) / 3, kind: 'vol' },
        { id: 'Sl', label: 'Площадь боковой поверхности', formula: 'Sбок = π · r · l', subst: `π · ${f(r)} · √(${f(r)}² + ${f(h)}²)`, value: Math.PI * r * l, kind: 'area' },
        { id: 'S', label: 'Площадь полной поверхности', formula: 'S = π · r · (r + l)', subst: `π · ${f(r)} · (${f(r)} + √(${f(r)}² + ${f(h)}²))`, value: Math.PI * r * (r + l), kind: 'area' },
      ];
    }
    case 'sphere':
      return [
        { id: 'V', label: 'Объём', formula: 'V = 4π · r³ / 3', subst: `4 · π · ${f(r)}³ / 3`, value: (4 * Math.PI * r ** 3) / 3, kind: 'vol' },
        { id: 'S', label: 'Площадь поверхности', formula: 'S = 4π · r²', subst: `4 · π · ${f(r)}²`, value: 4 * Math.PI * r * r, kind: 'area' },
        { id: 'd', label: 'Диаметр', formula: 'd = 2r', subst: `2 · ${f(r)}`, value: 2 * r, kind: 'len' },
      ];
  }
}

// ── 3D: rotation, polyhedra, curves ────────────────────────────────────────────────────────────────────────────

/** Turn about the vertical axis by `yaw`, then tilt towards the viewer by `pitch` (radians). The viewer looks along −z. */
export function rotation(yaw: number, pitch: number): Mat {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  return [
    [cy, 0, sy],
    [sp * sy, cp, -sp * cy],
    [-cp * sy, sp, cp * cy],
  ];
}

export const apply = (m: Mat, v: Vec): Vec => [m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2], m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2], m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2]];
const sub = (p: Vec, q: Vec): Vec => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
const dot = (p: Vec, q: Vec): number => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
const unit = (p: Vec): Vec => {
  const l = Math.hypot(p[0], p[1], p[2]) || 1;
  return [p[0] / l, p[1] / l, p[2] / l];
};

/** A point of an edge together with the outward normals of the surfaces that meet there. */
export interface Sample {
  p: Vec;
  n: Vec[];
}
export type Curve = Sample[];

export interface Polyhedron {
  vertices: Vec[];
  /** every face lists its vertices in order around it */
  faces: number[][];
}

function ring(n: number, radius: number, y: number, turn = 0): Vec[] {
  return Array.from({ length: n }, (_, k) => {
    const th = turn + (2 * Math.PI * k) / n;
    return [radius * Math.cos(th), y, radius * Math.sin(th)] as Vec;
  });
}

export type PolyId = 'cube' | 'box' | 'prism' | 'pyramid';

export function polyhedron(id: PolyId, v: Values): Polyhedron {
  if (id === 'cube' || id === 'box') {
    const x = (id === 'cube' ? (v.a ?? 1) : (v.a ?? 1)) / 2;
    const z = (id === 'cube' ? (v.a ?? 1) : (v.b ?? 1)) / 2;
    const y = (id === 'cube' ? (v.a ?? 1) : (v.c ?? 1)) / 2;
    const vertices: Vec[] = [];
    for (const sy of [-1, 1]) for (const sz of [-1, 1]) for (const sx of [-1, 1]) vertices.push([sx * x, sy * y, sz * z]);
    // index = (sy + 1) * 2 + (sz + 1) / 2 * 2 ... written out below instead of computed
    const faces = [
      [0, 1, 3, 2], // bottom
      [4, 5, 7, 6], // top
      [0, 1, 5, 4], // front (z = −)
      [2, 3, 7, 6], // back (z = +)
      [0, 2, 6, 4], // left
      [1, 3, 7, 5], // right
    ];
    return { vertices, faces };
  }
  const n = Math.round(v.n ?? 3);
  const a = v.a ?? 1;
  const h = v.h ?? 1;
  const radius = a / (2 * Math.sin(Math.PI / n));
  const turn = Math.PI / 2 + Math.PI / n;
  if (id === 'prism') {
    const bottom = ring(n, radius, -h / 2, turn);
    const top = ring(n, radius, h / 2, turn);
    const faces: number[][] = [bottom.map((_, k) => n - 1 - k), top.map((_, k) => n + k)];
    for (let k = 0; k < n; k++) faces.push([k, (k + 1) % n, n + ((k + 1) % n), n + k]);
    return { vertices: [...bottom, ...top], faces };
  }
  const bottom = ring(n, radius, -h / 2, turn);
  const faces: number[][] = [bottom.map((_, k) => n - 1 - k)];
  for (let k = 0; k < n; k++) faces.push([k, (k + 1) % n, n]);
  return { vertices: [...bottom, [0, h / 2, 0]], faces };
}

/** Outward unit normals of the faces; the middle of all vertices is inside a convex solid, so it tells outside from inside. */
export function faceNormals(poly: Polyhedron): Vec[] {
  const inside: Vec = [0, 0, 0];
  for (const p of poly.vertices) {
    inside[0] += p[0] / poly.vertices.length;
    inside[1] += p[1] / poly.vertices.length;
    inside[2] += p[2] / poly.vertices.length;
  }
  return poly.faces.map((face) => {
    // Newell's method: the normal of a flat polygon from its outline
    let nx = 0;
    let ny = 0;
    let nz = 0;
    const centre: Vec = [0, 0, 0];
    face.forEach((i, k) => {
      const p = poly.vertices[i]!;
      const q = poly.vertices[face[(k + 1) % face.length]!]!;
      nx += (p[1] - q[1]) * (p[2] + q[2]);
      ny += (p[2] - q[2]) * (p[0] + q[0]);
      nz += (p[0] - q[0]) * (p[1] + q[1]);
      centre[0] += p[0] / face.length;
      centre[1] += p[1] / face.length;
      centre[2] += p[2] / face.length;
    });
    const n = unit([nx, ny, nz]);
    return dot(n, sub(centre, inside)) >= 0 ? n : ([-n[0], -n[1], -n[2]] as Vec);
  });
}

/** The edges of a polyhedron as two-point curves that know the two faces they separate. */
export function polyCurves(poly: Polyhedron): Curve[] {
  const normals = faceNormals(poly);
  const edges = new Map<string, { i: number; j: number; n: Vec[] }>();
  poly.faces.forEach((face, fi) => {
    face.forEach((i, k) => {
      const j = face[(k + 1) % face.length]!;
      const key = i < j ? `${i}-${j}` : `${j}-${i}`;
      const e = edges.get(key) ?? { i: Math.min(i, j), j: Math.max(i, j), n: [] };
      e.n.push(normals[fi]!);
      edges.set(key, e);
    });
  });
  return [...edges.values()].map((e) => [
    { p: poly.vertices[e.i]!, n: e.n },
    { p: poly.vertices[e.j]!, n: e.n },
  ]);
}

const CIRCLE = 72;

/** The curves of a solid. The round solids have outlines that depend on the point of view, so the rotation is needed. */
export function solidCurves(id: SolidId, v: Values, rot: Mat): Curve[] {
  if (id === 'cube' || id === 'box' || id === 'prism' || id === 'pyramid') return polyCurves(polyhedron(id, v));
  const r = v.r ?? 1;
  // the way we look along, written in the coordinates of the solid: the third row of the rotation
  const view: Vec = [rot[2][0], rot[2][1], rot[2][2]];
  if (id === 'sphere') {
    const great = (axisU: Vec, axisW: Vec): Curve =>
      Array.from({ length: CIRCLE + 1 }, (_, k) => {
        const th = (2 * Math.PI * k) / CIRCLE;
        const p: Vec = [r * (Math.cos(th) * axisU[0] + Math.sin(th) * axisW[0]), r * (Math.cos(th) * axisU[1] + Math.sin(th) * axisW[1]), r * (Math.cos(th) * axisU[2] + Math.sin(th) * axisW[2])];
        return { p, n: [unit(p)] };
      });
    // the outline is the great circle that is square to the view; the other two show where the sphere turns
    const u = unit(Math.abs(view[1]) < 0.99 ? [view[2], 0, -view[0]] : [1, 0, 0]);
    const w = unit([view[1] * u[2] - view[2] * u[1], view[2] * u[0] - view[0] * u[2], view[0] * u[1] - view[1] * u[0]]);
    return [great(u, w), great([1, 0, 0], [0, 0, 1]), great([1, 0, 0], [0, 1, 0])];
  }
  const h = v.h ?? 1;
  const out = (th: number): Vec => [Math.cos(th), 0, Math.sin(th)];
  // angles at which the side surface is seen edge-on: z' = A·cos θ + B·sin θ + C = 0
  const edgeOn = (slope: number): number[] => {
    const A = rot[2][0];
    const B = rot[2][2];
    const M = Math.hypot(A, B);
    if (M < 1e-9) return [];
    const q = (-slope * rot[2][1]) / M;
    if (Math.abs(q) > 1) return [];
    const phi = Math.atan2(B, A);
    return [phi + Math.acos(q), phi - Math.acos(q)];
  };
  if (id === 'cylinder') {
    const circle = (y: number, cap: Vec): Curve =>
      Array.from({ length: CIRCLE + 1 }, (_, k) => {
        const th = (2 * Math.PI * k) / CIRCLE;
        return { p: [r * Math.cos(th), y, r * Math.sin(th)] as Vec, n: [cap, out(th)] };
      });
    const sides = edgeOn(0).map((th): Curve => [
      { p: [r * Math.cos(th), -h / 2, r * Math.sin(th)], n: [out(th)] },
      { p: [r * Math.cos(th), h / 2, r * Math.sin(th)], n: [out(th)] },
    ]);
    return [circle(h / 2, [0, 1, 0]), circle(-h / 2, [0, -1, 0]), ...sides];
  }
  // cone: the side surface leans, its normal is (h·cos θ, r, h·sin θ) / l
  const l = Math.hypot(r, h);
  const lean = (th: number): Vec => [(h * Math.cos(th)) / l, r / l, (h * Math.sin(th)) / l];
  const base: Curve = Array.from({ length: CIRCLE + 1 }, (_, k) => {
    const th = (2 * Math.PI * k) / CIRCLE;
    return { p: [r * Math.cos(th), -h / 2, r * Math.sin(th)] as Vec, n: [[0, -1, 0] as Vec, lean(th)] };
  });
  const sides = edgeOn(r / h).map((th): Curve => [
    { p: [r * Math.cos(th), -h / 2, r * Math.sin(th)], n: [lean(th)] },
    { p: [0, h / 2, 0], n: [lean(th)] },
  ]);
  return [base, ...sides];
}

export interface Projected {
  /** polylines of the edges that can be seen, and of those hidden behind the solid, in the units of the solid; y points up */
  visible: Pt[][];
  hidden: Pt[][];
}

/** A sample is on the near side when one of the surfaces that meet there faces the viewer (an edge-on surface counts: it is the outline). */
const facing = (s: Sample, rot: Mat): number => Math.max(...s.n.map((n) => apply(rot, n)[2]));

export function project(curves: Curve[], rot: Mat): Projected {
  const out: Projected = { visible: [], hidden: [] };
  const flat = (s: Sample): Pt => {
    const q = apply(rot, s.p);
    return { x: q[0], y: q[1] };
  };
  for (const curve of curves) {
    let run: Pt[] = [];
    let runVisible = true;
    const flush = (): void => {
      if (run.length > 1) (runVisible ? out.visible : out.hidden).push(run);
      run = [];
    };
    for (let i = 0; i + 1 < curve.length; i++) {
      const s0 = curve[i]!;
      const s1 = curve[i + 1]!;
      const vis = (facing(s0, rot) + facing(s1, rot)) / 2 > -1e-6;
      if (run.length > 0 && vis !== runVisible) flush();
      if (run.length === 0) {
        runVisible = vis;
        run.push(flat(s0));
      }
      run.push(flat(s1));
    }
    flush();
  }
  return out;
}

/** The distance from the middle of the solid to its farthest point: what the picture has to leave room for (it does not depend on the view). */
export function solidRadius(id: SolidId, v: Values): number {
  let best = 0;
  for (const curve of solidCurves(id, v, rotation(0.7, 0.5))) for (const s of curve) best = Math.max(best, Math.hypot(...s.p));
  return best;
}
