import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MAP_GROUPS, MAP_HEIGHT, MAP_PLACES, MAP_WIDTH, anchorOf, boundsOf, decodePath, decodeShape, distanceToShape, frameOf, placeAt, placesOf, project, sizeOf } from '../src/shared/lab/maps.ts';
import type { MapGroupId, WorldFile } from '../src/shared/lab/maps.ts';

const world = JSON.parse(readFileSync(new URL('../src/web/lab/world.json', import.meta.url), 'utf8')) as WorldFile;
const shapes = new Map(MAP_PLACES.map((p) => [p.id, decodeShape(world.places[p.id]!)]));
const shape = (id: string) => shapes.get(id)!;
/** what a tap at a longitude and latitude finds among the places of a group */
const tap = (group: MapGroupId, lon: number, lat: number, reach = 0.02): string | null => {
  const [x, y] = project(lon, lat);
  return placeAt(x, y, placesOf(group).map((p) => ({ id: p.id, shape: shape(p.id), size: sizeOf(shape(p.id)) })), reach)?.id ?? null;
};
/** how far (in degrees of latitude, roughly) a point is from the label of a place */
const off = (id: string, lon: number, lat: number): number => {
  const [ax, ay] = anchorOf(shape(id));
  const [x, y] = project(lon, lat);
  return (Math.hypot(ax - x, ay - y) * 180) / MAP_HEIGHT;
};

describe('the maps of «Интерактив»', () => {
  it('has each place once, in a known group, with a name and a sentence about it', () => {
    assert.equal(new Set(MAP_PLACES.map((p) => p.id)).size, MAP_PLACES.length);
    for (const g of MAP_GROUPS) {
      const list = placesOf(g.id);
      assert.ok(list.length >= 10, `${g.id}: ${list.length}`);
      assert.equal(new Set(list.map((p) => p.name)).size, list.length, g.id);
      assert.ok(g.title && g.one, g.id);
    }
    assert.equal(MAP_PLACES.length, MAP_GROUPS.reduce((n, g) => n + placesOf(g.id).length, 0));
    for (const p of MAP_PLACES) assert.match(p.fact, /^[0-9А-ЯЁ«].*\.$/, `${p.id}: ${p.fact}`);
  });

  it('has a shape for exactly those places, inside the map, with the source named', () => {
    assert.deepEqual(Object.keys(world.places).sort(), MAP_PLACES.map((p) => p.id).sort());
    assert.match(world.credit, /Natural Earth/);
    for (const p of MAP_PLACES) {
      const s = shape(p.id);
      assert.ok(s.areas.length + s.lines.length + s.points.length > 0, p.id);
      for (const ring of s.areas) assert.ok(ring.length >= 6, `${p.id}: a ring needs three corners`);
      const b = boundsOf(s);
      assert.ok(b.x0 >= -MAP_WIDTH / 2 - 1e-6 && b.x1 <= MAP_WIDTH / 2 + 1e-6 && b.y0 >= -MAP_HEIGHT / 2 - 1e-6 && b.y1 <= MAP_HEIGHT / 2 + 1e-6, p.id);
    }
    for (const [name, list] of Object.entries(world.base)) assert.ok(list.length > 0 && list.every((r) => decodePath(r).length >= 6), name);
  });

  it('projects the globe symmetrically, with the poles as lines', () => {
    assert.deepEqual(project(0, 0).map((n) => Math.abs(n)), [0, 0]);
    const [x, y] = project(60, 30);
    assert.deepEqual(project(-60, -30), [-x, -y]);
    assert.ok(project(180, 0)[0] > project(180, 80)[0] && project(180, 90)[0] > 1, 'the pole is not a point');
    assert.ok(MAP_WIDTH / MAP_HEIGHT > 1.8 && MAP_WIDTH / MAP_HEIGHT < 2);
  });

  it('puts every name on its own shape, and well-known places where they are', () => {
    for (const p of MAP_PLACES) assert.ok(distanceToShape(...anchorOf(shape(p.id)), shape(p.id)) < 0.012, p.id);
    for (const [id, lon, lat] of [
      ['baikal', 108, 54], ['caspian', 51, 42], ['everest', 86.9, 28], ['elbrus', 42.4, 43.4], ['dezhnev', -169.7, 66.1], ['agulhas', 20, -34.8],
      ['chelyuskin', 104.3, 77.7], ['kamchatka', 159, 56], ['madagascar', 47, -19], ['sahara', 10, 23], ['australia', 134, -25], ['africa', 20, 5],
    ] as Array<[string, number, number]>) assert.ok(off(id, lon, lat) < 7, `${id}: ${off(id, lon, lat).toFixed(1)}°`);
  });

  it('finds the place under a finger', () => {
    assert.equal(tap('continents', 20, 0), 'africa');
    assert.equal(tap('continents', -140, 0), 'pacific');
    assert.equal(tap('continents', -40, 20), 'atlantic');
    assert.equal(tap('seas', 34, 43), 'black');
    assert.equal(tap('seas', 36.6, 46), 'azov');
    assert.equal(tap('lakes', 108.2, 53.6), 'baikal');
    assert.equal(tap('mountains', 85, 28.6), 'himalayas');
    assert.equal(tap('peaks', 86.9, 28), 'everest');
    assert.equal(tap('islands', 47, -19), 'madagascar');
    // a river is a thin line: near is enough
    assert.equal(tap('rivers', 32.6, 25.7, 0.05), 'nile');
    assert.equal(tap('seas', 20, 0), null);
  });

  it('gives a small area inside a big one to the small one', () => {
    assert.equal(tap('plains', 37, 52), 'central-russian');
    assert.equal(tap('plains', 40, 58), 'east-european');
  });

  it('keeps the data to the borders of the school atlas where the source runs on', () => {
    const lat = (y: number): number => {
      let lo = -90;
      let hi = 90;
      for (let i = 0; i < 40; i++) {
        const mid = (lo + hi) / 2;
        if (project(0, mid)[1] < y) lo = mid;
        else hi = mid;
      }
      return lo;
    };
    assert.ok(lat(boundsOf(shape('sahara')).y0) >= 14.9, 'the Sahara stops short of the savanna');
    assert.ok(lat(boundsOf(shape('hindustan')).y1) <= 24.1, 'Hindustan is the peninsula');
    // a shape torn by the edge of the map is framed by one of its halves
    const bering = frameOf(shape('bering'));
    assert.ok(bering.x1 - bering.x0 < MAP_WIDTH / 3);
  });
});
