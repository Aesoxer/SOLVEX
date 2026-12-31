/**
 * Builds src/web/lab/world.json, the shapes of «Карты», from Natural Earth (public domain, naturalearthdata.com).
 *
 *   node scripts/build-maps.ts <directory with the geojson files of github.com/nvkelso/natural-earth-vector>
 *
 * Needed there: ne_50m_land, ne_50m_lakes, ne_50m_geography_regions_polys, ne_50m_rivers_lake_centerlines,
 * ne_10m_geography_regions_polys, ne_10m_geography_marine_polys, ne_10m_rivers_lake_centerlines, and (only to check the
 * hand-placed points against) ne_10m_geography_regions_points and ne_10m_geography_regions_elevation_points.
 *
 * Each place of src/shared/lab/maps.ts gets its shape by the names below; points and three outlines that the set does
 * not have are written here by hand (approximate: the map is of the whole world).
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAP_PLACES, type PackedShape, type WorldFile } from '../src/shared/lab/maps.ts';

type Pos = [number, number];
interface Feature {
  properties: Record<string, unknown>;
  geometry: { type: string; coordinates: unknown } | null;
}
type Layer = 'regions' | 'marine' | 'lakes' | 'rivers' | 'fine-rivers';
type Box = [number, number, number, number];
/** `box` picks whole parts by where they lie, `not` leaves such parts out, `clip` cuts rings by a convex outline */
type Named = { layer: Layer; names: string[]; box?: Box; not?: Box; clip?: Pos[] };
type Spec =
  | Named
  | (Named | { line: Pos[] })[]
  | { points: Pos[] }
  | { area: Pos[] }
  | { line: Pos[] }
  /** the part of the mainland inside a convex outline */
  | { cut: Pos[] };

const dir = process.argv[2];
if (!dir) {
  console.error('usage: node scripts/build-maps.ts <natural-earth geojson directory>');
  process.exit(2);
}
const load = (name: string): Feature[] => (JSON.parse(readFileSync(join(dir, `${name}.geojson`), 'utf8')) as { features: Feature[] }).features;
const land = load('ne_50m_land');
const LAYERS: Record<Layer, Feature[]> = {
  regions: load('ne_10m_geography_regions_polys'),
  marine: load('ne_10m_geography_marine_polys'),
  lakes: load('ne_50m_lakes'),
  rivers: load('ne_50m_rivers_lake_centerlines'),
  'fine-rivers': load('ne_10m_rivers_lake_centerlines'),
};

const r = (layer: Layer, names: string[], box?: Box): Named => ({ layer, names, ...(box ? { box } : {}) });
/** a rectangle as the clockwise outline `clip` wants */
const frame = (west: number, south: number, east: number, north: number): Pos[] => [[west, north], [east, north], [east, south], [west, south]];
const at = (lon: number, lat: number): { points: Pos[] } => ({ points: [[lon, lat]] });

const SPECS: Record<string, Spec> = {
  // continents and oceans
  eurasia: r('regions', ['ASIA', 'EUROPE']),
  africa: r('regions', ['AFRICA']),
  'north-america': r('regions', ['NORTH AMERICA']),
  'south-america': r('regions', ['SOUTH AMERICA']),
  antarctica: r('regions', ['ANTARCTICA']),
  australia: r('regions', ['AUSTRALIA']),
  // an ocean with its marginal seas, as the school counts them
  pacific: r('marine', ['North Pacific Ocean', 'South Pacific Ocean', 'Bering Sea', 'Sea of Okhotsk', 'Sea of Japan', 'Yellow Sea', 'East China Sea', 'South China Sea', 'Philippine Sea', 'Coral Sea', 'Tasman Sea', 'Sulu Sea', 'Celebes Sea', 'Java Sea', 'Banda Sea', 'Gulf of Alaska']),
  atlantic: r('marine', ['North Atlantic Ocean', 'South Atlantic Ocean', 'Mediterranean Sea', 'Black Sea', 'Sea of Azov', 'Baltic Sea', 'Gulf of Bothnia', 'Gulf of Finland', 'Gulf of Riga', 'North Sea', 'Caribbean Sea', 'Gulf of Mexico', 'Sargasso Sea', 'Gulf of Guinea', 'Bay of Biscay', 'Labrador Sea']),
  // the set runs it past Tasmania, whose meridian is its eastern edge
  indian: { ...r('marine', ['INDIAN OCEAN', 'Arabian Sea', 'Bay of Bengal', 'Red Sea', 'Persian Gulf', 'Andaman Sea', 'Arafura Sea', 'Timor Sea', 'Laccadive Sea', 'Mozambique Channel', 'Great Australian Bight', 'Gulf of Aden', 'Gulf of Oman']), clip: frame(10, -90, 147, 40) },
  arctic: r('marine', ['Arctic Ocean', 'Norwegian Sea', 'Greenland Sea', 'Barents Sea', 'White Sea', 'Kara Sea', 'Laptev Sea', 'East Siberian Sea', 'Chukchi Sea', 'Beaufort Sea', 'Baffin Bay']),
  southern: r('marine', ['SOUTHERN OCEAN', 'Weddell Sea', 'Ross Sea', 'Amundsen Sea', 'Bellingshausen Sea']),
  // seas, gulfs, straits
  mediterranean: r('marine', ['Mediterranean Sea']),
  black: r('marine', ['Black Sea']),
  azov: r('marine', ['Sea of Azov']),
  marmara: r('marine', ['Sea of Marmara']),
  baltic: r('marine', ['Baltic Sea', 'Gulf of Bothnia', 'Gulf of Finland', 'Gulf of Riga']),
  'north-sea': r('marine', ['North Sea']),
  norwegian: r('marine', ['Norwegian Sea']),
  barents: r('marine', ['Barents Sea']),
  white: r('marine', ['White Sea']),
  kara: r('marine', ['Kara Sea']),
  laptev: r('marine', ['Laptev Sea']),
  'east-siberian': r('marine', ['East Siberian Sea']),
  chukchi: r('marine', ['Chukchi Sea']),
  bering: r('marine', ['Bering Sea']),
  okhotsk: r('marine', ['Sea of Okhotsk']),
  japan: r('marine', ['Sea of Japan']),
  'yellow-sea': r('marine', ['Yellow Sea']),
  'east-china': r('marine', ['East China Sea']),
  'south-china': r('marine', ['South China Sea']),
  red: r('marine', ['Red Sea']),
  arabian: r('marine', ['Arabian Sea']),
  caribbean: r('marine', ['Caribbean Sea']),
  sargasso: r('marine', ['Sargasso Sea']),
  'mexico-gulf': r('marine', ['Gulf of Mexico']),
  persian: r('marine', ['Persian Gulf']),
  bengal: r('marine', ['Bay of Bengal']),
  guinea: r('marine', ['Gulf of Guinea']),
  hudson: r('marine', ['Hudson Bay']),
  biscay: r('marine', ['Bay of Biscay']),
  gibraltar: { line: [[-5.61, 36.01], [-5.45, 35.95], [-5.34, 35.9]] },
  bosporus: r('marine', ['Bosporus']),
  'bering-strait': { line: [[-169.65, 66.08], [-168.09, 65.6]] },
  mozambique: r('marine', ['Mozambique Channel']),
  drake: { area: [[-68.5, -55.9], [-62, -55.5], [-56.5, -61.5], [-63.5, -64]] },
  magellan: r('marine', ['Strait of Magellan']),
  channel: r('marine', ['English Channel']),
  malacca: r('marine', ['Strait of Malacca']),
  // rivers
  nile: r('rivers', ['Nile', 'White Nile', 'Mountain Nile', 'Victoria Nile', 'Albert Nile', 'Damietta Branch', 'Rosetta Branch']),
  congo: r('rivers', ['Congo', 'Lualaba'], [10, -14, 30, 4]),
  niger: r('rivers', ['Niger']),
  zambezi: r('fine-rivers', ['Zambezi']),
  orange: r('rivers', ['Orange'], [15, -33, 30, -27]),
  // the set stops where the estuary begins: the northern channel to the ocean is added by hand
  amazon: [r('rivers', ['Amazonas', 'Ucayali'], [-80, -18, -45, 0]), { line: [[-52.66, -1.55], [-52, -1.45], [-51.5, -1], [-51, -0.15], [-50.4, 0.2], [-49.9, 0.5]] }],
  // the set files the Paraguay river under the same name
  // and leaves a gap among the islands above Itaipu, closed by hand
  parana: [{ ...r('rivers', ['Paraná']), not: [-59, -24, -54, -14] }, { line: [[-53.79, -23.33], [-54.05, -23.7], [-54.27, -24.07]] }],
  orinoco: r('fine-rivers', ['Orinoco']),
  mississippi: r('rivers', ['Mississippi', 'Missouri'], [-115, 28, -85, 50]),
  mackenzie: r('rivers', ['Mackenzie', 'Slave'], [-140, 55, -105, 72]),
  yukon: r('rivers', ['Yukon']),
  // the set keeps only a short piece of it: the course from Lake Ontario to the gulf, by hand
  'st-lawrence': { line: [[-76.35, 44.15], [-75.75, 44.5], [-74.75, 45.02], [-73.9, 45.35], [-73.5, 45.55], [-73.1, 46.05], [-72.55, 46.33], [-71.9, 46.65], [-71.2, 46.82], [-70.7, 47.05], [-70, 47.5], [-69.3, 48.15], [-68.2, 48.9], [-66.4, 49.5]] },
  colorado: r('rivers', ['Colorado'], [-117, 30, -103, 43]),
  yangtze: [
    r('fine-rivers', ['Yangtze'], [97, 24, 123, 37]),
    r('rivers', ['Tongtian', 'Tuotuo'], [88, 24, 105, 37]),
    { line: [[119.61, 32.2], [120.2, 31.95], [120.7, 31.98], [121.2, 31.75], [121.9, 31.45]] },
  ],
  huang: r('rivers', ['Huang'], [95, 31, 120, 42]),
  mekong: r('rivers', ['Mekong'], [90, 8, 110, 35]),
  ganges: r('rivers', ['Ganges']),
  brahmaputra: r('rivers', ['Brahmaputra', 'Dihang', 'Damqogkanbab']),
  indus: r('rivers', ['Indus']),
  tigris: r('rivers', ['Tigris', 'Dicle']),
  euphrates: r('rivers', ['Euphrates', 'Firat', 'Al Furat']),
  amu: r('rivers', ['Amu Darya']),
  syr: r('rivers', ['Syr Darya']),
  ob: r('rivers', ['Ob'], [60, 50, 90, 68]),
  irtysh: r('rivers', ['Irtysh', 'Ertis']),
  yenisey: r('rivers', ['Yenisey', 'Verkhniy Yenisey'], [80, 50, 100, 73]),
  angara: r('rivers', ['Angara'], [90, 50, 110, 60]),
  lena: r('rivers', ['Lena']),
  amur: r('fine-rivers', ['Amur'], [118, 45, 142, 55]),
  kolyma: r('rivers', ['Kolyma']),
  indigirka: r('rivers', ['Indigirka']),
  volga: r('rivers', ['Volga']),
  kama: r('rivers', ['Kama']),
  oka: r('fine-rivers', ['Oka'], [34, 51, 46, 58]),
  don: r('rivers', ['Don'], [36, 46, 46, 55]),
  dnieper: r('rivers', ['Dnieper', 'Dnepre']),
  'ural-river': r('rivers', ['Ural'], [48, 45, 62, 56]),
  pechora: r('rivers', ['Pechora']),
  'north-dvina': r('rivers', ['Severnaya Dvina']),
  neva: r('rivers', ['Neva']),
  danube: r('rivers', ['Danube']),
  rhine: r('rivers', ['Rhine', 'Rhein']),
  murray: r('rivers', ['Murray']),
  darling: r('rivers', ['Darling', 'Barwon']),
  // lakes
  caspian: r('marine', ['Caspian Sea']),
  baikal: r('lakes', ['Baikal']),
  ladoga: r('lakes', ['Ladoga']),
  onega: r('lakes', ['Onega']),
  peipus: r('lakes', ['Peipus', 'Pihkva']),
  ilmen: r('lakes', ['Ilmen']),
  'taymyr-lake': r('lakes', ['Taymyr']),
  balkhash: r('lakes', ['Balkhash']),
  issyk: r('lakes', ['Issyk-Kul']),
  aral: r('lakes', ['North Aral Sea', 'South Aral Sea']),
  dead: r('lakes', ['Dead Sea']),
  van: r('lakes', ['Van']),
  sevan: r('lakes', ['Sevan']),
  'victoria-lake': r('lakes', ['Nyanza'], [30, -4, 36, 2]),
  tanganyika: r('lakes', ['Tanganyika']),
  malawi: r('lakes', ['Malawi']),
  chad: r('lakes', ['Chad']),
  turkana: r('lakes', ['Turkana']),
  tana: r('lakes', ['Tana'], [35, 10, 39, 14]),
  superior: r('lakes', ['Superior'], [-95, 45, -83, 50]),
  michigan: r('lakes', ['Michigan']),
  huron: r('lakes', ['Huron']),
  erie: r('lakes', ['Erie']),
  ontario: r('lakes', ['Ontario'], [-80, 43, -76, 45]),
  'great-bear': r('lakes', ['Great Bear']),
  'great-slave': r('lakes', ['Great Slave']),
  winnipeg: r('lakes', ['Winnipeg']),
  'great-salt': r('lakes', ['Great Salt']),
  nicaragua: r('lakes', ['Nicaragua']),
  titicaca: r('lakes', ['Titicaca']),
  eyre: r('lakes', ['Eyre North', 'Eyre South']),
  geneva: r('lakes', ['Geneva'], [5, 45, 8, 47]),
  balaton: r('lakes', ['Balaton']),
  khanka: r('lakes', ['Khanka']),
  // mountains
  himalayas: r('regions', ['HIMALAYAS']),
  tibet: r('regions', ['PLATEAU OF TIBET']),
  karakoram: r('regions', ['KARAKORAM RA.']),
  pamir: r('regions', ['PAMIRS']),
  tianshan: r('regions', ['TIAN SHAN']),
  kunlun: r('regions', ['KUNLUN MOUNTAINS']),
  hindukush: r('regions', ['HINDU KUSH']),
  altai: r('regions', ['ALTAY MOUNTAINS']),
  sayan: r('regions', ['EASTERN SAYAN MTS.', 'Western Sayan Mts.']),
  'ural-mountains': r('regions', ['URAL MOUNTAINS']),
  caucasus: r('regions', ['CAUCASUS MTS.']),
  verkhoyansk: r('regions', ['VERKHOYANSK RANGE']),
  chersky: r('regions', ['CHERSKIY RANGE']),
  sikhote: r('regions', ['SIKHOTE-ALIN’ RANGE']),
  stanovoy: r('regions', ['STANOVOY RANGE']),
  zagros: r('regions', ['ZAGROS MOUNTAINS']),
  alps: r('regions', ['ALPS'], [3, 43, 18, 49]),
  pyrenees: r('regions', ['PYRENEES']),
  apennines: r('regions', ['APPENNINI']),
  carpathians: r('regions', ['CARPATHIAN MOUNTAINS']),
  scandes: r('regions', ['KJØLEN MOUNTAINS']),
  atlas: r('regions', ['ATLAS MOUNTAINS', 'HAUT ATLAS', 'ATLAS SAHARIEN', 'Anti Atlas']),
  ethiopian: r('regions', ['ETHIOPIAN HIGHLANDS']),
  drakensberg: r('regions', ['DRAKENSBERG']),
  cordillera: r('regions', ['ROCKY MOUNTAINS', 'BROOKS RANGE', 'ALASKA RANGE', 'COAST MOUNTAINS', 'CASCADE RANGE', 'SIERRA NEVADA', 'SIERRA MADRE OCCIDENTAL', 'SIERRA MADRE ORIENTAL', 'MACKENZIE MTS.'], [-170, 14, -95, 72]),
  appalachians: r('regions', ['APPALACHIAN MTS.']),
  andes: r('regions', ['ANDES']),
  dividing: r('regions', ['GREAT DIVIDING RANGE']),
  transantarctic: r('regions', ['Transantarctic Mountains']),
  // plains and plateaus
  'east-european': { area: [[20, 54.5], [21, 57], [24, 59.3], [30, 60], [32, 63.5], [37, 65], [44, 67], [54, 68.3], [62, 67], [59, 63], [57.5, 58], [58, 54], [59, 51], [52, 47], [47.5, 46], [44, 44.6], [39, 46.5], [33, 46.6], [30, 46], [27, 47.5], [24, 49.2], [19, 50.3], [18.5, 54]] },
  'central-russian': r('regions', ['CENTRAL RUSSIAN UPLAND']),
  // the set runs it on to the Urals: the East European Plain is a place of its own here
  'north-european': { ...r('regions', ['NORTHERN EUROPEAN PLAIN']), clip: frame(-10, 40, 24, 75) },
  'west-siberian': r('regions', ['WESTERN SIBERIAN PLAIN']),
  'central-siberian': r('regions', ['CENTRAL SIBERIAN PLATEAU']),
  'north-siberian': r('regions', ['NORTH SIBERIAN LOWLAND']),
  'caspian-lowland': r('regions', ['CASPIAN DEPRESSION']),
  turan: r('regions', ['TURAN LOWLAND']),
  kazakh: r('regions', ['KAZAKH UPLAND']),
  'china-plain': r('regions', ['NORTH CHINA PLAIN']),
  'indo-gangetic': r('regions', ['GANGES PLAIN']),
  deccan: r('regions', ['DECCAN PLATEAU']),
  'great-plains': r('regions', ['GREAT PLAINS']),
  'amazon-basin': r('regions', ['AMAZON BASIN']),
  pampas: r('regions', ['PAMPAS']),
  'brazil-highlands': r('regions', ['BRAZILIAN HIGHLANDS', 'PLANALTO CENTRAL']),
  'guiana-highlands': r('regions', ['GUIANA HIGHLANDS']),
  'congo-basin': r('regions', ['CONGO BASIN']),
  // deserts
  // cut off in the south, where the set takes in the savanna of the Sudan too
  sahara: { ...r('regions', ['SAHARA']), clip: frame(-20, 15, 40, 40) },
  libyan: { ...r('regions', ['LIBYAN DESERT']), clip: frame(10, 19, 40, 40) },
  kalahari: r('regions', ['KALAHARI DESERT']),
  namib: r('regions', ['NAMIB DESERT']),
  rub: r('regions', ['RUB’ AL KHALI']),
  syrian: r('regions', ['SYRIAN DESERT']),
  thar: r('regions', ['THAR DESERT']),
  // south of the Amu Darya, as the atlas draws it
  karakum: { ...r('regions', ['GARAGUM DESERT']), clip: frame(45, 30, 75, 42.3) },
  kyzylkum: r('regions', ['QIZILQUM DESERT']),
  taklamakan: r('regions', ['TAKLIMAKAN DESERT']),
  gobi: r('regions', ['GOBI DESERT']),
  'great-sandy': r('regions', ['GREAT SANDY DESERT']),
  'victoria-desert': r('regions', ['GREAT VICTORIA DESERT']),
  atacama: r('regions', ['DESIERTO DE ATACAMA']),
  // islands
  greenland: r('regions', ['GREENLAND']),
  'new-guinea': r('regions', ['NEW GUINEA']),
  borneo: r('regions', ['BORNEO']),
  madagascar: r('regions', ['MADAGASCAR']),
  baffin: r('regions', ['BAFFIN ISLAND']),
  sumatra: r('regions', ['SUMATRA']),
  java: r('regions', ['JAVA'], [105, -9, 115, -5]),
  britain: r('regions', ['GREAT BRITAIN']),
  ireland: r('regions', ['IRELAND']),
  iceland: r('regions', ['ICELAND']),
  'novaya-zemlya': r('regions', ['NOVAYA ZEMLYA']),
  'severnaya-zemlya': r('regions', ['SEVERNAYA ZEMLYA']),
  sakhalin: r('regions', ['SAKHALIN']),
  honshu: r('regions', ['HONSHÜ']),
  hokkaido: r('regions', ['HOKKAIDÖ']),
  'sri-lanka': r('regions', ['SRI LANKA']),
  tasmania: r('regions', ['TASMANIA']),
  'new-zealand': r('regions', ['NORTH ISLAND', 'SOUTH ISLAND'], [165, -48, 180, -33]),
  cuba: r('regions', ['CUBA']),
  'tierra-del-fuego': r('regions', ['TIERRA DEL FUEGO']),
  // peninsulas
  arabia: r('regions', ['ARABIAN PENINSULA']),
  // the peninsula, without the north of the subcontinent
  hindustan: { ...r('regions', ['INDIA']), clip: frame(60, 0, 95, 24) },
  indochina: r('regions', ['INDOCHINA PENINSULA']),
  'malacca-peninsula': r('regions', ['MALAY PENINSULA']),
  korea: r('regions', ['KOREA']),
  kamchatka: r('regions', ['KAMCHATKA PENINSULA']),
  chukotka: r('regions', ['CHUKCHI PENINSULA']),
  taymyr: r('regions', ['TAYMYR PENINSULA']),
  yamal: r('regions', ['YAMAL PENINSULA']),
  kola: r('regions', ['KOLA PENINSULA']),
  crimea: r('regions', ['CRIMEA']),
  scandinavia: r('regions', ['SCANDINAVIA']),
  iberia: r('regions', ['PENÍNSULA IBÉRICA']),
  apennine: { cut: [[7.5, 44.5], [12.6, 44.5], [13.5, 44], [16.5, 42.2], [19, 40.2], [19, 37.5], [7.5, 37.5]] },
  balkans: r('regions', ['BALKAN PEN.']),
  somalia: r('regions', ['SOMALI PENINSULA']),
  labrador: r('regions', ['LABRADOR']),
  florida: r('regions', ['FLORIDA']),
  yucatan: r('regions', ['PEN. DE YUCATÁN']),
  baja: r('regions', ['BAJA CALIFORNIA']),
  'alaska-peninsula': r('regions', ['ALASKA PENINSULA']),
  'antarctic-peninsula': r('regions', ['Antarctic Peninsula']),
  // peaks, waterfalls, the deepest trench
  everest: at(86.925, 27.988), k2: at(76.513, 35.881), aconcagua: at(-70.011, -32.653), denali: at(-151.006, 63.069),
  kilimanjaro: at(37.356, -3.076), elbrus: at(42.439, 43.355), vinson: at(-85.617, -78.526), montblanc: at(6.865, 45.833),
  belukha: at(86.59, 49.807), klyuchevskaya: at(160.642, 56.056), kosciuszko: at(148.264, -36.456), angel: at(-62.535, 5.968),
  'victoria-falls': at(25.857, -17.925), niagara: at(-79.075, 43.08), mariana: at(142.59, 11.37),
  // the end points of the continents
  chelyuskin: at(104.3, 77.72), piai: at(103.51, 1.27), roca: at(-9.5, 38.78), dezhnev: at(-169.65, 66.08),
  'ben-sakka': at(9.75, 37.35), agulhas: at(20, -34.83), almadies: at(-17.53, 14.74), hafun: at(51.41, 10.43),
  murchison: at(-94.53, 71.99), mariato: at(-80.89, 7.21), 'prince-of-wales': at(-168.09, 65.6), 'st-charles': at(-55.62, 52.22),
  gallinas: at(-71.67, 12.46), froward: at(-71.3, -53.89), parinas: at(-81.33, -4.68), branco: at(-34.79, -7.15),
  york: at(142.53, -10.69), 'south-east': at(146.37, -39.14), steep: at(113.16, -26.15), byron: at(153.64, -28.64),
};

// ─── geometry ────────────────────────────────────────────────────────────────

const names = (p: Record<string, unknown>): string[] =>
  ['NAME', 'NAME_EN', 'name', 'name_en'].map((k) => String(p[k] ?? '').replace(/\s+/g, ' ').trim().toLowerCase()).filter(Boolean);

function parts(f: Feature): { rings: Pos[][]; lines: Pos[][] } {
  const g = f.geometry;
  if (!g) return { rings: [], lines: [] };
  const c = g.coordinates as never;
  if (g.type === 'Polygon') return { rings: c as Pos[][], lines: [] };
  if (g.type === 'MultiPolygon') return { rings: (c as Pos[][][]).flat(), lines: [] };
  if (g.type === 'LineString') return { rings: [], lines: [c as Pos[]] };
  if (g.type === 'MultiLineString') return { rings: [], lines: c as Pos[][] };
  return { rings: [], lines: [] };
}

const extent = (path: Pos[]): Box => {
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of path) {
    box[0] = Math.min(box[0], x);
    box[1] = Math.min(box[1], y);
    box[2] = Math.max(box[2], x);
    box[3] = Math.max(box[3], y);
  }
  return box;
};
const within = (path: Pos[], box: Box): boolean => {
  const [x0, y0, x1, y1] = extent(path);
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  return cx >= box[0] && cx <= box[2] && cy >= box[1] && cy <= box[3];
};

/** Douglas–Peucker: keeps the points that stand further than `tol` degrees from the line between their neighbours */
function simplify(path: Pos[], tol: number): Pos[] {
  if (path.length <= 2) return path;
  const keep = new Uint8Array(path.length);
  keep[0] = keep[path.length - 1] = 1;
  const stack: [number, number][] = [[0, path.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = path[a]!;
    const [bx, by] = path[b]!;
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy);
    let far = -1;
    let dist = tol;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = path[i]!;
      // on a closed ring both ends coincide: then the distance to that point counts
      const d = len ? Math.abs(dy * px - dx * py + bx * ay - by * ax) / len : Math.hypot(px - ax, py - ay);
      if (d > dist) {
        dist = d;
        far = i;
      }
    }
    if (far >= 0) {
      keep[far] = 1;
      stack.push([a, far], [far, b]);
    }
  }
  return path.filter((_, i) => keep[i]);
}

/** whole hundredths of a degree, each point as the step from the one before */
function pack(path: Pos[]): number[] {
  const out: number[] = [];
  let px = 0;
  let py = 0;
  for (const [lon, lat] of path) {
    const x = Math.round(lon * 100);
    const y = Math.round(lat * 100);
    if (out.length && x === px && y === py) continue;
    out.push(x - px, y - py);
    px = x;
    py = y;
  }
  return out;
}

/** rings smaller than `min` degrees across are dropped (specks of islands), lines are all kept */
function packAll(paths: Pos[][], tol: number, min: number, closed: boolean): number[][] {
  return paths
    .filter((p) => {
      const [x0, y0, x1, y1] = extent(p);
      return Math.max(x1 - x0, y1 - y0) >= min;
    })
    .map((p) => pack(simplify(p, tol)))
    .filter((p) => p.length >= (closed ? 6 : 4));
}

/** Sutherland–Hodgman: a ring cut by a convex outline given clockwise */
function cut(ring: Pos[], outline: Pos[]): Pos[] {
  let out = ring;
  outline.forEach(([ax, ay], i) => {
    const [bx, by] = outline[(i + 1) % outline.length]!;
    const side = ([x, y]: Pos): number => (bx - ax) * (y - ay) - (by - ay) * (x - ax); // ≤ 0 = inside (to the right)
    const next: Pos[] = [];
    out.forEach((p, k) => {
      const q = out[(k + 1) % out.length]!;
      const sp = side(p);
      const sq = side(q);
      if (sp <= 0) next.push(p);
      if (sp <= 0 !== sq <= 0) next.push([p[0] + ((q[0] - p[0]) * sp) / (sp - sq), p[1] + ((q[1] - p[1]) * sp) / (sp - sq)]);
    });
    out = next;
  });
  return out;
}

function shapeOf(id: string, spec: Spec): PackedShape | null {
  if ('cut' in (spec as object)) {
    const mainland = land.flatMap((f) => parts(f).rings).reduce((a, b) => (b.length > a.length ? b : a));
    return { a: [pack(simplify(cut(mainland, (spec as { cut: Pos[] }).cut), 0.05))] };
  }
  if ('points' in (spec as object)) {
    const s = spec as { points: Pos[] };
    return { p: s.points.flatMap(([x, y]) => [Math.round(x * 100), Math.round(y * 100)]) };
  }
  if ('area' in (spec as object)) return { a: [pack((spec as { area: Pos[] }).area)] };
  if ('line' in (spec as object)) return { l: [pack((spec as { line: Pos[] }).line)] };
  const rings: Pos[][] = [];
  const lines: Pos[][] = [];
  for (const one of Array.isArray(spec) ? spec : [spec as Named]) {
    if ('line' in one) {
      lines.push(one.line);
      continue;
    }
    const want = new Set(one.names.map((n) => n.toLowerCase()));
    const used = new Set<string>();
    for (const f of LAYERS[one.layer]) {
      const hit = names(f.properties).find((n) => want.has(n));
      if (!hit) continue;
      const g = parts(f);
      const inBox = (p: Pos[]): boolean => (!one.box || within(p, one.box)) && !(one.not && within(p, one.not));
      const found = [...g.rings.filter(inBox), ...g.lines.filter(inBox)];
      if (found.length) used.add(hit);
      rings.push(...g.rings.filter(inBox).map((ring) => (one.clip ? cut(ring, one.clip) : ring)).filter((ring) => ring.length > 2));
      lines.push(...g.lines.filter(inBox));
    }
    const missed = one.names.filter((n) => !used.has(n.toLowerCase()));
    if (missed.length) console.log(`  ${id}: not found in ${one.layer}: ${missed.join(', ')}`);
  }
  if (!rings.length && !lines.length) return null;
  const big = rings.length > 40; // continents and oceans: a coarser outline is enough
  const out: PackedShape = {};
  const a = packAll(rings, big ? 0.12 : 0.05, rings.length > 1 ? 0.3 : 0, true);
  const l = packAll(lines, 0.04, 0, false);
  if (a.length) out.a = a;
  if (l.length) out.l = l;
  return out;
}

// ─── the background of the map ───────────────────────────────────────────────

const rings = (features: Feature[]): Pos[][] => features.flatMap((f) => parts(f).rings);
const coarse = load('ne_50m_geography_regions_polys');
const of = (...classes: string[]): Pos[][] => rings(coarse.filter((f) => classes.includes(String(f.properties.FEATURECLA))));

const places: Record<string, PackedShape> = {};
const missing: string[] = [];
for (const p of MAP_PLACES) {
  const spec = SPECS[p.id];
  const shape = spec ? shapeOf(p.id, spec) : null;
  if (shape) places[p.id] = shape;
  else missing.push(p.id);
}
const extra = Object.keys(SPECS).filter((id) => !MAP_PLACES.some((p) => p.id === id));
if (missing.length || extra.length) {
  console.error('no shape for:', missing.join(', ') || '—', '· no place for:', extra.join(', ') || '—');
  process.exit(1);
}

const world: WorldFile = {
  credit: 'Natural Earth (public domain)',
  base: {
    land: packAll(rings(land), 0.07, 0.25, true),
    lakes: packAll(rings(load('ne_50m_lakes').filter((f) => Number(f.properties.scalerank) <= 1)), 0.07, 0.6, true),
    ice: packAll(of('Continent').filter((ring) => extent(ring)[3] < -55), 0.15, 2, true),
    mountains: packAll(of('Range/mtn', 'Plateau', 'Foothills'), 0.15, 1.5, true),
    plains: packAll(of('Plain', 'Lowland', 'Basin'), 0.15, 2, true),
    deserts: packAll(of('Desert'), 0.15, 1.5, true),
  },
  places,
};
// Greenland is ice too
world.base.ice.push(...(places.greenland?.a ?? []));

const out = fileURLToPath(new URL('../src/web/lab/world.json', import.meta.url));
const text = JSON.stringify(world);
writeFileSync(out, `${text}\n`);
console.log(`${Object.keys(places).length} places → ${out}: ${(text.length / 1024).toFixed(0)} KB`);

// the hand-placed points against those the set has, where the names are the same
const known = [...load('ne_10m_geography_regions_points'), ...load('ne_10m_geography_regions_elevation_points')];
const CHECK: Record<string, string> = { everest: 'Mount Everest', k2: 'K2', aconcagua: 'Cerro Aconcagua', denali: 'Denali', kilimanjaro: 'Mount Kilimanjaro', elbrus: 'Gora Elbrus', vinson: 'Vinson Massif', belukha: 'Belukha', klyuchevskaya: 'Klyuchevskaya Sopka', chelyuskin: 'Cape Chelyuskin', agulhas: 'Cape Agulhas', roca: 'Cabo da Roca', dezhnev: 'Cape Dezhnev', york: 'Cape York', byron: 'Cape Byron', hafun: 'Ras Hafun', froward: 'Cape Froward' };
for (const [id, name] of Object.entries(CHECK)) {
  const f = known.find((x) => names(x.properties).includes(name.toLowerCase()));
  if (!f?.geometry) continue;
  const [lon, lat] = f.geometry.coordinates as Pos;
  const mine = (SPECS[id] as { points: Pos[] }).points[0]!;
  const off = Math.hypot((lon - mine[0]) * Math.cos((lat * Math.PI) / 180), lat - mine[1]) * 111;
  if (off > 25) console.log(`  check ${id}: ${off.toFixed(0)} km from ${name} of the set (${lon.toFixed(2)}, ${lat.toFixed(2)})`);
}
