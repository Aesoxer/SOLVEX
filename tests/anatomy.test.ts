import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BONES, ORGANS } from '../src/shared/lab/anatomy.ts';
import { boundsOf, indicesOf, parseBody } from '../src/web/lab/body3d.ts';

const screen = readFileSync(new URL('../src/web/lab/AnatomyFlat.tsx', import.meta.url), 'utf8');
const file = readFileSync(new URL('../src/web/lab/body.mesh', import.meta.url));
const model = parseBody(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);
const ids = (kind: string): string[] => [...new Set(model.groups.filter((g) => g.kind === kind).map((g) => g.part))].sort();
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
  it('has a 3D shape for exactly what it describes, with sound triangles and the credit', () => {
    assert.deepEqual(ids('organ'), ORGANS.map((p) => p.id).sort());
    assert.deepEqual(ids('bone'), BONES.map((p) => p.id).sort());
    assert.deepEqual(ids('skin'), ['skin']);
    for (const g of model.groups) {
      const idx = indicesOf(model, g);
      assert.equal(idx.length % 3, 0, g.part);
      assert.ok(idx.every((v) => v < g.v), `${g.part}: an index is out of range`);
    }
    assert.match(model.credit, /BodyParts3D.*CC BY 4\.0/);
    assert.throws(() => parseBody(new ArrayBuffer(16)));
  });
  it('puts the organs where they belong (x < 0 is the person\'s right side, y is up, z is to the front)', () => {
    const at = (part: string) => boundsOf(model, part)!.center;
    assert.ok(at('liver')[0] < 0 && at('spleen')[0] > 0 && at('appendix')[0] < 0 && at('gallbladder')[0] < 0, 'sides');
    assert.ok(at('stomach')[0] > 0 && at('heart')[0] > -0.01, 'sides');
    const down = ['brain', 'thyroid', 'heart', 'liver', 'bladder'].map((p) => at(p)[1]);
    assert.deepEqual([...down].sort((a, b) => b - a), down, 'from head to pelvis');
    assert.ok(at('kidneys')[2] < at('small')[2] && at('spine')[2] < at('sternum')[2], 'front and back');
    const skull = at('skull')[1];
    assert.ok(skull > at('ribs')[1] && at('ribs')[1] > at('pelvis')[1] && at('pelvis')[1] > at('patella')[1] && at('patella')[1] > at('foot')[1]);
  });
});
