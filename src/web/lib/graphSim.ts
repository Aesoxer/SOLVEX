/**
 * A small force-directed layout for the home screen graph ("Textbooks" in the middle, a ball for every subject on a
 * thread to it): springs along the threads, soft repulsion, hard collisions, walls and a pinch of gravity.
 * It knows nothing about the DOM, so it can be tested. One tick = 1/60 s; `step` takes a time scale so that
 * 60 Hz and 120 Hz screens move at the same speed.
 */

export interface SimNode {
  id: string;
  r: number;
  /** a heavier ball moves less when pushed or pulled */
  m: number;
  hub: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** a finger or a mouse holds it: it follows the pointer and ignores forces */
  held: boolean;
  /** until this time (ticks) a ball that was just let go flies over the others and its way home is pulled harder */
  assist: number;
  /** the length its thread to the hub would like to have */
  rest: number;
  /** where it was placed first; used to estimate how far it wandered */
  hx: number;
  hy: number;
  ph1: number;
  ph2: number;
  w1: number;
  w2: number;
}

export interface SimLink {
  a: number;
  b: number;
  len: number;
  k: number;
  kin: boolean;
}

export interface Sim {
  w: number;
  h: number;
  nodes: SimNode[];
  links: SimLink[];
  /** in ticks */
  time: number;
  /** consecutive ticks at (almost) rest */
  calm: number;
  /** balls keep floating a little, so the graph never goes fully still */
  drift: boolean;
}

export interface BuildSpec {
  w: number;
  h: number;
  hubId: string;
  hubR: number;
  items: ReadonlyArray<{ id: string; r: number }>;
  /** pairs of related items that get a weak thread of their own */
  kin?: ReadonlyArray<readonly [string, string]>;
  seed: number;
  drift?: boolean;
}

export const TUNING = {
  hubK: 0.03,
  kinK: 0.008,
  /** the soft push starts when two balls are closer than this (px) to each other's edge */
  air: 34,
  /** the gap the starting layout leaves between balls (px) */
  gap: 26,
  repel: 0.34,
  hubGravity: 0.2,
  gravity: 0.0003,
  /** a weak pull towards the place a ball was given, so the picture stays recognisable after being pushed around */
  home: 0.006,
  /** how much harder the way home is pulled for a ball that was just let go, and for how many ticks */
  assistBoost: 3,
  assistTicks: 150,
  damping: 0.9,
  maxSpeed: 22,
  wall: 6,
  restitution: 0.25,
  driftForce: 0.0045,
  sleepSpeed: 0.02,
  sleepTicks: 45,
  /** ticks at the start during which balls pass through each other, so that they can fly out of the hub */
  ghost: 26,
  /** ticks at the start during which the hub stays put, so the balls leaving it do not shake it loose */
  pin: 46,
} as const;

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** radius of the ellipse that fits the room (half-axes hx, hy) in the direction `a` */
function ellipseRadius(hx: number, hy: number, a: number): number {
  return 1 / Math.sqrt((Math.cos(a) / hx) ** 2 + (Math.sin(a) / hy) ** 2);
}

/**
 * Finds where the balls would like to rest: random places around the hub, then pushed apart until every ball has
 * air around it. Gives a scattered, uneven picture instead of a neat ring, and one that is known to fit.
 */
function relaxOnce(spec: BuildSpec, rnd: () => number): Array<{ x: number; y: number }> {
  const { w, h } = spec;
  const cx = w / 2;
  const cy = h / 2;
  const G = TUNING.gap;
  const items = spec.items;
  const index = new Map(items.map((it, i) => [it.id, i]));
  const pts = items.map((it) => {
    const a = rnd() * Math.PI * 2;
    const hx = Math.max(50, w / 2 - it.r - TUNING.wall);
    const hy = Math.max(50, h / 2 - it.r - TUNING.wall);
    const lo = spec.hubR + it.r + G;
    const rho = Math.max(lo + 1, ellipseRadius(hx, hy, a));
    const rad = lo + (rho - lo) * Math.sqrt(rnd());
    return { x: cx + Math.cos(a) * rad, y: cy + Math.sin(a) * rad };
  });
  for (let pass = 0; pass < 260; pass++) {
    for (let i = 0; i < pts.length; i++) {
      const A = pts[i] as { x: number; y: number };
      const ra = (items[i] as { r: number }).r;
      for (let j = i + 1; j < pts.length; j++) {
        const B = pts[j] as { x: number; y: number };
        const need = ra + (items[j] as { r: number }).r + G;
        const dx = B.x - A.x;
        const dy = B.y - A.y;
        const d = Math.hypot(dx, dy) || 0.01;
        if (d >= need) continue;
        const k = ((need - d) / d) * 0.5 * 0.6;
        A.x -= dx * k;
        A.y -= dy * k;
        B.x += dx * k;
        B.y += dy * k;
      }
      const hdx = A.x - cx;
      const hdy = A.y - cy;
      const hd = Math.hypot(hdx, hdy) || 0.01;
      const hneed = spec.hubR + ra + G;
      if (hd < hneed) {
        A.x = cx + (hdx / hd) * hneed;
        A.y = cy + (hdy / hd) * hneed;
      }
    }
    // related balls like to be close, but never closer than the gap
    for (const [p, q] of spec.kin ?? []) {
      const i = index.get(p);
      const j = index.get(q);
      if (i === undefined || j === undefined) continue;
      const A = pts[i] as { x: number; y: number };
      const B = pts[j] as { x: number; y: number };
      const want = (items[i] as { r: number }).r + (items[j] as { r: number }).r + G + 12;
      const dx = B.x - A.x;
      const dy = B.y - A.y;
      const d = Math.hypot(dx, dy) || 0.01;
      if (d > want) {
        const k = ((d - want) / d) * 0.5 * 0.05;
        A.x += dx * k;
        A.y += dy * k;
        B.x -= dx * k;
        B.y -= dy * k;
      }
    }
    for (let i = 0; i < pts.length; i++) {
      const A = pts[i] as { x: number; y: number };
      const r = (items[i] as { r: number }).r + TUNING.wall;
      A.x = Math.min(w - r, Math.max(r, A.x));
      A.y = Math.min(h - r, Math.max(r, A.y));
    }
  }
  return pts;
}

/** The smallest free space between two balls, or between a ball and the hub, in a layout. */
export function smallestGap(spec: BuildSpec, pts: ReadonlyArray<{ x: number; y: number }>): number {
  let g = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const A = pts[i] as { x: number; y: number };
    const a = spec.items[i] as { r: number };
    g = Math.min(g, Math.hypot(A.x - spec.w / 2, A.y - spec.h / 2) - a.r - spec.hubR);
    for (let j = i + 1; j < pts.length; j++) {
      const B = pts[j] as { x: number; y: number };
      g = Math.min(g, Math.hypot(A.x - B.x, A.y - B.y) - a.r - (spec.items[j] as { r: number }).r);
    }
  }
  return g;
}

/** Several random starts, the roomiest result wins. */
export function relax(spec: BuildSpec, rnd: () => number): Array<{ x: number; y: number }> {
  let best = relaxOnce(spec, rnd);
  let bestGap = smallestGap(spec, best);
  for (let t = 1; t < 8 && bestGap < TUNING.gap; t++) {
    const pts = relaxOnce(spec, rnd);
    const g = smallestGap(spec, pts);
    if (g > bestGap) ((best = pts), (bestGap = g));
  }
  return best;
}

export function buildSim(spec: BuildSpec): Sim {
  const rnd = mulberry32(spec.seed);
  const { w, h } = spec;
  const cx = w / 2;
  const cy = h / 2;
  const mk = (id: string, r: number, hub: boolean, x: number, y: number, rest: number): SimNode => ({
    id, r, m: hub ? 5 : 1 + r / 40, hub, x, y, vx: 0, vy: 0, held: false, assist: 0, rest, hx: x, hy: y,
    ph1: rnd() * 6.283, ph2: rnd() * 6.283, w1: 0.012 + rnd() * 0.012, w2: 0.01 + rnd() * 0.012,
  });
  const nodes: SimNode[] = [mk(spec.hubId, spec.hubR, true, cx, cy, 0)];
  const links: SimLink[] = [];
  const where = relax(spec, rnd);

  spec.items.forEach((it, i) => {
    const t = where[i] as { x: number; y: number };
    const rest = Math.hypot(t.x - cx, t.y - cy);
    // all balls start on their own ray, close to the hub, and fly out: that is the intro
    const f = 0.3;
    const node = mk(it.id, it.r, false, cx + (t.x - cx) * f, cy + (t.y - cy) * f, rest);
    node.hx = t.x;
    node.hy = t.y;
    nodes.push(node);
    links.push({ a: 0, b: nodes.length - 1, len: rest, k: TUNING.hubK, kin: false });
  });

  const index = new Map(nodes.map((nd, i) => [nd.id, i]));
  for (const [p, q] of spec.kin ?? []) {
    const a = index.get(p);
    const b = index.get(q);
    if (a === undefined || b === undefined || a === 0 || b === 0) continue;
    const na = nodes[a] as SimNode;
    const nb = nodes[b] as SimNode;
    // the thread is exactly as long as the picture asks, so it only pulls when a ball is dragged away
    links.push({ a, b, len: Math.hypot(na.hx - nb.hx, na.hy - nb.hy), k: TUNING.kinK, kin: true });
  }
  return { w, h, nodes, links, time: 0, calm: 0, drift: spec.drift === true };
}

const fxs: number[] = [];
const fys: number[] = [];

/** Advance the layout by `s` ticks (1 = 1/60 s; keep it ≤ 2.5). */
export function step(sim: Sim, s: number): void {
  const { nodes, links } = sim;
  const n = nodes.length;
  const T = TUNING;
  sim.time += s;
  fxs.length = n;
  fys.length = n;
  fxs.fill(0);
  fys.fill(0);
  const cx = sim.w / 2;
  const cy = sim.h / 2;

  // threads: springs along the line between two balls
  for (const l of links) {
    const A = nodes[l.a] as SimNode;
    const B = nodes[l.b] as SimNode;
    const dx = B.x - A.x;
    const dy = B.y - A.y;
    const d = Math.hypot(dx, dy) || 0.001;
    const f = l.k * (d - l.len);
    const ux = dx / d;
    const uy = dy / d;
    fxs[l.a] = (fxs[l.a] as number) + ux * f;
    fys[l.a] = (fys[l.a] as number) + uy * f;
    fxs[l.b] = (fxs[l.b] as number) - ux * f;
    fys[l.b] = (fys[l.b] as number) - uy * f;
  }

  // personal space: a soft push between balls that come closer than their radii plus some air
  // (it fades in during the intro, so that the balls leave the hub on their threads instead of being blown away)
  const ramp = Math.min(1, 0.25 + sim.time / T.ghost);
  for (let i = 0; i < n; i++) {
    const A = nodes[i] as SimNode;
    for (let j = i + 1; j < n; j++) {
      const B = nodes[j] as SimNode;
      const dx = B.x - A.x;
      const dy = B.y - A.y;
      const range = A.r + B.r + T.air;
      const d2 = dx * dx + dy * dy;
      if (d2 >= range * range) continue;
      const d = Math.sqrt(d2) || 0.001;
      const q = (range - d) / T.air; // grows as they get closer
      const f = T.repel * q * Math.min(q, 2) * ramp;
      const ux = dx / d;
      const uy = dy / d;
      fxs[i] = (fxs[i] as number) - ux * f;
      fys[i] = (fys[i] as number) - uy * f;
      fxs[j] = (fxs[j] as number) + ux * f;
      fys[j] = (fys[j] as number) + uy * f;
    }
  }

  // gravity towards the middle (strong for the hub, which is what "pulls them back" after a drag) and a slow drift
  for (let i = 0; i < n; i++) {
    const A = nodes[i] as SimNode;
    const g = A.hub ? T.hubGravity : T.gravity;
    fxs[i] = (fxs[i] as number) + (cx - A.x) * g;
    fys[i] = (fys[i] as number) + (cy - A.y) * g;
    if (!A.hub) {
      const hk = T.home * (A.assist > sim.time ? T.assistBoost : 1);
      fxs[i] = (fxs[i] as number) + (A.hx - A.x) * hk;
      fys[i] = (fys[i] as number) + (A.hy - A.y) * hk;
    }
    if (sim.drift && !A.held) {
      fxs[i] = (fxs[i] as number) + Math.cos(sim.time * A.w1 + A.ph1) * T.driftForce * A.m;
      fys[i] = (fys[i] as number) + Math.sin(sim.time * A.w2 + A.ph2) * T.driftForce * A.m;
    }
  }

  // integrate
  const damp = Math.pow(T.damping, s);
  let fastest = 0;
  for (let i = 0; i < n; i++) {
    const A = nodes[i] as SimNode;
    if (A.held) continue;
    if (A.hub && sim.time < T.pin) continue;
    A.vx = (A.vx + ((fxs[i] as number) / A.m) * s) * damp;
    A.vy = (A.vy + ((fys[i] as number) / A.m) * s) * damp;
    const v = Math.hypot(A.vx, A.vy);
    if (v > T.maxSpeed) {
      A.vx *= T.maxSpeed / v;
      A.vy *= T.maxSpeed / v;
    }
    A.x += A.vx * s;
    A.y += A.vy * s;
    if (v > fastest) fastest = v;
  }

  // hard collisions (balls never overlap, a held ball pushes the others away), then the walls;
  // in the first moments the balls fly out of the hub and may pass through each other
  const solid = sim.time >= T.ghost;
  for (let pass = 0; pass < (solid ? 3 : 0); pass++) {
    for (let i = 0; i < n; i++) {
      const A = nodes[i] as SimNode;
      for (let j = i + 1; j < n; j++) {
        const B = nodes[j] as SimNode;
        const dx = B.x - A.x;
        const dy = B.y - A.y;
        const min = A.r + B.r + 2;
        const d2 = dx * dx + dy * dy;
        if (d2 >= min * min) continue;
        const d = Math.sqrt(d2) || 0.001;
        const ux = d2 > 1e-6 ? dx / d : 1;
        const uy = d2 > 1e-6 ? dy / d : 0;
        // a ball in a hand (or one just let go and flying home) passes over the others; the soft push moves them aside
        if (A.held || B.held || A.assist > sim.time || B.assist > sim.time) continue;
        const wa = 1 / A.m;
        const wb = 1 / B.m;
        const push = min - d;
        A.x -= ux * push * (wa / (wa + wb));
        A.y -= uy * push * (wa / (wa + wb));
        B.x += ux * push * (wb / (wa + wb));
        B.y += uy * push * (wb / (wa + wb));
        const vn = (B.vx - A.vx) * ux + (B.vy - A.vy) * uy;
        if (vn < 0) {
          const j2 = (-(1 + T.restitution) * vn) / (wa + wb);
          A.vx -= j2 * wa * ux;
          A.vy -= j2 * wa * uy;
          B.vx += j2 * wb * ux;
          B.vy += j2 * wb * uy;
        }
      }
    }
  }
  for (const A of nodes) {
    if (A.held) continue;
    const lo = A.r + T.wall;
    if (A.x < lo) ((A.x = lo), (A.vx = Math.abs(A.vx) * T.restitution));
    if (A.x > sim.w - lo) ((A.x = sim.w - lo), (A.vx = -Math.abs(A.vx) * T.restitution));
    if (A.y < lo) ((A.y = lo), (A.vy = Math.abs(A.vy) * T.restitution));
    if (A.y > sim.h - lo) ((A.y = sim.h - lo), (A.vy = -Math.abs(A.vy) * T.restitution));
  }

  const anyHeld = nodes.some((x) => x.held);
  sim.calm = !anyHeld && fastest < T.sleepSpeed ? sim.calm + s : 0;
}

/** Nothing moves any more and nothing is going to: the render loop may stop. */
export function asleep(sim: Sim): boolean {
  return !sim.drift && sim.calm > TUNING.sleepTicks;
}

/** Run until the layout stops moving (without drift) or `max` ticks have passed. Returns the ticks used. */
export function settle(sim: Sim, max = 900): number {
  const was = sim.drift;
  sim.drift = false;
  let t = 0;
  while (t < max && !asleep(sim)) {
    step(sim, 1);
    t++;
  }
  sim.drift = was;
  return t;
}

/** A pointer takes a ball: it stops obeying the forces and goes where the pointer goes. */
export function grab(sim: Sim, i: number, x: number, y: number): void {
  const A = sim.nodes[i] as SimNode;
  A.held = true;
  A.vx = 0;
  A.vy = 0;
  moveHeld(sim, i, x, y, 1);
  A.vx = 0;
  A.vy = 0;
  sim.calm = 0;
}

/** The pointer moved; `s` is how many ticks passed since the last call (used to estimate the throw). */
export function moveHeld(sim: Sim, i: number, x: number, y: number, s: number): void {
  const A = sim.nodes[i] as SimNode;
  const lo = A.r + 2;
  const nx = Math.min(sim.w - lo, Math.max(lo, x));
  const ny = Math.min(sim.h - lo, Math.max(lo, y));
  const k = 0.5;
  A.vx = A.vx * (1 - k) + ((nx - A.x) / Math.max(s, 0.25)) * k;
  A.vy = A.vy * (1 - k) + ((ny - A.y) / Math.max(s, 0.25)) * k;
  A.x = nx;
  A.y = ny;
  sim.calm = 0;
}

/** Let go: the ball keeps a part of the speed of the throw and the threads pull it back. */
export function release(sim: Sim, i: number): void {
  const A = sim.nodes[i] as SimNode;
  A.held = false;
  // letting go sends the whole constellation home (passing over each other if need be), so that
  // a ball pushed into a neighbour's place cannot leave two of them swapped for good
  for (const B of sim.nodes) if (!B.hub) B.assist = sim.time + TUNING.assistTicks;
  const v = Math.hypot(A.vx, A.vy);
  const cap = 14;
  if (v > cap) {
    A.vx *= cap / v;
    A.vy *= cap / v;
  }
  sim.calm = 0;
}

/** The room changed its size: the whole picture is scaled with it (balls included), threads follow. */
export function resize(sim: Sim, w: number, h: number): void {
  if (w === sim.w && h === sim.h) return;
  const sx = w / sim.w;
  const sy = h / sim.h;
  const sr = Math.min(sx, sy);
  for (const A of sim.nodes) {
    A.x *= sx;
    A.y *= sy;
    A.hx *= sx;
    A.hy *= sy;
    A.r *= sr;
  }
  sim.w = w;
  sim.h = h;
  for (const A of sim.nodes) if (!A.hub) A.rest = Math.hypot(A.hx - w / 2, A.hy - h / 2);
  for (const l of sim.links) {
    const a = sim.nodes[l.a] as SimNode;
    const b = sim.nodes[l.b] as SimNode;
    l.len = Math.hypot(a.hx - b.hx, a.hy - b.hy);
  }
  sim.calm = 0;
}
