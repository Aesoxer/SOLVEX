import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BONES, ORGANS } from '../src/shared/lab/anatomy.ts';

const screen = readFileSync(new URL('../src/web/lab/Anatomy.tsx', import.meta.url), 'utf8');
/** the keys of one of the drawing tables of the screen */
const drawn = (table: string): string[] => {
  const body = screen.slice(screen.indexOf(`const ${table}`)).split('\n};')[0]!;
  return [...body.matchAll(/^ {2}([a-z]+):/gm)].map((m) => m[1]!).sort();
};

describe('anatomy', () => {
  it('describes each organ and bone once, in full sentences', () => {
    for (const list of [ORGANS, BONES]) {
      assert.equal(new Set(list.map((p) => p.id)).size, list.length);
      assert.equal(new Set(list.map((p) => p.name)).size, list.length);
      for (const p of list) for (const text of [p.does, p.fact]) assert.match(text, /^[0-9А-ЯЁ«].*\.$/, `${p.id}: ${text}`);
    }
  });
  it('draws exactly what it describes', () => {
    assert.deepEqual(drawn('ORGAN_SHAPES'), ORGANS.map((p) => p.id).sort());
    assert.deepEqual(drawn('BONE_SHAPES'), BONES.map((p) => p.id).sort());
  });
});
