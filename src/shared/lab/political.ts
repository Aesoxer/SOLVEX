/**
 * The political layer of «Карты»: countries, territories, areas of dispute and cities. The data is built from Natural
 * Earth by scripts/build-political.ts into src/web/lab/political.json, with borders as on official Russian maps.
 */

import { boundsOf, inside, project } from './maps.ts';

export interface PackedCountry {
  id: string;
  name: string;
  full?: string;
  /** parts of the world, the first is the main one */
  parts: number[];
  color: number;
  /** km², from the outline */
  area: number;
  /** where the name is written, hundredths of a degree */
  label: [number, number];
  /** arcs of each ring; ~i is arc i walked backwards */
  rings: number[][];
  flag?: string;
  /** a territory: whose it is and what it is */
  owner?: string;
  status?: string;
  population?: number;
  year?: number;
  neighbours?: string[];
  note?: string;
  /** index of the capital in the cities */
  capital?: number;
  capitalNote?: string;
}
export interface PackedDisputed {
  id: string;
  name: string;
  text: string;
  /** the area is a whole country or territory */
  of?: string;
  rings?: number[][];
}
/** name, longitude and latitude in thousandths, country, people in thousands, zoom from which it is shown ×10, capital */
export type PackedCity = [string, number, number, number, number, number, number];
export interface PoliticalFile {
  credit: string;
  /** shared borders and coasts: thousandths of a degree, each point as the step from the one before */
  arcs: number[][];
  countries: PackedCountry[];
  disputed: PackedDisputed[];
  cities: PackedCity[];
}

export const PARTS = ['Европа', 'Азия', 'Африка', 'Северная Америка', 'Южная Америка', 'Австралия и Океания', 'Антарктида'];

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
export interface Country extends Omit<PackedCountry, 'label' | 'rings' | 'capital' | 'neighbours'> {
  index: number;
  rings: Float32Array[];
  box: Box;
  /** the frame of the largest ring: what the camera turns to */
  main: Box;
  at: [number, number];
  capital?: City;
  neighbours: Country[];
}
export interface City {
  index: number;
  name: string;
  x: number;
  y: number;
  country: number;
  population: number;
  zoom: number;
  capital: boolean;
}
export interface Disputed {
  id: string;
  name: string;
  text: string;
  of?: Country;
  rings: Float32Array[];
  box: Box;
  at: [number, number];
}
export interface Political {
  countries: Country[];
  disputed: Disputed[];
  /** capitals first, then from the ones shown earliest */
  cities: City[];
  /** lines between two countries */
  borders: Float32Array[];
}

const decode = (packed: number[]): Float32Array => {
  const out = new Float32Array(packed.length);
  let lon = 0;
  let lat = 0;
  for (let i = 0; i + 1 < packed.length; i += 2) {
    lon += packed[i]!;
    lat += packed[i + 1]!;
    const [x, y] = project(lon / 1000, lat / 1000);
    out[i] = x;
    out[i + 1] = y;
  }
  return out;
};

const boxOf = (rings: Float32Array[]): Box => boundsOf({ areas: rings, lines: [], points: [] });
const middle = (b: Box): [number, number] => [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];

/** a ring put together from its arcs: the point where two meet is taken once */
function join(refs: number[], arcs: Float32Array[]): Float32Array {
  const out: number[] = [];
  for (const ref of refs) {
    const arc = arcs[ref < 0 ? ~ref : ref]!;
    for (let k = 0; k < arc.length; k += 2) {
      const i = ref < 0 ? arc.length - 2 - k : k;
      if (k === 0 && out.length) continue;
      out.push(arc[i]!, arc[i + 1]!);
    }
  }
  return Float32Array.from(out);
}

export function prepare(file: PoliticalFile): Political {
  const arcs = file.arcs.map(decode);
  const users: number[][] = arcs.map(() => []);
  file.countries.forEach((c, i) => c.rings.forEach((ring) => ring.forEach((ref) => users[ref < 0 ? ~ref : ref]!.push(i))));
  const cities: City[] = file.cities.map(([name, lon, lat, country, pop, zoom, capital], index) => {
    const [x, y] = project(lon / 1000, lat / 1000);
    return { index, name, x, y, country, population: pop * 1000, zoom: zoom / 10, capital: capital === 1 };
  });
  const countries: Country[] = file.countries.map((c, index) => {
    const rings = c.rings.map((r) => join(r, arcs));
    let main = boxOf(rings.slice(0, 1));
    for (const ring of rings) {
      const b = boxOf([ring]);
      if ((b.x1 - b.x0) * (b.y1 - b.y0) > (main.x1 - main.x0) * (main.y1 - main.y0)) main = b;
    }
    const { label, rings: _, capital, neighbours, ...rest } = c;
    return { ...rest, index, rings, box: boxOf(rings), main, at: project(label[0] / 100, label[1] / 100), neighbours: [], ...(capital === undefined ? {} : { capital: cities[capital]! }) };
  });
  const byId = new Map(countries.map((c) => [c.id, c]));
  file.countries.forEach((c, i) => {
    countries[i]!.neighbours = (c.neighbours ?? []).map((id) => byId.get(id)!).filter(Boolean);
  });
  const disputed: Disputed[] = file.disputed.map((d) => {
    const of = d.of ? byId.get(d.of) : undefined;
    const rings = of ? of.rings : (d.rings ?? []).map(decode);
    const box = of ? of.box : boxOf(rings);
    return { id: d.id, name: d.name, text: d.text, ...(of ? { of } : {}), rings, box, at: of ? of.at : middle(box) };
  });
  const borders = arcs.filter((_, i) => new Set(users[i]).size > 1);
  return { countries, disputed, cities, borders };
}

const within = (x: number, y: number, b: Box, by = 0): boolean => x >= b.x0 - by && x <= b.x1 + by && y >= b.y0 - by && y <= b.y1 + by;

/** the country under a point of the map; `reach` lets a finger hit a state too small to see */
export function countryAt(p: Political, x: number, y: number, reach = 0): Country | null {
  // specks first: they lie inside or beside big neighbours and could not be hit otherwise
  let tiny: Country | null = null;
  let near = reach;
  for (const c of p.countries) {
    if (Math.max(c.main.x1 - c.main.x0, c.main.y1 - c.main.y0) > reach) continue;
    const d = Math.hypot(c.at[0] - x, c.at[1] - y);
    if (d <= near) {
      near = d;
      tiny = c;
    }
  }
  if (tiny) return tiny;
  return p.countries.find((c) => within(x, y, c.box) && inside(x, y, c.rings)) ?? null;
}

export function disputedAt(p: Political, x: number, y: number): Disputed | null {
  return p.disputed.find((d) => within(x, y, d.box) && inside(x, y, d.rings)) ?? null;
}

// ─── names on the map and in the search ───────────────────────────────────────

const simplified = new Map<string, string>();
/** lower case, ё as е, punctuation as spaces; remembered, as every keystroke reads thousands of names */
const plain = (s: string): string => {
  let out = simplified.get(s);
  if (out === undefined) simplified.set(s, (out = s.toLocaleLowerCase('ru').replaceAll('ё', 'е').replace(/[^a-zа-я0-9]+/g, ' ').trim()));
  return out;
};

export type Found = { country: Country } | { city: City } | { dispute: Disputed };
const nameOf = (f: Found): string => ('country' in f ? f.country.name : 'city' in f ? f.city.name : f.dispute.name);
/** countries first, then areas of dispute and cities, the ones beginning with the words before the ones that only contain them */
export function search(p: Political, query: string, most = 8): Found[] {
  const q = plain(query);
  if (q.length < 2) return [];
  const rank = (name: string): number => {
    const n = plain(name);
    return n === q ? 0 : n.startsWith(q) ? 1 : ` ${n}`.includes(` ${q}`) ? 2 : n.includes(q) ? 3 : 9;
  };
  const countries = p.countries
    .map((c) => ({ c, r: Math.min(rank(c.name), c.full ? rank(c.full) : 9) }))
    .filter((x) => x.r < 9)
    .sort((a, b) => a.r - b.r || b.c.area - a.c.area);
  // a disputed area that is a country or territory of its own is found as that
  const disputed = p.disputed.filter((d) => !d.of && rank(d.name) < 9);
  const cities = p.cities
    .map((c) => ({ c, r: rank(c.name) }))
    .filter((x) => x.r < 9)
    .sort((a, b) => a.r - b.r || Number(b.c.capital) - Number(a.c.capital) || b.c.population - a.c.population);
  const out: Found[] = [...countries.map((x) => ({ country: x.c })), ...disputed.map((d) => ({ dispute: d })), ...cities.map((x) => ({ city: x.c }))];
  // an exact city name is not pushed out by countries that merely contain the letters
  out.sort((a, b) => Math.min(1, rank(nameOf(a))) - Math.min(1, rank(nameOf(b))));
  return out.slice(0, most);
}

/** regional indicator letters make the flag */
export const flagOf = (code: string | undefined): string => (code && /^[A-Z]{2}$/.test(code) ? String.fromCodePoint(...[...code].map((c) => 0x1f1a5 + c.charCodeAt(0))) : '');

const number = (n: number, digits: number): string => new Intl.NumberFormat('ru-RU', { maximumSignificantDigits: digits }).format(n);

export function peopleText(n: number): string {
  if (n >= 1e9) return `≈ ${number(n / 1e9, 3)} млрд человек`;
  if (n >= 1e6) return `≈ ${number(n / 1e6, n >= 1e7 ? 3 : 2)} млн человек`;
  if (n >= 1e4) return `≈ ${number(n / 1e3, 3)} тыс. человек`;
  return `≈ ${number(n, 2)} чел.`;
}

export function areaText(km2: number): string {
  if (km2 >= 1e6) return `≈ ${number(km2 / 1e6, 3)} млн км²`;
  if (km2 >= 1e4) return `≈ ${number(km2 / 1e3, 3)} тыс. км²`;
  if (km2 >= 10) return `≈ ${number(km2, 2)} км²`;
  return km2 >= 1 ? `≈ ${number(km2, 1)} км²` : 'меньше 1 км²';
}

/**
 * The zoom of a web map that matches this scale (CSS pixels per unit of our projection): Natural Earth says from which
 * such zoom each city is worth showing.
 */
export const webZoom = (cssScale: number): number => Math.log2((cssScale * 2 * Math.PI * 0.8707) / 256);

/** whether a city is drawn at this web zoom: capitals a little earlier than the rest, nothing on the whole world */
export const cityShown = (city: City, zoom: number): boolean => (city.capital ? zoom >= 1.7 : zoom >= 2.3 && city.zoom <= zoom + 1);
