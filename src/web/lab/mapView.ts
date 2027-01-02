import { MAP_HEIGHT, MAP_WIDTH, OCEANS, anchorOf, boundsOf, decodePath, decodeShape, frameOf, isWater, project, sizeOf, MAP_PLACES } from '../../shared/lab/maps.ts';
import type { MapPlace, Path, Shape, WorldFile } from '../../shared/lab/maps.ts';
import { glide } from './anim.tsx';
import { createRelief } from './relief.ts';

/**
 * The map of «Карты» on a canvas: the relief (or, until it arrives, flat shapes), the outlines of a group, highlighted
 * places with their names, and the fingers — drag, pinch, tap. Shapes are in the units of the projection and scaled by
 * the camera.
 */

export type Tone = 'on' | 'right' | 'wrong';

export interface MapItem extends MapPlace {
  shape: Shape;
  size: number;
}

export interface MapState {
  /** places of the group, shown faintly so that they can be seen and tapped */
  outline: MapItem[];
  marks: Array<{ item: MapItem; tone: Tone }>;
  /** another layer, drawn over the relief instead of the physical one (the political map) */
  paint?: Painter;
}

/** what a layer needs to know to draw itself */
export interface Frame {
  ctx: CanvasRenderingContext2D;
  /** canvas pixels per unit of the map */
  scale: number;
  dpr: number;
  light: boolean;
  width: number;
  height: number;
  /** the part of the map on the canvas, in its units */
  box: { x0: number; y0: number; x1: number; y1: number };
  toScreen(x: number, y: number): [number, number];
}
export interface Painter {
  /** drawn inside the globe, in the units of the map */
  shapes(frame: Frame): void;
  /** drawn over everything, in canvas pixels */
  names(frame: Frame): void;
}

export interface MapData {
  items: MapItem[];
  base: { land: Path2D; lakes: Path2D; ice: Path2D; mountains: Path2D; plains: Path2D; deserts: Path2D; rivers: Path2D };
}

const pathOf = (rings: Path[], close: boolean, into = new Path2D()): Path2D => {
  for (const r of rings) {
    for (let i = 0; i + 1 < r.length; i += 2) {
      if (i === 0) into.moveTo(r[0]!, r[1]!);
      else into.lineTo(r[i]!, r[i + 1]!);
    }
    if (close) into.closePath();
  }
  return into;
};

export function prepare(world: WorldFile): MapData {
  const items = MAP_PLACES.map((p) => {
    const shape = decodeShape(world.places[p.id]!);
    return { ...p, shape, size: sizeOf(shape) };
  });
  const ringsOf = (list: number[][]): Path2D => pathOf(list.map(decodePath), true);
  const rivers = new Path2D();
  for (const item of items) if (item.group === 'rivers') pathOf(item.shape.lines, false, rivers);
  const b = world.base;
  return {
    items,
    base: { land: ringsOf(b.land), lakes: ringsOf(b.lakes), ice: ringsOf(b.ice), mountains: ringsOf(b.mountains), plains: ringsOf(b.plains), deserts: ringsOf(b.deserts), rivers },
  };
}

const COLORS = {
  dark: { ocean: '#112a44', land: '#323b34', coast: 'rgba(255,255,255,0.26)', water: '#3f7cb4', deserts: '#57492f', plains: '#34502f', mountains: '#5a4433', ice: '#9aa8b5', grid: 'rgba(255,255,255,0.09)', line: 'rgba(255,255,255,0.22)', text: '#ffffff', halo: 'rgba(0,0,0,0.75)', faint: 'rgba(255,255,255,0.1)', edge: 'rgba(255,255,255,0.55)', thin: 'rgba(255,255,255,0.34)', dot: '#ffffff', dim: 'rgba(4,12,28,0.26)' },
  light: { ocean: '#c9e2f5', land: '#f1f1e6', coast: 'rgba(30,55,80,0.42)', water: '#5c9bd5', deserts: '#f0dfab', plains: '#cde3b4', mountains: '#d6b58c', ice: '#ffffff', grid: 'rgba(0,0,0,0.08)', line: 'rgba(0,0,0,0.22)', text: '#111113', halo: 'rgba(255,255,255,0.9)', faint: 'rgba(0,0,0,0.06)', edge: 'rgba(0,0,0,0.45)', thin: 'rgba(0,0,0,0.3)', dot: '#111113', dim: '' },
};
export const TONES: Record<Tone, string> = { on: '#ff9f0a', right: '#30d158', wrong: '#ff453a' };

const meridian = (lon: number, from = -90, to = 90): number[] => {
  const out: number[] = [];
  for (let lat = from; lat <= to; lat += 3) out.push(...project(lon, lat));
  return out;
};
const parallel = (lat: number): number[] => {
  const out: number[] = [];
  for (let lon = -180; lon <= 180; lon += 4) out.push(...project(lon, lat));
  return out;
};

interface Camera {
  x: number;
  y: number;
  z: number;
}
const WHOLE: Camera = { x: 0, y: 0, z: 1 };
const MAX_ZOOM = 40;

export interface MapView {
  show(state: MapState): void;
  /** turns the camera to a place, or back to the whole world */
  focus(item: MapItem | null): void;
  /** turns the camera so that the box takes `fill` of the frame, but no closer than `most` */
  focusBox(box: { x0: number; y0: number; x1: number; y1: number }, fill?: number, most?: number): void;
  /** where a point of the map is on the screen */
  screenAt(x: number, y: number): [number, number];
  zoomBy(factor: number): void;
  /** where a place's name is on the screen (for the browser tests) */
  screenOf(id: string): [number, number] | null;
  destroy(): void;
}

export interface MapOptions {
  /** a tap, in the units of the map; `reach(px)` turns a distance on the screen into those units */
  onTap: (x: number, y: number, reach: (px: number) => number) => void;
  onZoom: (zoomed: boolean) => void;
}

export function createMapView(canvas: HTMLCanvasElement, data: MapData, options: MapOptions): MapView {
  const ctx = canvas.getContext('2d')!;
  let state: MapState = { outline: [], marks: [] };
  let camera: Camera = WHOLE;
  let cancel: () => void = () => undefined;
  let frame = 0;
  let zoomed = false;
  let dpr = 1;

  // the frame of the projection: its curved edges are part of the atlas look
  const west = [...Array(61)].flatMap((_, i) => project(-180, 90 - i * 3));
  const globe = pathOf([[...meridian(180), ...west]], true);
  const grid = pathOf([-150, -120, -90, -60, -30, 30, 60, 90, 120, 150].map((lon) => meridian(lon)).concat([-60, -30, 30, 60].map(parallel)), false);
  const main = pathOf([parallel(0), meridian(0)], false);
  const tropics = pathOf([23.44, -23.44, 66.56, -66.56].map(parallel), false);
  // the water of the globe: what is painted over it stays off the land
  const sea = new Path2D(globe);
  sea.addPath(data.base.land);

  const fit = (): number => Math.min(canvas.width / MAP_WIDTH, canvas.height / MAP_HEIGHT) * 0.985;
  const scale = (): number => fit() * camera.z;
  const toScreen = (x: number, y: number): [number, number] => [canvas.width / 2 + (x - camera.x) * scale(), canvas.height / 2 - (y - camera.y) * scale()];
  const toMap = (sx: number, sy: number): [number, number] => [camera.x + (sx - canvas.width / 2) / scale(), camera.y - (sy - canvas.height / 2) / scale()];

  /** keeps the zoom in range and the map on the screen */
  const held = (c: Camera): Camera => {
    const z = Math.min(MAX_ZOOM, Math.max(1, c.z));
    const s = fit() * z;
    const lim = (half: number, size: number): number => Math.max(0, size / 2 + 0.25 * half * (1 - 1 / z) - half);
    const lx = lim(canvas.width / s / 2, MAP_WIDTH);
    const ly = lim(canvas.height / s / 2, MAP_HEIGHT);
    return { z, x: Math.min(lx, Math.max(-lx, c.x)), y: Math.min(ly, Math.max(-ly, c.y)) };
  };

  const request = (): void => {
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      draw();
    });
  };
  const moveTo = (c: Camera): void => {
    camera = held(c);
    const now = camera.z > 1.02;
    if (now !== zoomed) {
      zoomed = now;
      // a zoomed map takes the drag for itself; the whole one lets the page scroll under the finger
      canvas.style.touchAction = now ? 'none' : 'pan-y';
      options.onZoom(now);
    }
    request();
  };

  const relief = createRelief(request);

  /** a point of the map in the CSS pixels of the page */
  const onPage = (x: number, y: number): [number, number] => {
    const [sx, sy] = toScreen(x, y);
    const box = canvas.getBoundingClientRect();
    return [box.left + (sx * box.width) / canvas.width, box.top + (sy * box.height) / canvas.height];
  };

  /** the graticule, the equator with the prime meridian, and the tropics and polar circles */
  function graticule(c: typeof COLORS.dark, px: (n: number) => number): void {
    ctx.strokeStyle = c.grid;
    ctx.lineWidth = px(0.8);
    ctx.stroke(grid);
    ctx.strokeStyle = c.line;
    ctx.stroke(main);
    ctx.setLineDash([px(4), px(5)]);
    ctx.stroke(tropics);
    ctx.setLineDash([]);
  }

  function draw(): void {
    const light = document.documentElement.dataset.scheme === 'light';
    const c = light ? COLORS.light : COLORS.dark;
    const s = scale();
    const px = (n: number): number => (n * dpr) / s;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(s, 0, 0, -s, canvas.width / 2 - camera.x * s, canvas.height / 2 + camera.y * s);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.setLineDash([]);

    ctx.fillStyle = c.ocean;
    ctx.fill(globe);
    ctx.save();
    ctx.clip(globe);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const real = relief.draw(ctx, { scale: s, x: camera.x, y: camera.y, width: canvas.width, height: canvas.height });
    if (real && c.dim) {
      ctx.fillStyle = c.dim;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    canvas.dataset.relief = real ? '1' : '0';
    ctx.setTransform(s, 0, 0, -s, canvas.width / 2 - camera.x * s, canvas.height / 2 + camera.y * s);
    if (!real) {
      // flat shapes until the relief arrives (or without a network)
      ctx.fillStyle = c.land;
      ctx.fill(data.base.land, 'evenodd');
      ctx.save();
      ctx.clip(data.base.land, 'evenodd');
      for (const [path, color] of [[data.base.plains, c.plains], [data.base.deserts, c.deserts], [data.base.mountains, c.mountains], [data.base.ice, c.ice]] as const) {
        ctx.fillStyle = color;
        ctx.fill(path);
      }
      ctx.restore();
      ctx.strokeStyle = c.coast;
      ctx.lineWidth = px(0.7);
      ctx.stroke(data.base.land);
      ctx.fillStyle = c.water;
      ctx.fill(data.base.lakes, 'evenodd');
    }
    const layer = state.paint;
    const [x0, y1] = toMap(0, 0);
    const [x1, y0] = toMap(canvas.width, canvas.height);
    const info: Frame = { ctx, scale: s, dpr, light, width: canvas.width, height: canvas.height, box: { x0, y0, x1, y1 }, toScreen };
    if (layer) {
      graticule(c, px);
      layer.shapes(info);
    } else physical();
    ctx.restore();

    ctx.setTransform(s, 0, 0, -s, canvas.width / 2 - camera.x * s, canvas.height / 2 + camera.y * s);
    ctx.strokeStyle = c.line;
    ctx.lineWidth = px(1);
    ctx.stroke(globe);

    // names are written in screen pixels, over everything
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (layer) layer.names(info);
    else for (const m of state.marks) label(m.item, TONES[m.tone], c.text, c.halo);

    function physical(): void {
      // an ocean or a sea that is marked keeps off the land
      ctx.save();
      ctx.clip(sea, 'evenodd');
      for (const m of state.marks) if (isWater(m.item) && m.item.shape.areas.length) area(m.item.shape, TONES[m.tone], 0.55, px(1.5));
      // over the relief the outlines of a group stay thin, so that the picture is not covered with lines
      const faint = real ? 'transparent' : c.faint;
      for (const item of state.outline) if (isWater(item) && item.shape.areas.length && item.group !== 'lakes' && !marked(item)) area(item.shape, faint, 1, px(real ? 0.6 : 0.8), c.line);
      ctx.restore();
      ctx.strokeStyle = c.water;
      ctx.lineWidth = px(Math.min(2, 0.7 + camera.z * 0.12));
      ctx.stroke(data.base.rivers);
      graticule(c, px);

      for (const item of state.outline) {
        if (marked(item) || (isWater(item) && item.group !== 'lakes' && item.shape.areas.length)) continue;
        if (item.group === 'lakes') area(item.shape, c.water, 1, px(1), c.edge);
        else if (item.shape.areas.length) area(item.shape, faint, 1, px(real ? 0.8 : 1), real ? c.thin : c.edge);
        if (item.group === 'rivers') stroke(item.shape.lines, c.water, px(2.6));
        else if (item.shape.lines.length) stroke(item.shape.lines, c.edge, px(3));
        dots(item.shape, c.dot, c.halo, 4);
      }
      for (const m of state.marks) {
        const color = TONES[m.tone];
        if (!isWater(m.item) && m.item.shape.areas.length) area(m.item.shape, color, 0.5, px(1.8));
        else if (m.item.group === 'lakes') area(m.item.shape, color, 0.85, px(1.8));
        stroke(m.item.shape.lines, color, px(4));
        dots(m.item.shape, color, c.halo, 6.5);
      }
    }
    function marked(item: MapItem): boolean {
      return state.marks.some((m) => m.item.id === item.id);
    }
    function area(shape: Shape, color: string, alpha: number, width: number, edge = color): void {
      const path = pathOf(shape.areas, true);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      ctx.fill(path, 'evenodd');
      ctx.globalAlpha = 1;
      ctx.strokeStyle = edge;
      ctx.lineWidth = width;
      ctx.stroke(path);
    }
    function stroke(lines: Path[], color: string, width: number): void {
      if (!lines.length) return;
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.stroke(pathOf(lines, false));
    }
    function dots(shape: Shape, color: string, halo: string, radius: number): void {
      for (let i = 0; i + 1 < shape.points.length; i += 2) {
        ctx.beginPath();
        ctx.arc(shape.points[i]!, shape.points[i + 1]!, px(radius), 0, 2 * Math.PI);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.strokeStyle = halo;
        ctx.lineWidth = px(1.5);
        ctx.stroke();
      }
    }
  }

  /** the name of a highlighted place, kept on the screen; a place too small to see gets a ring around it */
  function label(item: MapItem, color: string, text: string, halo: string): void {
    const [ax, ay] = toScreen(...anchorOf(item.shape));
    // a place off the screen is named by the text around the map; pulling its name to the edge would point at the wrong spot
    if (ax < 0 || ax > canvas.width || ay < 0 || ay > canvas.height) return;
    const b = boundsOf(item.shape);
    const small = !item.shape.points.length && Math.max(b.x1 - b.x0, b.y1 - b.y0) * scale() < 18 * dpr;
    if (small) {
      ctx.beginPath();
      ctx.arc(ax, ay, 11 * dpr, 0, 2 * Math.PI);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.5 * dpr;
      ctx.stroke();
    }
    ctx.font = `600 ${13 * dpr}px -apple-system, BlinkMacSystemFont, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const half = ctx.measureText(item.name).width / 2 + 6 * dpr;
    const x = Math.min(canvas.width - half, Math.max(half, ax));
    const lift = small || item.shape.points.length ? 20 * dpr : 0;
    const y = Math.min(canvas.height - 12 * dpr, Math.max(12 * dpr, ay - lift));
    ctx.strokeStyle = halo;
    ctx.lineWidth = 4 * dpr;
    ctx.strokeText(item.name, x, y);
    ctx.fillStyle = text;
    ctx.fillText(item.name, x, y);
  }

  // ── the camera ──
  const animateTo = (target: Camera): void => {
    cancel();
    const to = held(target);
    cancel = glide([camera.x, camera.y, Math.log(camera.z)], [to.x, to.y, Math.log(to.z)], 620, ([x, y, z]) => moveTo({ x: x!, y: y!, z: Math.exp(z!) }));
  };
  const zoomAt = (factor: number, sx: number, sy: number): void => {
    const [mx, my] = toMap(sx, sy);
    const z = Math.min(MAX_ZOOM, Math.max(1, camera.z * factor));
    const s = fit() * z;
    moveTo({ z, x: mx - (sx - canvas.width / 2) / s, y: my + (sy - canvas.height / 2) / s });
  };

  function frameBox(b: { x0: number; y0: number; x1: number; y1: number }, fill = 0.7, most = 24): void {
    const w = Math.max(b.x1 - b.x0, 1e-4);
    const h = Math.max(b.y1 - b.y0, 1e-4);
    const z = Math.min(most, Math.max(1, (fill * Math.min(canvas.width / w, canvas.height / h)) / fit()));
    animateTo({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2, z });
  }

  // ── fingers ──
  const down = new Map<number, { x: number; y: number }>();
  let start: { x: number; y: number; at: number } | null = null;
  let moved = 0;
  /** a pointer's place in the pixels of the canvas */
  const at = (e: { clientX: number; clientY: number }): { x: number; y: number } => {
    const box = canvas.getBoundingClientRect();
    return { x: ((e.clientX - box.left) * canvas.width) / box.width, y: ((e.clientY - box.top) * canvas.height) / box.height };
  };
  const pinch = (): { x: number; y: number; d: number } | null => {
    const [a, b] = [...down.values()];
    return a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) } : null;
  };
  const onDown = (e: PointerEvent): void => {
    cancel();
    down.set(e.pointerId, at(e));
    canvas.setPointerCapture?.(e.pointerId);
    if (down.size === 1) {
      start = { x: e.clientX, y: e.clientY, at: e.timeStamp };
      moved = 0;
    } else start = null;
  };
  const onMove = (e: PointerEvent): void => {
    const was = down.get(e.pointerId);
    if (!was) return;
    const now = at(e);
    const before = pinch();
    down.set(e.pointerId, now);
    const after = pinch();
    if (before && after) {
      // the point of the map between the two fingers stays between them
      zoomAt(before.d > 0 ? after.d / before.d : 1, before.x, before.y);
      moveTo({ ...camera, x: camera.x - (after.x - before.x) / scale(), y: camera.y + (after.y - before.y) / scale() });
      return;
    }
    moved += (Math.abs(now.x - was.x) + Math.abs(now.y - was.y)) / dpr;
    if (moved > 6 && zoomed) moveTo({ ...camera, x: camera.x - (now.x - was.x) / scale(), y: camera.y + (now.y - was.y) / scale() });
  };
  const onUp = (e: PointerEvent): void => {
    down.delete(e.pointerId);
    if (!start || moved > 10 || e.timeStamp - start.at > 700 || down.size > 0) return;
    start = null;
    const p = at(e);
    const [x, y] = toMap(p.x, p.y);
    options.onTap(x, y, (n) => (n * dpr) / scale());
  };
  const onCancel = (e: PointerEvent): void => {
    down.delete(e.pointerId);
    start = null;
  };
  const onWheel = (e: WheelEvent): void => {
    if (!e.ctrlKey) return; // the page scrolls as usual
    e.preventDefault();
    cancel();
    const p = at(e);
    zoomAt(Math.exp(-e.deltaY * 0.01), p.x, p.y);
  };
  const onKey = (e: KeyboardEvent): void => {
    const step = 40 * dpr;
    cancel();
    if (e.key === 'ArrowLeft') moveTo({ ...camera, x: camera.x - step / scale() });
    else if (e.key === 'ArrowRight') moveTo({ ...camera, x: camera.x + step / scale() });
    else if (e.key === 'ArrowUp') moveTo({ ...camera, y: camera.y + step / scale() });
    else if (e.key === 'ArrowDown') moveTo({ ...camera, y: camera.y - step / scale() });
    else if (e.key === '+' || e.key === '=') zoomAt(1.5, canvas.width / 2, canvas.height / 2);
    else if (e.key === '-') zoomAt(1 / 1.5, canvas.width / 2, canvas.height / 2);
    else return;
    e.preventDefault();
  };

  const resize = (): void => {
    dpr = Math.min(2.5, window.devicePixelRatio || 1);
    const w = Math.round(canvas.clientWidth * dpr);
    const h = Math.round(canvas.clientHeight * dpr);
    if (w && h && (canvas.width !== w || canvas.height !== h)) {
      canvas.width = w;
      canvas.height = h;
    }
    moveTo(camera);
  };

  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onCancel);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('keydown', onKey);
  const resized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resize);
  resized?.observe(canvas);
  // the colours follow the theme of the app
  const themed = new MutationObserver(request);
  themed.observe(document.documentElement, { attributes: true, attributeFilter: ['data-scheme'] });
  resize();

  return {
    show(next) {
      state = next;
      request();
    },
    focusBox: frameBox,
    screenAt: onPage,
    focus(item) {
      // an ocean reaches from edge to edge (the Pacific is on both), so the whole world is what shows it
      if (!item || OCEANS.has(item.id)) {
        animateTo(WHOLE);
        return;
      }
      const b = frameOf(item.shape);
      const w = Math.max(b.x1 - b.x0, 0.2);
      const h = Math.max(b.y1 - b.y0, 0.12);
      const [cx, cy] = [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
      // the place takes about half of the frame, so that its surroundings tell where it is
      frameBox({ x0: cx - w / 2, y0: cy - h / 2, x1: cx + w / 2, y1: cy + h / 2 }, 0.5, item.shape.points.length ? 5 : 10);
    },
    zoomBy(factor) {
      animateTo({ ...camera, z: camera.z * factor });
    },
    screenOf(id) {
      const item = data.items.find((i) => i.id === id);
      return item ? onPage(...anchorOf(item.shape)) : null;
    },
    destroy() {
      cancel();
      cancelAnimationFrame(frame);
      relief.destroy();
      resized?.disconnect();
      themed.disconnect();
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onCancel);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('keydown', onKey);
    },
  };
}
