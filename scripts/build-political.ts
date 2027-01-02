/**
 * Builds src/web/lab/political.json, the political layer of «Карты», from Natural Earth (public domain).
 *
 *   node scripts/build-political.ts <directory with the geojson files of github.com/nvkelso/natural-earth-vector>
 *
 * Needed there: ne_10m_admin_0_countries_rus (the set's Russian point of view: Abkhazia and South Ossetia are separate,
 * Kosovo is part of Serbia, Taiwan of China, Crimea of Russia), ne_10m_admin_0_disputed_areas,
 * ne_10m_admin_1_states_provinces and ne_10m_populated_places.
 *
 * The set predates September 2022: the Donetsk, Luhansk, Zaporizhzhia and Kherson regions are taken from its admin-1
 * layer and joined to Russia, as on official Russian maps (Russian law requires it of a map distributed there; Ukraine
 * and most states do not recognise it). The app says whose position the borders follow. Names, capitals, areas of
 * dispute and their wording are chosen here by hand.
 *
 * Borders are cut into shared arcs before they are simplified, so that neighbours never drift apart.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PackedCountry, PackedDisputed, PoliticalFile } from '../src/shared/lab/political.ts';

type Pos = [number, number];
interface Feature {
  properties: Record<string, unknown>;
  geometry: { type: string; coordinates: unknown } | null;
}

const dir = process.argv[2];
if (!dir) {
  console.error('usage: node scripts/build-political.ts <natural-earth geojson directory>');
  process.exit(2);
}
const load = (name: string): Feature[] => (JSON.parse(readFileSync(join(dir, `${name}.geojson`), 'utf8')) as { features: Feature[] }).features;
const admin0 = load('ne_10m_admin_0_countries_rus');
const admin1 = load('ne_10m_admin_1_states_provinces');
const disputedLayer = load('ne_10m_admin_0_disputed_areas');
const populated = load('ne_10m_populated_places');

const prop = (f: Feature, name: string): string => String(f.properties[name] ?? f.properties[name.toLowerCase()] ?? '');

/** polygons of a feature: each is an outer ring followed by its holes */
const polygons = (f: Feature): Pos[][][] => {
  const g = f.geometry;
  if (!g) return [];
  if (g.type === 'Polygon') return [g.coordinates as Pos[][]];
  if (g.type === 'MultiPolygon') return g.coordinates as Pos[][][];
  return [];
};

// ─── what every country is called ────────────────────────────────────────────

/** the set's own codes of pieces without names, and what to do with them */
const NAMELESS: Record<string, string> = { B38: 'AZE', PFA: 'CHN', KOD: 'KOR', B92: 'BRA' };
const RENAME: Record<string, string> = { B35: 'ABK', B37: 'OST' };
/** regions joined to Russia */
const JOINED = ['Донецкая область', 'Луганская область', 'Запорожская область', 'Херсонская область'];
/** not countries to list: ice, no man's land and specks that are only areas of dispute */
const SKIP = new Set(['BRT', 'BRI', 'SCR', 'PGA']);

const NAMES: Record<string, [string, string?]> = {
  CHN: ['Китай', 'Китайская Народная Республика'], HTI: ['Гаити', 'Республика Гаити'], KOR: ['Южная Корея', 'Республика Корея'],
  PRK: ['КНДР', 'Корейская Народно-Демократическая Республика'], ARE: ['ОАЭ', 'Объединённые Арабские Эмираты'],
  COD: ['ДР Конго', 'Демократическая Республика Конго'], COG: ['Республика Конго'], CAF: ['ЦАР', 'Центральноафриканская Республика'],
  SYC: ['Сейшелы', 'Сейшельские Острова'], BHS: ['Багамы', 'Багамские Острова'], BMU: ['Бермуды', 'Бермудские Острова'],
  IMN: ['Остров Мэн'], CYM: ['Каймановы острова'], HKG: ['Гонконг'], MAC: ['Макао'], PSX: ['Палестина'], SAH: ['Западная Сахара'],
  ABK: ['Абхазия'], OST: ['Южная Осетия'], VIR: ['Виргинские острова США', 'Американские Виргинские острова'],
  VGB: ['Британские Виргинские острова'], UMI: ['Малые острова США', 'Внешние малые острова США'],
  ATF: ['Французские Южные территории', 'Французские Южные и Антарктические территории'], SGS: ['Южная Георгия', 'Южная Георгия и Южные Сандвичевы острова'],
  HMD: ['Остров Херд', 'Остров Херд и острова Макдональд'], CSI: ['Острова Кораллового моря'],
  IOA: ['Остров Рождества и Кокосовые острова', 'Австралийские территории в Индийском океане'], IOT: ['Чагос', 'Британская территория в Индийском океане'],
  WSB: ['Акротири', 'Акротири — военная база Великобритании на Кипре'], ESB: ['Декелия', 'Декелия — военная база Великобритании на Кипре'],
  MNP: ['Северные Марианские острова'], FLK: ['Фолклендские острова'], SHN: ['Остров Святой Елены'],
  ATA: ['Антарктида'],
};

/** territories and whose they are (with the word for the card) */
const TERRITORY: Record<string, [string, string]> = {
  GRL: ['DNK', 'автономная территория'], FRO: ['DNK', 'автономная территория'], ALD: ['FIN', 'автономия'],
  HKG: ['CHN', 'особый административный район'], MAC: ['CHN', 'особый административный район'],
  ABW: ['NLD', 'самоуправляемая страна в составе королевства'], CUW: ['NLD', 'самоуправляемая страна в составе королевства'], SXM: ['NLD', 'самоуправляемая страна в составе королевства'],
  COK: ['NZL', 'в свободной ассоциации'], NIU: ['NZL', 'в свободной ассоциации'],
  NCL: ['FRA', 'заморская территория'], PYF: ['FRA', 'заморская территория'], SPM: ['FRA', 'заморская территория'], BLM: ['FRA', 'заморская территория'],
  MAF: ['FRA', 'заморская территория'], WLF: ['FRA', 'заморская территория'], ATF: ['FRA', 'заморская территория'], CLP: ['FRA', 'заморская территория'],
  GIB: ['GBR', 'заморская территория'], FLK: ['GBR', 'заморская территория'], BMU: ['GBR', 'заморская территория'], CYM: ['GBR', 'заморская территория'],
  VGB: ['GBR', 'заморская территория'], AIA: ['GBR', 'заморская территория'], MSR: ['GBR', 'заморская территория'], TCA: ['GBR', 'заморская территория'],
  SHN: ['GBR', 'заморская территория'], PCN: ['GBR', 'заморская территория'], SGS: ['GBR', 'заморская территория'], IOT: ['GBR', 'заморская территория'],
  WSB: ['GBR', 'военная база'], ESB: ['GBR', 'военная база'], JEY: ['GBR', 'коронное владение'], GGY: ['GBR', 'коронное владение'], IMN: ['GBR', 'коронное владение'],
  PRI: ['USA', 'свободно присоединившееся государство'], GUM: ['USA', 'неинкорпорированная территория'], ASM: ['USA', 'неинкорпорированная территория'],
  VIR: ['USA', 'неинкорпорированная территория'], MNP: ['USA', 'содружество в составе США'], UMI: ['USA', 'владения'],
  HMD: ['AUS', 'внешняя территория'], IOA: ['AUS', 'внешние территории'], NFK: ['AUS', 'внешняя территория'], CSI: ['AUS', 'внешняя территория'], ATC: ['AUS', 'внешняя территория'],
};

// ─── the capital of each ─────────────────────────────────────────────────────

/** where the set is out of date, has several, or has none; [name, lon, lat, note] */
const CAPITALS: Record<string, [string, number, number, string?]> = {
  KAZ: ['Астана', 71.43, 51.16], BDI: ['Гитега', 29.92, -3.43], GNQ: ['Сьюдад-де-ла-Пас', 10.82, 1.59], TZA: ['Додома', 35.74, -6.17],
  ZAF: ['Претория', 28.19, -25.75, 'Парламент заседает в Кейптауне, Верховный апелляционный суд — в Блумфонтейне.'],
  BOL: ['Сукре', -65.26, -19.05, 'Правительство работает в Ла-Пасе.'], CIV: ['Ямусукро', -5.28, 6.82, 'Правительство работает в Абиджане.'],
  MMR: ['Нейпьидо', 96.11, 19.76], BEN: ['Порто-Ново', 2.63, 6.5, 'Правительство работает в Котону.'],
  LKA: ['Шри-Джаяварденепура-Котте', 79.9, 6.89, 'Крупнейший город и деловой центр — Коломбо.'], SDS: ['Джуба', 31.58, 4.85],
  NRU: ['Ярен', 166.92, -0.55, 'Официальной столицы нет: это административный центр.'], PLW: ['Нгерулмуд', 134.62, 7.5],
  ISR: ['Иерусалим', 35.21, 31.77, 'Статус города не урегулирован; большинство посольств находится в Тель-Авиве.'],
  PSX: ['Рамалла', 35.21, 31.9, 'Своей столицей Палестина провозгласила Восточный Иерусалим.'], SAH: ['Эль-Аюн', -13.2, 27.15],
  NLD: ['Амстердам', 4.9, 52.37, 'Правительство и парламент находятся в Гааге.'], MYS: ['Куала-Лумпур', 101.69, 3.14, 'Правительство работает в Путраджае.'],
  ABK: ['Сухум', 41.02, 43.0], OST: ['Цхинвал', 43.97, 42.23],
  GRL: ['Нуук', -51.73, 64.18], FRO: ['Торсхавн', -6.79, 62.01], ALD: ['Мариехамн', 19.94, 60.1], PRI: ['Сан-Хуан', -66.11, 18.46], GUM: ['Хагатна', 144.75, 13.47],
  ASM: ['Паго-Паго', -170.7, -14.28], MNP: ['Сайпан', 145.75, 15.19], VIR: ['Шарлотта-Амалия', -64.93, 18.34], VGB: ['Род-Таун', -64.62, 18.43], CYM: ['Джорджтаун', -81.38, 19.29],
  TCA: ['Коберн-Таун', -71.14, 21.46], BMU: ['Гамильтон', -64.78, 32.29], AIA: ['Валли', -63.05, 18.22], MSR: ['Брейдс', -62.21, 16.79], SHN: ['Джеймстаун', -5.72, -15.92],
  PCN: ['Адамстаун', -130.1, -25.07], FLK: ['Стэнли', -57.85, -51.69], GIB: ['Гибралтар', -5.35, 36.14], JEY: ['Сент-Хелиер', -2.11, 49.19], GGY: ['Сент-Питер-Порт', -2.54, 49.45],
  IMN: ['Дуглас', -4.48, 54.15], NCL: ['Нумеа', 166.45, -22.27], PYF: ['Папеэте', -149.57, -17.54], WLF: ['Мата-Уту', -176.17, -13.28], SPM: ['Сен-Пьер', -56.17, 46.78],
  BLM: ['Густавия', -62.85, 17.9], MAF: ['Мариго', -63.08, 18.07], ABW: ['Ораньестад', -70.03, 12.52], CUW: ['Виллемстад', -68.93, 12.11], SXM: ['Филипсбург', -63.05, 18.03],
  COK: ['Аваруа', -159.78, -21.21], NIU: ['Алофи', -169.92, -19.05], NFK: ['Кингстон', 167.96, -29.06],
};
const NO_CAPITAL = new Set(['HKG', 'MAC', 'ATA', 'ATF', 'CLP', 'HMD', 'IOA', 'IOT', 'CSI', 'ATC', 'SGS', 'UMI', 'WSB', 'ESB']);
/** states of two parts of the world */
const TWO_PARTS: Record<string, number[]> = { RUS: [0, 1], TUR: [1, 0], KAZ: [1, 0], EGY: [2, 1] };
const PART: Record<string, number> = { Europe: 0, Asia: 1, Africa: 2, 'North America': 3, 'South America': 4, Oceania: 5, Antarctica: 6 };
const OCEAN_PART: Record<string, number> = { MDV: 1, MUS: 2, SYC: 2, SHN: 2, IOT: 2, ATF: 6, CLP: 3, HMD: 6, SGS: 4 };
const NOTES: Record<string, string> = {
  ABK: 'Россия признала независимость Абхазии в 2008 году; Грузия и большинство государств считают её частью Грузии.',
  OST: 'Россия признала независимость Южной Осетии в 2008 году; Грузия и большинство государств считают её частью Грузии.',
  PSX: 'Государство Палестина признают большинство стран — членов ООН, включая Россию.',
  SAH: 'Большую часть контролирует Марокко. Окончательный статус не определён.',
  ATA: 'Не принадлежит ни одному государству: по Договору об Антарктике 1959 года используется только в мирных целях.',
};
/** Rosstat's figure; the set's is older and from another count */
const POPULATION: Record<string, [number, number]> = { RUS: [146_100_000, 2025] };

// ─── collecting the polygons of each country ─────────────────────────────────

interface Source {
  id: string;
  f: Feature | null;
  polys: Pos[][][];
}
const sources = new Map<string, Source>();
for (const f of admin0) {
  let id = String(f.properties.ADM0_A3 ?? '');
  if (!id || id === 'null') {
    const to = NAMELESS[String(f.properties.ADM0_A3_RU ?? f.properties.adm0_a3_ru)];
    if (!to) continue;
    id = to;
  } else id = RENAME[id] ?? id;
  const s = sources.get(id) ?? { id, f: null, polys: [] };
  if (f.properties.ADM0_A3) s.f = f;
  s.polys.push(...polygons(f));
  sources.set(id, s);
}
const regionsOf = (code: string): Feature[] => admin1.filter((f) => prop(f, 'adm0_a3') === code);
const ukraine = regionsOf('UKR');
const joined = ukraine.filter((f) => JOINED.includes(prop(f, 'name_ru')));
if (joined.length !== JOINED.length) throw new Error(`regions not found: ${joined.map((f) => prop(f, 'name_ru'))}`);
sources.get('RUS')!.polys.push(...joined.flatMap(polygons));
// Ukraine is what remains of its regions (the set's admin-0 outline has holes where the war lines of 2021 ran)
sources.get('UKR')!.polys = ukraine.filter((f) => !JOINED.includes(prop(f, 'name_ru'))).flatMap(polygons);

// ─── vertices, and the union of pieces that share borders ────────────────────

const points: Pos[] = [];
const ids = new Map<string, number>();
const vertex = ([x, y]: Pos): number => {
  const key = `${x.toFixed(6)},${y.toFixed(6)}`;
  let v = ids.get(key);
  if (v === undefined) {
    v = points.length;
    points.push([x, y]);
    ids.set(key, v);
  }
  return v;
};
const edgeKey = (a: number, b: number): number => (a < b ? a * 4_194_304 + b : b * 4_194_304 + a);
/** a ring as vertex numbers, without the closing repeat and without doubled points */
const ringOf = (ring: Pos[]): number[] => {
  const out: number[] = [];
  for (const p of ring) {
    const v = vertex(p);
    if (v !== out[out.length - 1]) out.push(v);
  }
  if (out.length > 1 && out[0] === out[out.length - 1]) out.pop();
  return out;
};

/** the outline of several polygons taken together: edges used twice are inside and vanish */
function union(rings: number[][]): number[][] {
  const count = new Map<number, [number, number, number]>();
  for (const r of rings) {
    for (let i = 0; i < r.length; i++) {
      const a = r[i]!;
      const b = r[(i + 1) % r.length]!;
      const k = edgeKey(a, b);
      const e = count.get(k);
      if (e) e[2]++;
      else count.set(k, [a, b, 1]);
    }
  }
  const next = new Map<number, number[]>();
  const edges = [...count.values()].filter((e) => e[2] % 2 === 1);
  for (const [a, b] of edges) {
    (next.get(a) ?? next.set(a, []).get(a)!).push(b);
    (next.get(b) ?? next.set(b, []).get(b)!).push(a);
  }
  const used = new Set<number>();
  const out: number[][] = [];
  let open = 0;
  for (const [a, b] of edges) {
    if (used.has(edgeKey(a, b))) continue;
    used.add(edgeKey(a, b));
    const ring = [a];
    let at = b;
    while (at !== a) {
      ring.push(at);
      const to = next.get(at)!.find((n) => !used.has(edgeKey(at, n)));
      if (to === undefined) break;
      used.add(edgeKey(at, to));
      at = to;
    }
    if (at === a) out.push(ring);
    else open++;
  }
  if (open) console.log(`  union: ${open} chains did not close`);
  return out;
}

interface Country {
  id: string;
  f: Feature | null;
  polys: Pos[][][];
  rings: number[][];
}
const countries: Country[] = [...sources.values()]
  .filter((s) => !SKIP.has(s.id))
  .map((s) => {
    const rings = s.polys.flatMap((p) => p.map(ringOf)).filter((r) => r.length >= 3);
    return { ...s, rings: s.id === 'RUS' || s.id === 'UKR' ? union(rings) : rings };
  });

// ─── areas, labels, extents ──────────────────────────────────────────────────

const R = 6371.0088;
const RAD = Math.PI / 180;
/** the area inside a ring on the globe, km² */
const ringArea = (ring: Pos[]): number => {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i]!;
    const [x2, y2] = ring[(i + 1) % ring.length]!;
    sum += (x2 - x1) * RAD * (2 + Math.sin(y1 * RAD) + Math.sin(y2 * RAD));
  }
  return Math.abs((sum * R * R) / 2);
};
const areaOf = (polys: Pos[][][]): number => polys.reduce((all, p) => all + ringArea(p[0]!) - p.slice(1).reduce((h, r) => h + ringArea(r), 0), 0);
const extentOf = (ring: number[]): number => {
  let [x0, y0, x1, y1] = [180, 90, -180, -90];
  for (const v of ring) {
    const [x, y] = points[v]!;
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  }
  return Math.max((x1 - x0) * Math.cos(((y0 + y1) / 2) * RAD), y1 - y0);
};

// specks of islands are dropped, but a country made of specks keeps its largest
for (const c of countries) {
  const sized = c.rings.map((r) => ({ r, size: extentOf(r) })).sort((a, b) => b.size - a.size);
  c.rings = sized.filter((s, i) => i < 14 || s.size >= 0.05).map((s) => s.r);
}

// ─── shared arcs ─────────────────────────────────────────────────────────────

const neighbours = new Map<number, Set<number>>();
const link = (a: number, b: number): void => {
  (neighbours.get(a) ?? neighbours.set(a, new Set()).get(a)!).add(b);
  (neighbours.get(b) ?? neighbours.set(b, new Set()).get(b)!).add(a);
};
for (const c of countries) for (const r of c.rings) for (let i = 0; i < r.length; i++) link(r[i]!, r[(i + 1) % r.length]!);
const junction = (v: number): boolean => neighbours.get(v)!.size !== 2;

interface Arc {
  path: number[];
  closed: boolean;
  owners: Set<number>;
  tolerance: number;
}
const arcs: Arc[] = [];
const byEdge = new Map<number, number>();
const refs: number[][][] = countries.map(() => []);
countries.forEach((c, ci) => {
  for (const r of c.rings) {
    const tolerance = Math.min(0.018, Math.max(0.0025, extentOf(r) / 60));
    const first = r.findIndex(junction);
    const pieces: { path: number[]; closed: boolean }[] = [];
    if (first < 0) pieces.push({ path: [...r, r[0]!], closed: true });
    else {
      const turned = [...r.slice(first), ...r.slice(0, first), r[first]!];
      let from = 0;
      for (let i = 1; i < turned.length; i++) {
        if (junction(turned[i]!) || i === turned.length - 1) {
          pieces.push({ path: turned.slice(from, i + 1), closed: false });
          from = i;
        }
      }
    }
    const ring: number[] = [];
    for (const p of pieces) {
      let known = byEdge.get(edgeKey(p.path[0]!, p.path[1]!));
      if (known === undefined) {
        known = arcs.length;
        arcs.push({ path: p.path, closed: p.path[0] === p.path[p.path.length - 1], owners: new Set(), tolerance });
        for (let i = 0; i + 1 < p.path.length; i++) byEdge.set(edgeKey(p.path[i]!, p.path[i + 1]!), known);
      }
      const arc = arcs[known]!;
      arc.owners.add(ci);
      arc.tolerance = Math.min(arc.tolerance, tolerance);
      // forward if the arc runs the same way; a loop looks the same either way round
      const forward = arc.closed || (arc.path[0] === p.path[0] && arc.path[1] === p.path[1]);
      ring.push(forward ? known : ~known);
    }
    refs[ci]!.push(ring);
  }
});

/** Douglas–Peucker, with longitude shrunk as it is on the globe */
function thin(path: Pos[], tol: number): Pos[] {
  if (path.length < 3) return path;
  const k = Math.cos((path[0]![1] * Math.PI) / 180);
  const keep = new Uint8Array(path.length);
  keep[0] = keep[path.length - 1] = 1;
  const stack: [number, number][] = [[0, path.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = path[a]!;
    const [bx, by] = path[b]!;
    const [dx, dy] = [(bx - ax) * k, by - ay];
    const len = dx * dx + dy * dy;
    let worst = 0;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = [(path[i]![0] - ax) * k, path[i]![1] - ay];
      const t = len ? Math.max(0, Math.min(1, (px * dx + py * dy) / len)) : 0;
      const d = Math.hypot(px - t * dx, py - t * dy);
      if (d > worst) {
        worst = d;
        at = i;
      }
    }
    if (worst > tol) {
      keep[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  return path.filter((_, i) => keep[i]);
}
const simple = arcs.map((arc) => {
  const path = arc.path.map((v) => points[v]!);
  if (!arc.closed) return thin(path, arc.tolerance);
  // a loop is halved at its farthest point, so that it cannot collapse
  const [x0, y0] = path[0]!;
  let far = 1;
  for (let i = 2; i < path.length - 1; i++) if (Math.hypot(path[i]![0] - x0, path[i]![1] - y0) > Math.hypot(path[far]![0] - x0, path[far]![1] - y0)) far = i;
  const out = [...thin(path.slice(0, far + 1), arc.tolerance), ...thin(path.slice(far), arc.tolerance).slice(1)];
  return out.length >= 4 ? out : [path[0]!, path[Math.floor(path.length / 3)]!, path[Math.floor((2 * path.length) / 3)]!, path[0]!];
});

/** thousandths of a degree, each point as the step from the one before */
const pack = (path: Pos[]): number[] => {
  const out: number[] = [];
  let px = 0;
  let py = 0;
  for (const [x, y] of path) {
    const [ix, iy] = [Math.round(x * 1000), Math.round(y * 1000)];
    if (out.length && ix === px && iy === py) continue;
    out.push(ix - px, iy - py);
    px = ix;
    py = iy;
  }
  return out;
};

// ─── colours: no two neighbours alike ────────────────────────────────────────

const COLOURS = 7;
const adjacent = countries.map(() => new Set<number>());
for (const arc of arcs) for (const a of arc.owners) for (const b of arc.owners) if (a !== b) adjacent[a]!.add(b);
const colour = new Array<number>(countries.length).fill(-1);
const used = new Array<number>(COLOURS).fill(0);
for (const i of countries.map((_, i) => i).sort((a, b) => adjacent[b]!.size - adjacent[a]!.size)) {
  const taken = new Set([...adjacent[i]!].map((j) => colour[j]));
  const free = [...Array(COLOURS).keys()].filter((k) => !taken.has(k));
  const pick = (free.length ? free : [0]).reduce((a, b) => (used[b]! < used[a]! ? b : a));
  colour[i] = pick;
  used[pick]!++;
}
// a territory wears its state's colour where no neighbour of its own does
countries.forEach((c, i) => {
  const owner = TERRITORY[c.id]?.[0];
  const j = countries.findIndex((o) => o.id === owner);
  if (j >= 0 && ![...adjacent[i]!].some((n) => colour[n] === colour[j])) colour[i] = colour[j]!;
});

// ─── the cities ──────────────────────────────────────────────────────────────

const boxes = countries.map((c) =>
  c.polys.map((p) => {
    const box = { x0: 180, y0: 90, x1: -180, y1: -90 };
    for (const [x, y] of p[0]!) {
      box.x0 = Math.min(box.x0, x);
      box.x1 = Math.max(box.x1, x);
      box.y0 = Math.min(box.y0, y);
      box.y1 = Math.max(box.y1, y);
    }
    return box;
  }),
);
const inRing = (x: number, y: number, ring: Pos[]): boolean => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
/** which country a point lies in (or, just off a coast, lies closest to) */
function countryAt(x: number, y: number, hint: string): number {
  for (let i = 0; i < countries.length; i++) {
    const polys = countries[i]!.polys;
    for (let p = 0; p < polys.length; p++) {
      const b = boxes[i]![p]!;
      if (x < b.x0 || x > b.x1 || y < b.y0 || y > b.y1) continue;
      if (inRing(x, y, polys[p]![0]!) && !polys[p]!.slice(1).some((h) => inRing(x, y, h))) return i;
    }
  }
  let best = -1;
  let near = 0.3;
  countries.forEach((c, i) => {
    c.polys.forEach((p, k) => {
      const b = boxes[i]![k]!;
      if (x < b.x0 - near || x > b.x1 + near || y < b.y0 - near || y > b.y1 + near) return;
      for (const [px, py] of p[0]!) {
        const d = Math.hypot(px - x, py - y);
        if (d < near) {
          near = d;
          best = i;
        }
      }
    });
  });
  return best >= 0 ? best : countries.findIndex((c) => c.id === hint);
}

interface City {
  name: string;
  lon: number;
  lat: number;
  country: number;
  pop: number;
  zoom: number;
  capital: boolean;
}
const RENAMED: Record<string, string> = { 'Нур-Султан': 'Астана' };
const cities: City[] = [];
for (const f of populated) {
  if (/Historic|station/i.test(prop(f, 'FEATURECLA'))) continue;
  const [lon, lat] = f.geometry!.coordinates as Pos;
  const name = prop(f, 'NAME_RU') || prop(f, 'NAME');
  const country = countryAt(lon, lat, prop(f, 'ADM0_A3'));
  if (country < 0) continue;
  cities.push({ name: RENAMED[name] ?? name, lon, lat, country, pop: Math.max(0, Math.round(Number(f.properties.POP_MAX) / 1000)), zoom: Number(f.properties.MIN_ZOOM) || 8, capital: false });
}

const capitalOf = (i: number): { city: City; note?: string } | null => {
  const id = countries[i]!.id;
  if (NO_CAPITAL.has(id)) return null;
  const hand = CAPITALS[id];
  let lon: number;
  let lat: number;
  let name: string;
  if (hand) [name, lon, lat] = hand;
  else {
    const f = populated.find((p) => prop(p, 'ADM0_A3') === id && prop(p, 'FEATURECLA') === 'Admin-0 capital');
    if (!f) return null;
    [lon, lat] = f.geometry!.coordinates as Pos;
    name = prop(f, 'NAME_RU');
  }
  // the city of that name nearby, else the one at that very spot: a suburb must not take the capital's name
  const far = (c: City): number => Math.hypot(c.lon - lon, c.lat - lat);
  const nearby = cities.filter((c) => c.country === i && far(c) < 0.25).sort((a, b) => far(a) - far(b));
  let city = nearby.find((c) => c.name === name) ?? nearby.find((c) => far(c) < 0.05);
  if (!city) {
    city = { name, lon, lat, country: i, pop: 0, zoom: 6, capital: false };
    cities.push(city);
  }
  city.name = name;
  city.capital = true;
  return { city, ...(hand?.[3] ? { note: hand[3] } : {}) };
};

// ─── areas of dispute ────────────────────────────────────────────────────────

/** [id, title, the set's pieces (by its Russian name), text, or the country it is] */
const DISPUTES: [string, string, string[], string, string?][] = [
  ['kashmir', 'Кашмир', ['Кашмир', 'Азад Кашмир', 'Гилгит-Балтистан', 'Сиачен', 'Долина Шаксгама'], 'Регион разделён: Джамму и Кашмир и Ладакхом управляет Индия, Азад Кашмиром и Гилгит-Балтистаном — Пакистан; обе страны претендуют на весь Кашмир.'],
  ['aksai-chin', 'Аксайчин', ['Аксайчин'], 'Управляется Китаем; Индия считает его частью Ладакха.'],
  ['arunachal', 'Аруначал-Прадеш', ['Аруначал-Прадеш'], 'Штат Индии; Китай считает эти земли своими и называет их Южным Тибетом.'],
  ['golan', 'Голанские высоты', ['Голанские высоты'], 'Заняты Израилем в 1967 году. ООН и Россия считают их территорией Сирии; США в 2019 году признали их израильскими.'],
  ['palestine', 'Палестинские территории', ['сектор Газа', 'Западный берег реки Иордан', 'Восточный Иерусалим'], 'Государство Палестина признают большинство стран — членов ООН, включая Россию. Значительную часть этих земель контролирует Израиль.'],
  ['kosovo', 'Косово', ['Республика Косово'], 'Провозгласило независимость в 2008 году. Её признают многие государства, но не Сербия, Россия, Китай и ряд других.'],
  ['abkhazia', 'Абхазия', ['Абхазия'], NOTES.ABK!, 'ABK'],
  ['south-ossetia', 'Южная Осетия', ['Южная Осетия'], NOTES.OST!, 'OST'],
  ['transnistria', 'Приднестровье', ['Приднестровская Молдавская Республика'], 'Самопровозглашённая республика на востоке Молдавии; ни одно государство — член ООН её не признаёт.'],
  ['north-cyprus', 'Северный Кипр', ['Турецкая Республика Северного Кипра'], 'Провозглашён в 1983 году; признаёт его только Турция. Остров разделён «зелёной линией», за которой следит ООН.'],
  ['somaliland', 'Сомалиленд', ['Сомалиленд'], 'Провозгласил независимость от Сомали в 1991 году. В декабре 2025 года его признал Израиль; Сомали и большинство стран считают его частью Сомали.'],
  ['western-sahara', 'Западная Сахара', ['Западная Сахара'], 'Большую часть контролирует Марокко, восточную — Фронт ПОЛИСАРИО, провозгласивший Сахарскую Арабскую Демократическую Республику. Переговоры под эгидой ООН идут на основе марокканского плана автономии.', 'SAH'],
  ['taiwan', 'Тайвань', ['Тайвань'], 'Управляется собственным правительством; КНР считает остров своей провинцией, и Россия поддерживает эту позицию.'],
  ['falklands', 'Фолклендские (Мальвинские) острова', ['Фолклендские острова'], 'Заморская территория Великобритании; на неё претендует Аргентина (в 1982 году из-за островов шла война).', 'FLK'],
  ['essequibo', 'Эссекибо', ['Гайана-Эссекибо'], 'Управляется Гайаной; на эти земли претендует Венесуэла. Спор рассматривает Международный суд ООН.'],
  ['halaib', 'Треугольник Халаиба', ['Треугольник Халаиба'], 'Управляется Египтом; на него претендует Судан.'],
  ['bir-tawil', 'Бир-Тавиль', ['Бир-Тавиль'], 'Участок между Египтом и Суданом, на который не претендует ни одна из стран.'],
  ['abyei', 'Абьей', ['Абьей'], 'Оспаривается Суданом и Южным Суданом.'],
  ['chagos', 'Архипелаг Чагос', ['Британская территория в Индийском океане'], 'Управляется Великобританией. По договору 2025 года должен перейти Маврикию, но договор пока не вступил в силу.', 'IOT'],
  ['gibraltar', 'Гибралтар', ['Гибралтар'], 'Заморская территория Великобритании; на неё претендует Испания.', 'GIB'],
  ['south-china-sea', 'Острова Южно-Китайского моря', ['Уэйк', 'Парасельские острова'], 'На острова Спратли и Парасельские претендуют Китай, Вьетнам, Филиппины, Малайзия и другие.'],
  ['senkaku', 'Острова Сенкаку (Дяоюйдао)', ['Сенкаку'], 'Управляются Японией; на них претендуют Китай и Тайвань.'],
  ['mayotte', 'Майотта', ['Майотта'], 'Заморский департамент Франции; на него претендуют Коморы.'],
];
const dispute = (name: string): Feature[] => disputedLayer.filter((f) => prop(f, 'NAME_RU') === name && !/Lease|Overlay/.test(prop(f, 'TYPE')) && !(name === 'Уэйк' && prop(f, 'ADM0_A3') !== 'PGA'));

const disputed: PackedDisputed[] = DISPUTES.map(([id, name, pieces, text, of]) => {
  const out: PackedDisputed = { id, name, text };
  if (of) {
    const i = countries.findIndex((c) => c.id === of);
    if (i < 0) throw new Error(`no country ${of}`);
    out.of = of;
    return out;
  }
  const features = pieces.flatMap(dispute);
  if (!features.length) throw new Error(`no pieces for ${id}`);
  const rings = features.flatMap(polygons).flatMap((p) => p);
  out.rings = rings.map((r) => pack(thin(r, 0.01))).filter((r) => r.length >= 6);
  return out;
});

// ─── writing it all ──────────────────────────────────────────────────────────

const packedCountries: PackedCountry[] = countries.map((c, i) => {
  const f = c.f!;
  const names = NAMES[c.id];
  const name = names?.[0] ?? String(f.properties.NAME_RU);
  const territory = TERRITORY[c.id];
  const iso = String(f.properties.ISO_A2_EH ?? '');
  const population = POPULATION[c.id] ?? [Math.round(Number(f.properties.POP_EST)), Number(f.properties.POP_YEAR)];
  const capital = capitalOf(i);
  const out: PackedCountry = {
    id: c.id,
    name,
    parts: TWO_PARTS[c.id] ?? [PART[String(f.properties.CONTINENT)] ?? OCEAN_PART[c.id] ?? 6],
    color: colour[i]!,
    area: Math.round(areaOf(c.polys)),
    label: [Math.round(Number(f.properties.LABEL_X) * 100), Math.round(Number(f.properties.LABEL_Y) * 100)],
    rings: refs[i]!,
  };
  if (names?.[1]) out.full = names[1];
  // flags: not for what would show another state's, nor for land whose status is open
  if (/^[A-Z]{2}$/.test(iso) && !['ABK', 'OST', 'SAH', 'ATA'].includes(c.id)) out.flag = iso;
  if (territory) [out.owner, out.status] = territory;
  if (population[0] > 0 && c.id !== 'ATA') [out.population, out.year] = population;
  const near = [...adjacent[i]!].map((j) => countries[j]!.id).filter((id) => TERRITORY[id]?.[0] !== c.id && TERRITORY[c.id]?.[0] !== id);
  if (near.length) out.neighbours = near;
  if (NOTES[c.id]) out.note = NOTES[c.id];
  if (capital) {
    out.capital = cities.indexOf(capital.city);
    if (capital.note) out.capitalNote = capital.note;
  }
  return out;
});

// capitals first, then by population: the order in which names get their place on the map
const order = cities.map((c, i) => [c, i] as const).sort(([a], [b]) => Number(b.capital) - Number(a.capital) || a.zoom - b.zoom || b.pop - a.pop);
const where = new Map(order.map(([, old], i) => [old, i]));
for (const c of packedCountries) if (c.capital !== undefined) c.capital = where.get(c.capital)!;

const file: PoliticalFile = {
  credit: 'Natural Earth (public domain)',
  arcs: simple.map(pack),
  countries: packedCountries,
  disputed,
  cities: order.map(([c]) => [c.name, Math.round(c.lon * 1000), Math.round(c.lat * 1000), c.country, c.pop, Math.round(c.zoom * 10), c.capital ? 1 : 0]),
};
const out = fileURLToPath(new URL('../src/web/lab/political.json', import.meta.url));
const text = JSON.stringify(file);
writeFileSync(out, `${text}\n`);
console.log(`${packedCountries.length} countries and territories, ${disputed.length} areas of dispute, ${file.cities.length} cities, ${arcs.length} arcs → ${out}: ${(text.length / 1024).toFixed(0)} KB`);
const probe: [string, number, number][] = [['Донецк', 37.8, 48.0], ['Симферополь', 34.1, 44.95], ['Запорожье', 35.14, 47.84], ['Херсон', 32.62, 46.64], ['Харьков', 36.25, 50.0], ['Итуруп', 147.9, 45.0], ['Сухум', 41.02, 43.0], ['Тайбэй', 121.56, 25.04], ['Приштина', 21.17, 42.66], ['Эль-Аюн', -13.2, 27.15], ['Голаны', 35.75, 33.0], ['Сринагар', 74.8, 34.08], ['Харгейса', 44.06, 9.56], ['Степанакерт', 46.75, 39.82], ['Кишинёв', 28.83, 47.01], ['Гавайи', -155.5, 19.6]];
console.log(probe.map(([n, x, y]) => `${n}: ${countries[countryAt(x, y, '')]?.id ?? '—'}`).join(' · '));
const missing = packedCountries.filter((c) => c.capital === undefined && !NO_CAPITAL.has(c.id)).map((c) => c.id);
if (missing.length) console.log(`  no capital: ${missing.join(', ')}`);
