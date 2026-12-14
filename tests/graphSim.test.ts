import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asleep, buildSim, grab, mulberry32, moveHeld, release, relax, resize, settle, smallestGap, step } from '../src/web/lib/graphSim.ts';
import type { BuildSpec, Sim } from '../src/web/lib/graphSim.ts';

const IDS = ['math', 'algebra', 'geometry', 'russian', 'literature', 'english', 'history', 'social', 'geography', 'biology', 'physics', 'chemistry', 'informatics'];
const COUNTS = [6, 4, 3, 3, 6, 8, 10, 2, 4, 4, 3, 3, 4];
const KIN: Array<[string, string]> = [['math', 'algebra'], ['math', 'geometry'], ['algebra', 'geometry'], ['russian', 'literature'], ['history', 'social'], ['geography', 'biology'], ['biology', 'chemistry'], ['chemistry', 'physics'], ['physics', 'informatics']];

function spec(over: Partial<BuildSpec> = {}, k = 1): BuildSpec {
  return { w: 440, h: 580, hubId: 'hub', hubR: Math.round(46 * k), items: IDS.map((id, i) => ({ id, r: Math.round((27 + 11 * Math.sqrt((COUNTS[i] as number) / 10)) * k) })), kin: KIN, seed: 1, ...over };
}

/** smallest free space between any two balls (the hub included) */
function gaps(sim: Sim): number {
  let g = Infinity;
  for (let i = 0; i < sim.nodes.length; i++) {
    for (let j = i + 1; j < sim.nodes.length; j++) {
      const a = sim.nodes[i]!;
      const b = sim.nodes[j]!;
      g = Math.min(g, Math.hypot(a.x - b.x, a.y - b.y) - a.r - b.r);
    }
  }
  return g;
}
const inside = (sim: Sim): boolean => sim.nodes.every((n) => n.x >= n.r - 0.01 && n.x <= sim.w - n.r + 0.01 && n.y >= n.r - 0.01 && n.y <= sim.h - n.r + 0.01);
const node = (sim: Sim, id: string) => sim.nodes.find((n) => n.id === id)!;

test('the starting layout has room for every ball, on phones of different sizes', () => {
  for (const [w, h, k] of [[440, 580, 1], [390, 520, 0.92], [360, 480, 0.82]] as const) {
    for (let seed = 1; seed <= 10; seed++) {
      const s = spec({ w, h, seed }, k);
      const g = smallestGap(s, relax(s, mulberry32(seed)));
      assert.ok(g >= 10, `${w}x${h} seed ${seed}: smallest gap ${g.toFixed(1)}px`);
    }
  }
});

test('same seed, same picture; another seed, another picture', () => {
  const a = buildSim(spec({ seed: 5 }));
  const b = buildSim(spec({ seed: 5 }));
  const c = buildSim(spec({ seed: 6 }));
  assert.deepEqual(a.nodes.map((n) => [n.hx, n.hy]), b.nodes.map((n) => [n.hx, n.hy]));
  assert.notDeepEqual(a.nodes.map((n) => [n.hx, n.hy]), c.nodes.map((n) => [n.hx, n.hy]));
});

test('it settles: nobody overlaps, nobody leaves the room, the hub stays in the middle, distances are uneven', () => {
  for (const seed of [1, 2, 3, 4]) {
    const sim = buildSim(spec({ seed }));
    const ticks = settle(sim, 1200);
    assert.ok(asleep(sim), `seed ${seed}: still moving after ${ticks} ticks`);
    assert.ok(ticks < 500, `seed ${seed}: took ${ticks} ticks (${(ticks / 60).toFixed(1)} s)`);
    assert.ok(inside(sim), `seed ${seed}: a ball is outside`);
    assert.ok(gaps(sim) >= 8, `seed ${seed}: smallest gap ${gaps(sim).toFixed(1)}px`);
    const hub = sim.nodes[0]!;
    assert.ok(Math.hypot(hub.x - sim.w / 2, hub.y - sim.h / 2) < 4, 'hub is not in the middle');
    const d = sim.nodes.slice(1).map((n) => Math.hypot(n.x - hub.x, n.y - hub.y));
    const mean = d.reduce((a, b) => a + b, 0) / d.length;
    const sd = Math.sqrt(d.reduce((a, b) => a + (b - mean) ** 2, 0) / d.length);
    assert.ok(sd > 25, `seed ${seed}: balls stand in a ring (sd of distances ${sd.toFixed(0)}px)`);
  }
});

test('intro: the balls fly out of the hub and do not leave the room while doing it', () => {
  const sim = buildSim(spec({ seed: 2 }));
  const start = sim.nodes.slice(1).map((n) => Math.hypot(n.x - sim.w / 2, n.y - sim.h / 2) / n.rest);
  assert.ok(start.every((f) => f < 0.35), 'they start close to the hub');
  let peak = 0;
  for (let t = 0; t < 20; t++) {
    step(sim, 1);
    assert.ok(inside(sim));
    for (const n of sim.nodes.slice(1)) peak = Math.max(peak, Math.hypot(n.x - sim.w / 2, n.y - sim.h / 2) / n.rest);
  }
  const out = sim.nodes.slice(1).filter((n) => Math.hypot(n.x - sim.w / 2, n.y - sim.h / 2) > 0.8 * n.rest).length;
  assert.ok(out >= 9, `only ${out} of 13 balls are out after a third of a second`);
  for (let t = 0; t < 120; t++) {
    step(sim, 1);
    for (const n of sim.nodes.slice(1)) peak = Math.max(peak, Math.hypot(n.x - sim.w / 2, n.y - sim.h / 2) / n.rest);
  }
  assert.ok(peak < 1.6, `overshoot of ${peak.toFixed(2)}x is too wild`);
});

test('drag any ball far away and let go: it comes back, everything calms down in the same picture', () => {
  for (const seed of [1, 3]) {
    for (const id of IDS) {
      for (const target of [[50, 50], [390, 520]] as const) {
        const sim = buildSim(spec({ seed }));
        settle(sim, 1200);
        const before = sim.nodes.map((n) => [n.x, n.y]);
        const i = sim.nodes.findIndex((n) => n.id === id);
        const a = sim.nodes[i]!;
        const [ox, oy] = [a.x, a.y];
        grab(sim, i, ox, oy);
        for (let t = 0; t < 30; t++) {
          moveHeld(sim, i, ox + ((target[0] - ox) * (t + 1)) / 30, oy + ((target[1] - oy) * (t + 1)) / 30, 1);
          step(sim, 1);
        }
        assert.ok(a.held);
        assert.ok(Math.hypot(a.x - target[0], a.y - target[1]) < a.r + 3, 'the ball follows the pointer');
        for (let t = 0; t < 40; t++) step(sim, 1);
        assert.ok(inside(sim));
        release(sim, i);
        let t = 0;
        while (t < 600 && !asleep(sim)) {
          step(sim, 1);
          t++;
        }
        assert.ok(asleep(sim), `${id} seed ${seed}: still moving ${t} ticks after letting go`);
        const off = Math.hypot(a.x - ox, a.y - oy);
        assert.ok(off < 4, `${id} seed ${seed}: ${off.toFixed(1)}px from its place`);
        sim.nodes.forEach((n, k) => assert.ok(Math.hypot(n.x - (before[k] as number[])[0]!, n.y - (before[k] as number[])[1]!) < 8, `${id}: ${n.id} was left somewhere else`));
        assert.ok(gaps(sim) >= 8);
      }
    }
  }
});

test('pulling the hub away takes the others along (threads), letting go brings it all back', () => {
  const sim = buildSim(spec({ seed: 3 }));
  settle(sim, 1200);
  const before = sim.nodes.map((n) => [n.x, n.y] as const);
  grab(sim, 0, sim.w / 2, sim.h / 2);
  for (let t = 0; t < 40; t++) {
    moveHeld(sim, 0, sim.w / 2 - (150 * (t + 1)) / 40, sim.h / 2 - (200 * (t + 1)) / 40, 1);
    step(sim, 1);
  }
  for (let t = 0; t < 40; t++) step(sim, 1);
  const moved = sim.nodes.slice(1).filter((n, k) => Math.hypot(n.x - before[k + 1]![0], n.y - before[k + 1]![1]) > 15).length;
  assert.ok(moved >= 8, `only ${moved} balls followed the hub`);
  release(sim, 0);
  for (let t = 0; t < 700 && !asleep(sim); t++) step(sim, 1);
  assert.ok(asleep(sim));
  sim.nodes.forEach((n, k) => assert.ok(Math.hypot(n.x - before[k]![0], n.y - before[k]![1]) < 8, `${n.id} did not come back`));
});

test('a throw is capped, and a ball cannot be dragged out of the room', () => {
  const sim = buildSim(spec());
  settle(sim, 1200);
  const i = 3;
  const a = sim.nodes[i]!;
  grab(sim, i, a.x, a.y);
  for (let t = 0; t < 4; t++) moveHeld(sim, i, a.x + 90, a.y - 70, 1);
  moveHeld(sim, i, -500, -500, 1);
  assert.ok(a.x >= a.r && a.y >= a.r, 'clamped to the room');
  moveHeld(sim, i, 9999, 9999, 1);
  assert.ok(a.x <= sim.w - a.r && a.y <= sim.h - a.r);
  a.vx = 80;
  a.vy = 0;
  release(sim, i);
  assert.ok(Math.hypot(a.vx, a.vy) <= 14.001);
  assert.equal(a.held, false);
});

test('the same motion at 120 Hz (half steps) and at 60 Hz ends in the same place', () => {
  const a = buildSim(spec({ seed: 9 }));
  settle(a, 1200);
  const b = structuredClone(a);
  for (const sim of [a, b]) {
    const n = sim.nodes[3]!;
    grab(sim, 3, n.x - 90, n.y + 40);
    release(sim, 3);
  }
  for (let t = 0; t < 120; t++) step(a, 1);
  for (let t = 0; t < 240; t++) step(b, 0.5);
  const worst = Math.max(...a.nodes.map((n, k) => Math.hypot(n.x - b.nodes[k]!.x, n.y - b.nodes[k]!.y)));
  assert.ok(worst < 3, `positions differ by ${worst.toFixed(1)}px`);
});

test('drift: the balls float a little but stay near their places and never touch', () => {
  const sim = buildSim(spec({ seed: 5, drift: true }));
  settle(sim, 1200);
  assert.equal(sim.drift, true, 'settle gives the drift flag back');
  const base = sim.nodes.map((n) => [n.x, n.y] as const);
  let wander = 0;
  let minGap = Infinity;
  for (let t = 0; t < 60 * 30; t++) {
    step(sim, 1);
    if (t % 5 === 0) {
      sim.nodes.forEach((n, k) => (wander = Math.max(wander, Math.hypot(n.x - base[k]![0], n.y - base[k]![1]))));
      minGap = Math.min(minGap, gaps(sim));
    }
  }
  assert.ok(wander > 0.4, `it does not move at all (${wander.toFixed(2)}px)`);
  assert.ok(wander < 8, `it wanders ${wander.toFixed(1)}px`);
  assert.ok(minGap >= 8, `balls came within ${minGap.toFixed(1)}px of each other`);
  assert.equal(asleep(sim), false, 'with drift the loop never stops by itself');
});

test('resizing the room keeps everything inside and apart', () => {
  const sim = buildSim(spec({ seed: 4 }));
  settle(sim, 1200);
  for (const [w, h] of [[390, 520], [440, 600], [420, 560]] as const) {
    resize(sim, w, h);
    assert.equal(sim.w, w);
    settle(sim, 1200);
    assert.ok(asleep(sim));
    assert.ok(inside(sim), `${w}x${h}: a ball is outside`);
    assert.ok(gaps(sim) >= 4, `${w}x${h}: gap ${gaps(sim).toFixed(1)}px`);
    assert.ok(Math.hypot(sim.nodes[0]!.x - w / 2, sim.nodes[0]!.y - h / 2) < 6);
  }
});

test('a graph with few balls works too (none, one, three)', () => {
  for (const n of [0, 1, 3]) {
    const sim = buildSim(spec({ items: spec().items.slice(0, n), kin: [] }));
    assert.equal(sim.nodes.length, n + 1);
    settle(sim, 800);
    assert.ok(asleep(sim));
    assert.ok(inside(sim));
    if (n > 1) assert.ok(gaps(sim) >= 10);
  }
});

test('threads between related balls exist only when both are shown', () => {
  const sim = buildSim(spec({ items: spec().items.filter((i) => ['math', 'algebra', 'russian'].includes(i.id)) }));
  const kin = sim.links.filter((l) => l.kin);
  assert.equal(kin.length, 1, 'only math–algebra remains');
  assert.equal(sim.links.filter((l) => !l.kin).length, 3);
});
