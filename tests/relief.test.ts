import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { MAP_HEIGHT, MAP_WIDTH } from '../src/shared/lab/maps.ts';
import { levelFor, piecesFor } from '../src/web/lab/relief.ts';

const manifest = JSON.parse(readFileSync(new URL('../src/web/lab/relief.json', import.meta.url), 'utf8')) as { path: string; levels: { width: number; height: number; tile?: number }[] };
const file = (url: string): string => fileURLToPath(new URL(`../public/map/${url.slice('/assets/map/'.length)}`, import.meta.url));
/** a canvas of this size showing the whole map at this many pixels per unit */
const view = (scale: number, x = 0, y = 0, width = 800, height = 600) => ({ scale, x, y, width, height });

test('the relief levels cover the map and every picture they name is in the repository', () => {
  manifest.levels.forEach((level, i) => {
    assert.ok(Math.abs(level.height - (level.width * MAP_HEIGHT) / MAP_WIDTH) < 2, 'the pictures keep the shape of the projection');
    // a canvas as large as the level itself sees every piece of it
    const scale = level.width / MAP_WIDTH;
    const pieces = piecesFor(i, view(scale, 0, 0, level.width, level.height));
    const expected = level.tile ? Math.ceil(level.width / level.tile) * Math.ceil(level.height / level.tile) : 1;
    assert.equal(pieces.length, expected, `level ${i}`);
    for (const p of pieces) assert.ok(existsSync(file(p.url)), p.url);
  });
});

test('a finer level is taken as the map comes closer, and only what is on the screen is asked for', () => {
  assert.equal(levelFor(140), 0);
  assert.equal(levelFor(800), 1);
  assert.equal(levelFor(1500), 2);
  assert.equal(levelFor(8000), 2);
  const pieces = piecesFor(2, view(1500, 0.5, 0.8));
  assert.ok(pieces.length >= 4 && pieces.length <= 12, String(pieces.length));
  for (const p of pieces) assert.ok(p.x < 800 && p.x + p.width > 0 && p.y < 600 && p.y + p.height > 0, 'each tile touches the canvas');
  // the pieces leave no gap: together they cover every corner of the canvas
  for (const [cx, cy] of [[0, 0], [800, 0], [0, 600], [800, 600], [400, 300]]) assert.ok(pieces.some((p) => cx! >= p.x && cx! <= p.x + p.width && cy! >= p.y && cy! <= p.y + p.height), `${cx},${cy}`);
});
