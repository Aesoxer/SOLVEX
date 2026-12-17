import { RAW } from './elements.data.ts';
import type { RawElement } from './elements.data.ts';

export type { RawElement };

/** Position-based classes of the periodic table. The borders between metals and non-metals are conventional: tables differ on Se, Po, At. */
export type Category = 'alkali' | 'alkaline' | 'transition' | 'post' | 'metalloid' | 'nonmetal' | 'halogen' | 'noble' | 'lanthanide' | 'actinide';
export type State = 'gas' | 'liquid' | 'solid' | 'unknown';
export type Block = 's' | 'p' | 'd' | 'f';

export interface Element extends RawElement {
  /** 1..18; the f-elements (57-71, 89-103) belong to group 3 and are drawn in their own rows below the table */
  group: number;
  period: number;
  /** grid cell: rows 1-7 are the periods, row 8 is a gap, rows 9 and 10 are the lanthanides and the actinides */
  row: number;
  col: number;
  category: Category;
  block: Block;
  /** the chemistry of elements from 104 on is mostly predicted, not measured */
  predicted: boolean;
}

export const CATEGORIES: { id: Category; label: string; short: string; hint: string }[] = [
  { id: 'alkali', label: 'Щелочные металлы', short: 'Щелочные', hint: 'Группа 1, кроме водорода' },
  { id: 'alkaline', label: 'Щёлочноземельные металлы', short: 'Щёлочноземельные', hint: 'Группа 2' },
  { id: 'transition', label: 'Переходные металлы', short: 'Переходные', hint: 'd-элементы, группы 3–12' },
  { id: 'post', label: 'Постпереходные металлы', short: 'Постпереходные', hint: 'Металлы p-блока: Al, Ga, In, Sn, Tl, Pb, Bi, Po…' },
  { id: 'metalloid', label: 'Металлоиды', short: 'Металлоиды', hint: 'B, Si, Ge, As, Sb, Te' },
  { id: 'nonmetal', label: 'Неметаллы', short: 'Неметаллы', hint: 'H, C, N, O, P, S, Se' },
  { id: 'halogen', label: 'Галогены', short: 'Галогены', hint: 'Группа 17' },
  { id: 'noble', label: 'Благородные газы', short: 'Благородные газы', hint: 'Группа 18' },
  { id: 'lanthanide', label: 'Лантаноиды', short: 'Лантаноиды', hint: 'Элементы 57–71' },
  { id: 'actinide', label: 'Актиноиды', short: 'Актиноиды', hint: 'Элементы 89–103' },
];

const SETS: Record<Exclude<Category, 'transition' | 'lanthanide' | 'actinide'>, number[]> = {
  alkali: [3, 11, 19, 37, 55, 87],
  alkaline: [4, 12, 20, 38, 56, 88],
  post: [13, 31, 49, 50, 81, 82, 83, 84, 113, 114, 115, 116],
  metalloid: [5, 14, 32, 33, 51, 52],
  nonmetal: [1, 6, 7, 8, 15, 16, 34],
  halogen: [9, 17, 35, 53, 85, 117],
  noble: [2, 10, 18, 36, 54, 86, 118],
};

export function categoryOf(z: number): Category {
  if (z >= 57 && z <= 71) return 'lanthanide';
  if (z >= 89 && z <= 103) return 'actinide';
  for (const [id, zs] of Object.entries(SETS)) if (zs.includes(z)) return id as Category;
  return 'transition';
}

const PERIOD_END = [2, 10, 18, 36, 54, 86, 118];

export function periodOf(z: number): number {
  return PERIOD_END.findIndex((end) => z <= end) + 1;
}

/** Where an element is drawn. Groups follow the IUPAC numbering 1-18. */
export function cellOf(z: number): { period: number; group: number; row: number; col: number } {
  const period = periodOf(z);
  if (z >= 57 && z <= 71) return { period, group: 3, row: 9, col: z - 57 + 3 };
  if (z >= 89 && z <= 103) return { period, group: 3, row: 10, col: z - 89 + 3 };
  let group: number;
  if (z === 1) group = 1;
  else if (z === 2) group = 18;
  else if (period === 2) group = z <= 4 ? z - 2 : z + 8;
  else if (period === 3) group = z <= 12 ? z - 10 : z;
  else if (period === 4) group = z - 18;
  else if (period === 5) group = z - 36;
  else if (period === 6) group = z <= 56 ? z - 54 : z - 68;
  else group = z <= 88 ? z - 86 : z - 100;
  return { period, group, row: period, col: group };
}

function blockOf(z: number, group: number): Block {
  if ((z >= 57 && z <= 71) || (z >= 89 && z <= 103)) return 'f';
  if (z === 2) return 's';
  if (group <= 2) return 's';
  if (group >= 13) return 'p';
  return 'd';
}

export const ELEMENTS: readonly Element[] = RAW.map((r) => {
  const c = cellOf(r.z);
  return { ...r, ...c, category: categoryOf(r.z), block: blockOf(r.z, c.group), predicted: r.z >= 104 };
});

export const element = (z: number): Element | undefined => ELEMENTS[z - 1];

// ── what the table says about an element ──────────────────────────────────────────────────────────────────────

/** The state of the pure substance at a temperature (degrees Celsius, normal pressure), judged by its melting and boiling points. */
export function stateAt(e: Pick<Element, 'mp' | 'bp'>, t = 20): State {
  // arsenic sublimes at normal pressure: its "boiling point" (614 °C) lies below the melting point, which exists only under pressure
  if (e.mp !== null && e.bp !== null && e.bp < e.mp) return t < e.bp ? 'solid' : 'gas';
  if (e.mp !== null && t < e.mp) return 'solid';
  if (e.bp !== null && t >= e.bp) return 'gas';
  if (e.mp !== null && e.bp !== null) return 'liquid';
  return 'unknown';
}

export const STATE_LABEL: Record<State, string> = { gas: 'Газ', liquid: 'Жидкость', solid: 'Твёрдое вещество', unknown: 'Нет данных' };

const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const sup = (n: number): string => String(n).replace(/\d/g, (d) => SUP[Number(d)] as string);

/** "[Ar] 3d⁶ 4s²" */
export function configText(e: Pick<Element, 'core' | 'config'>): string {
  const parts = e.config.map(([orbital, n]) => `${orbital}${sup(n)}`);
  return [e.core ? `[${e.core}]` : '', ...parts].filter(Boolean).join(' ');
}

/** The number of electrons in the configuration, including those of the noble-gas core. For checks. */
export function configElectrons(e: Pick<Element, 'core' | 'config'>): number {
  const core = e.core ? (ELEMENTS.find((x) => x.sym === e.core)?.z ?? 0) : 0;
  return core + e.config.reduce((sum, [, n]) => sum + n, 0);
}

export const num = (x: number, digits = 3): string => String(Number(x.toFixed(digits))).replace('.', ',').replace('-', '−');

export function massText(e: Pick<Element, 'mass' | 'massNumber'>): string {
  return e.massNumber ? `[${e.mass}]` : num(e.mass, 4);
}

export function oxText(ox: number[]): string {
  return ox.map((n) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0')).join(', ');
}

/** Density in the unit that fits the state: g/cm³ for solids and liquids, g/L for gases (at 0 °C and 101.3 kPa). */
export function densityText(e: Pick<Element, 'density' | 'mp' | 'bp'>): string | null {
  if (e.density === null) return null;
  return stateAt(e) === 'gas' ? `${num(e.density, 4)} г/л (при 0 °C)` : `${num(e.density / 1000, 3)} г/см³`;
}

export function yearText(e: Pick<Element, 'year' | 'ancient'>): string {
  if (e.year === null) return 'неизвестно';
  return e.ancient ? 'известен с глубокой древности' : `${e.year} г.`;
}

// ── search ────────────────────────────────────────────────────────────────────────────────────────────────────
const fold = (s: string): string => s.toLowerCase().replace(/ё/g, 'е').replace(/й/g, 'и').trim();

/** Elements that match a query: an atomic number, a symbol, or the start of a Russian or English name (also "иод" for "йод"). */
export function searchElements(query: string): Element[] {
  const q = fold(query);
  if (!q) return [];
  if (/^\d+$/.test(q)) {
    const z = Number(q);
    return ELEMENTS.filter((e) => String(e.z).startsWith(q) || e.z === z).sort((a, b) => Number(b.z === z) - Number(a.z === z) || a.z - b.z);
  }
  const scored: [number, Element][] = [];
  for (const e of ELEMENTS) {
    const ru = fold(e.ru);
    const en = fold(e.en);
    const sym = e.sym.toLowerCase();
    const read = e.read ? fold(e.read) : '';
    let score = 0;
    if (sym === q) score = 100;
    else if (ru === q || en === q) score = 90;
    else if (ru.startsWith(q) || en.startsWith(q)) score = 70;
    else if (read.startsWith(q) && q.length >= 2) score = 60;
    else if (q.length >= 3 && (ru.includes(q) || en.includes(q))) score = 40;
    if (score) scored.push([score, e]);
  }
  return scored.sort((a, b) => b[0] - a[0] || a[1].z - b[1].z).map(([, e]) => e);
}

// ── colouring the table by a property ───────────────────────────────────────────────────────────────────────────
export type PropId = 'category' | 'state' | 'eneg' | 'ie' | 'density' | 'mp' | 'year';

export const PROPS: { id: PropId; label: string; unit?: string }[] = [
  { id: 'category', label: 'Категория' },
  { id: 'state', label: 'Состояние при 20 °C' },
  { id: 'eneg', label: 'Электроотрицательность' },
  { id: 'ie', label: 'Энергия ионизации', unit: 'кДж/моль' },
  { id: 'density', label: 'Плотность', unit: 'г/см³' },
  { id: 'mp', label: 'Температура плавления', unit: '°C' },
  { id: 'year', label: 'Год открытия' },
];

export type NumericProp = Exclude<PropId, 'category' | 'state'>;
type Numeric = NumericProp;

function raw(e: Element, p: Numeric): number | null {
  switch (p) {
    case 'eneg':
      return e.eneg;
    case 'ie':
      return e.ie;
    case 'density':
      return e.density === null ? null : Math.log10(e.density / 1000);
    case 'mp':
      return e.mp;
    case 'year':
      return e.year === null || e.ancient ? null : e.year;
  }
}

const EXTENT = new Map<Numeric, [number, number]>();
function extent(p: Numeric): [number, number] {
  let r = EXTENT.get(p);
  if (!r) {
    const xs = ELEMENTS.map((e) => raw(e, p)).filter((x): x is number => x !== null);
    r = [Math.min(...xs), Math.max(...xs)];
    EXTENT.set(p, r);
  }
  return r;
}

/** Where the element sits between the smallest (0) and the largest (1) value of a property; null when there is no value. */
export function scaleOf(e: Element, p: Numeric): number | null {
  const x = raw(e, p);
  if (x === null) return null;
  const [lo, hi] = extent(p);
  return hi > lo ? (x - lo) / (hi - lo) : 0;
}

/** The numbers shown under the colour bar: the real smallest and largest value of the property. */
export function rangeOf(p: Numeric): { lo: number; hi: number; log: boolean } {
  const [lo, hi] = extent(p);
  return p === 'density' ? { lo: 10 ** lo, hi: 10 ** hi, log: true } : { lo, hi, log: false };
}

/** Three significant digits with a decimal comma: 0,0000899 · 2,27 · 22,6 · 1312 */
export function sig(x: number, digits = 3): string {
  return String(Number(x.toPrecision(digits))).replace('.', ',').replace('-', '\u2212');
}

/** A value of a numeric property as it is printed on the legend and in a big cell (density in g/cm3, the way the colour scale is drawn). */
export function formatProp(p: NumericProp, x: number): string {
  switch (p) {
    case 'eneg':
      return num(x, 2);
    case 'ie':
    case 'mp':
      return num(x, 0);
    case 'density':
      return sig(x, 3);
    case 'year':
      return String(Math.round(x));
  }
}

/** The small figure printed in a big cell: what the colouring is about (the atomic mass while the table is coloured by kind). */
export function shortValue(e: Element, p: PropId): string {
  switch (p) {
    case 'category':
    case 'state':
      return massText(e);
    case 'density':
      return e.density === null ? '\u2014' : formatProp('density', e.density / 1000);
    case 'year':
      return e.year === null ? '\u2014' : e.ancient ? '\u0434\u0440\u0435\u0432\u043d.' : String(e.year);
    case 'eneg':
      return e.eneg === null ? '\u2014' : formatProp('eneg', e.eneg);
    case 'ie':
      return e.ie === null ? '\u2014' : formatProp('ie', e.ie);
    case 'mp':
      return e.mp === null ? '\u2014' : formatProp('mp', e.mp);
  }
}
