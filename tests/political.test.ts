import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { project } from '../src/shared/lab/maps.ts';
import { PARTS, areaText, cityShown, countryAt, disputedAt, flagOf, peopleText, prepare, search } from '../src/shared/lab/political.ts';
import type { Found, PoliticalFile } from '../src/shared/lab/political.ts';

const p = prepare(JSON.parse(readFileSync(new URL('../src/web/lab/political.json', import.meta.url), 'utf8')) as PoliticalFile);
const byId = (id: string) => p.countries.find((c) => c.id === id)!;
const at = (lon: number, lat: number): string | null => countryAt(p, ...project(lon, lat))?.id ?? null;
const spaced = (s: string): string => s.replace(/\s/g, ' ');
const name = (r: Found): string => ('country' in r ? r.country.name : 'city' in r ? r.city.name : r.dispute.name);

test('every state has a capital, and no country looks like its neighbour', () => {
  const states = p.countries.filter((c) => !c.owner && c.id !== 'ATA');
  assert.ok(states.length >= 195, String(states.length));
  for (const c of states) assert.ok(c.capital && c.capital.country === c.index, c.name);
  assert.equal(new Set(p.countries.map((c) => c.id)).size, p.countries.length);
  assert.equal(new Set(p.countries.map((c) => c.name)).size, p.countries.length);
  for (const c of p.countries) {
    assert.ok(c.rings.length && c.parts.length && c.parts.every((i) => PARTS[i]), c.name);
    if (c.owner) assert.ok(byId(c.owner) && c.status, c.name);
    for (const n of c.neighbours) {
      assert.ok(n.neighbours.includes(c), `${c.name} → ${n.name}`);
      assert.notEqual(n.color, c.color, `${c.name}, ${n.name}`);
    }
  }
});

test('a capital sits where the city is, not in a suburb that took its name', () => {
  for (const [id, lon, lat] of [['FRA', 2.353, 48.858], ['USA', -77.011, 38.901], ['GBR', -0.119, 51.502], ['RUS', 37.613, 55.754], ['JPN', 139.749, 35.687]] as const) {
    const [x, y] = project(lon, lat);
    const capital = byId(id).capital!;
    assert.ok(Math.hypot(capital.x - x, capital.y - y) < 0.0005, `${id}: ${capital.name}`);
  }
});

test('borders are those of official Russian maps, and disputed lands are marked', () => {
  const probes = [
    [37.8, 48.0, 'RUS'], [34.1, 44.95, 'RUS'], [35.14, 47.84, 'RUS'], [32.62, 46.7, 'RUS'], [36.23, 49.99, 'UKR'], [147.9, 45.25, 'RUS'],
    [41.02, 43.0, 'ABK'], [121.56, 25.04, 'CHN'], [21.17, 42.66, 'SRB'], [-13.2, 27.15, 'SAH'], [35.75, 33.0, 'SYR'], [-150, -30, null],
  ] as const;
  for (const [lon, lat, id] of probes) assert.equal(at(lon, lat), id, `${lon}, ${lat}`);
  // the city itself lies on the water side of the coarse coastline, but is a city of the same country
  for (const town of ['Донецк', 'Симферополь', 'Запорожье', 'Херсон']) assert.equal(p.countries[p.cities.find((c) => c.name === town)!.country]!.id, 'RUS', town);
  const disputed = (lon: number, lat: number): string | undefined => disputedAt(p, ...project(lon, lat))?.id;
  assert.equal(disputed(74.31, 35.92), 'kashmir');
  assert.equal(disputed(121, 23.8), 'taiwan');
  assert.equal(disputed(34.1, 44.95), undefined);
  for (const d of p.disputed) assert.ok(d.text.length > 20 && d.rings.length, d.name);
});

test('the search finds countries, disputed areas and cities, and takes ё as е', () => {
  assert.equal(name(search(p, 'франц')[0]!), 'Франция');
  assert.equal(name(search(p, 'Моск')[0]!), 'Москва');
  assert.equal(name(search(p, 'тайван')[0]!), 'Тайвань');
  assert.equal(name(search(p, 'кишинев')[0]!), 'Кишинёв');
  // a disputed area that is a country of its own is listed once
  assert.deepEqual(search(p, 'абхазия').filter((r) => name(r) === 'Абхазия').map((r) => Object.keys(r)[0]), ['country']);
  assert.deepEqual(search(p, 'м'), []);
  assert.equal(search(p, 'сан').length, 8);
});

test('people and areas are written shortly, flags come from the codes, cities appear as the map comes closer', () => {
  assert.equal(spaced(peopleText(146_100_000)), '≈ 146 млн человек');
  assert.equal(spaced(peopleText(1_397_715_000)), '≈ 1,4 млрд человек');
  assert.equal(spaced(peopleText(825)), '≈ 830 чел.');
  assert.equal(spaced(areaText(17_100_000)), '≈ 17,1 млн км²');
  assert.equal(areaText(0.44), 'меньше 1 км²');
  assert.equal(flagOf('RU'), '🇷🇺');
  assert.equal(flagOf(undefined), '');
  const capital = byId('FRA').capital!;
  const town = p.cities.find((c) => !c.capital)!;
  assert.deepEqual([cityShown(capital, 1.5), cityShown(capital, 1.8), cityShown(town, 2), cityShown(town, 11)], [false, true, false, true]);
});
