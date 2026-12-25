import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PLANES, SOLIDS, apply, defaults, faceNormals, planeCalcs, planeDrawing, polyhedron, project, rotation, solidCalcs, solidCurves, solidRadius, triangleCalcs, triangleInfo, triangleKind, valueText } from '../src/shared/lab/geometry.ts';

const near = (got: number, want: number, what = ''): void => assert.ok(Math.abs(got - want) < 1e-6, `${what} got ${got}, want ${want}`);
const value = (calcs: { id: string; value: number }[], id: string): number => calcs.find((c) => c.id === id)!.value;

describe('triangle', () => {
  it('solves the 3-4-5 triangle', () => {
    const t = triangleInfo({ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 0, y: 3 });
    assert.equal(t.ok, true);
    near(t.a, 5);
    near(t.b, 3);
    near(t.c, 4);
    near(t.A, 90);
    near(t.area, 6);
    near(t.perimeter, 12);
    near(t.r, 1);
    near(t.R, 2.5);
    near(t.circumcenter.x, 2);
    near(t.circumcenter.y, 1.5);
    near(t.incenter.x, 1);
    near(t.incenter.y, 1);
    assert.equal(triangleKind(t), 'Прямоугольный, разносторонний');
    near(value(triangleCalcs(t), 'S'), 6);
  });

  it('knows an equilateral and an obtuse one, and three points on a line', () => {
    const e = triangleInfo({ x: -3, y: -Math.sqrt(3) }, { x: 3, y: -Math.sqrt(3) }, { x: 0, y: 2 * Math.sqrt(3) });
    assert.equal(e.bySide, 'equilateral');
    near(e.A, 60);
    near(e.B, 60);
    assert.equal(triangleInfo({ x: -1, y: -1.5 }, { x: 4, y: -1.5 }, { x: -4, y: 2 }).byAngle, 'obtuse');
    const line = triangleInfo({ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 });
    assert.equal(line.ok, false);
    assert.deepEqual(triangleCalcs(line), []);
  });
});

describe('plane figures', () => {
  it('computes rectangle, rhombus, trapezoid, polygon and sector', () => {
    near(value(planeCalcs('rect', { a: 6, b: 4 }), 'S'), 24);
    near(value(planeCalcs('rect', { a: 6, b: 4 }), 'd'), Math.hypot(6, 4));
    near(value(planeCalcs('rhombus', { a: 4, alpha: 30 }), 'S'), 8);
    near(value(planeCalcs('trapezoid', { a: 8, b: 4, h: 3 }), 'S'), 18);
    near(value(planeCalcs('polygon', { n: 6, a: 2 }), 'S'), (3 * Math.sqrt(3) * 4) / 2);
    near(value(planeCalcs('polygon', { n: 6, a: 2 }), 'diag'), 9);
    near(value(planeCalcs('circle', { r: 3, phi: 90 }), 'arc'), (3 * Math.PI) / 2);
  });

  it('has something to draw and something to say for every figure but the dragged triangle', () => {
    for (const p of PLANES.filter((p) => p.id !== 'triangle')) {
      const d = planeDrawing(p.id, defaults(p.params));
      assert.ok(d.polygons.length + d.circles.length > 0, p.id);
      for (const c of planeCalcs(p.id, defaults(p.params))) assert.ok(Number.isFinite(c.value) && c.value >= 0 && c.formula, `${p.id}.${c.id}`);
    }
  });

  it('writes values with a decimal comma and the unit of their kind', () => {
    assert.equal(valueText({ value: 12.5, kind: 'area' }, 'cm'), '12,5 см²');
    assert.equal(valueText({ value: 8, kind: 'vol' }, 'm'), '8 м³');
    assert.equal(valueText({ value: 90, kind: 'deg' }, 'cm'), '90°');
    assert.equal(valueText({ value: 3.14159, kind: 'len' }, 'none'), '3,14');
  });
});

describe('solids', () => {
  it('computes volumes and areas', () => {
    near(value(solidCalcs('cube', { a: 5 }), 'V'), 125);
    near(value(solidCalcs('cube', { a: 5 }), 'S'), 150);
    near(value(solidCalcs('pyramid', { n: 4, a: 4, h: 5 }), 'V'), (16 * 5) / 3);
    near(value(solidCalcs('prism', { n: 4, a: 2, h: 3 }), 'V'), 12);
    near(value(solidCalcs('cylinder', { r: 2, h: 5 }), 'S'), 2 * Math.PI * 2 * 7);
    near(value(solidCalcs('cone', { r: 3, h: 4 }), 'l'), 5);
    near(value(solidCalcs('sphere', { r: 3 }), 'V'), 36 * Math.PI);
  });

  it('points every face normal outwards', () => {
    for (const id of ['cube', 'box', 'prism', 'pyramid'] as const) {
      const poly = polyhedron(id, defaults(SOLIDS.find((s) => s.id === id)!.params));
      const normals = faceNormals(poly);
      poly.faces.forEach((face, i) => {
        const p = poly.vertices[face[0]!]!;
        const n = normals[i]!;
        assert.ok(n[0] * p[0] + n[1] * p[1] + n[2] * p[2] > 0, `${id} face ${i}`);
      });
    }
  });

  it('dashes exactly the hidden edges: three of a cube seen from above and aside', () => {
    const rot = rotation(0.55, 0.42);
    const { visible, hidden } = project(solidCurves('cube', { a: 4 }, rot), rot);
    assert.equal(visible.length, 9);
    assert.equal(hidden.length, 3);
    // the top face is turned towards the viewer
    assert.ok(apply(rot, [0, 1, 0])[2] > 0);
  });

  it('draws every solid from any side, inside its radius', () => {
    for (const s of SOLIDS) {
      const v = defaults(s.params);
      const radius = solidRadius(s.id, v);
      for (const [yaw, pitch] of [[0, 0], [1.2, -0.9], [3.6, 1.45]] as const) {
        const rot = rotation(yaw, pitch);
        const { visible, hidden } = project(solidCurves(s.id, v, rot), rot);
        assert.ok(visible.length > 0, `${s.id} ${yaw}`);
        for (const line of [...visible, ...hidden]) for (const p of line) assert.ok(Math.hypot(p.x, p.y) <= radius + 1e-6, `${s.id} leaves its frame`);
      }
    }
  });
});
