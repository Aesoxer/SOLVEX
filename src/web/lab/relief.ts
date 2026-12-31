import { MAP_HEIGHT, MAP_WIDTH } from '../../shared/lab/maps.ts';
import manifest from './relief.json' with { type: 'json' };

/**
 * The relief picture under the map (Natural Earth II turned into the map's projection, see scripts/build-relief.py):
 * one small picture of the whole world, and two finer levels cut into tiles that load when they come into view.
 */

interface Level {
  width: number;
  height: number;
  tile?: number;
}
const LEVELS: Level[] = manifest.levels;

export interface ReliefView {
  /** canvas pixels per unit of the map */
  scale: number;
  /** the map point in the middle of the canvas */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ReliefPiece {
  url: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** the coarsest level that is stretched by no more than a third at this scale */
export function levelFor(scale: number): number {
  const i = LEVELS.findIndex((l) => l.width / MAP_WIDTH >= scale * 0.75);
  return i < 0 ? LEVELS.length - 1 : i;
}

/** where the pictures of one level go on the canvas: only those that can be seen */
export function piecesFor(level: number, view: ReliefView): ReliefPiece[] {
  const l = LEVELS[level]!;
  const k = view.scale / (l.width / MAP_WIDTH); // canvas pixels per picture pixel
  const left = view.width / 2 - (MAP_WIDTH / 2 + view.x) * view.scale;
  const top = view.height / 2 - (MAP_HEIGHT / 2 - view.y) * view.scale;
  if (!l.tile) return [{ url: `${manifest.path}/0.webp`, x: left, y: top, width: l.width * k, height: l.height * k }];
  const gutter = manifest.gutter;
  const cols = Math.ceil(l.width / l.tile);
  const rows = Math.ceil(l.height / l.tile);
  const range = (from: number, to: number, count: number): number[] => {
    const a = Math.max(0, Math.floor(from / l.tile!));
    const b = Math.min(count - 1, Math.floor(to / l.tile!));
    return Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i);
  };
  const out: ReliefPiece[] = [];
  for (const row of range(-top / k, (view.height - top) / k, rows)) {
    for (const col of range(-left / k, (view.width - left) / k, cols)) {
      const w = Math.min(l.tile, l.width - col * l.tile);
      const h = Math.min(l.tile, l.height - row * l.tile);
      // the picture has its gutter around it, so it overlaps its neighbours by those pixels
      out.push({ url: `${manifest.path}/${level}/${col}-${row}.webp`, x: left + (col * l.tile - gutter) * k, y: top + (row * l.tile - gutter) * k, width: (w + 2 * gutter) * k, height: (h + 2 * gutter) * k });
    }
  }
  return out;
}

// ─── loading ─────────────────────────────────────────────────────────────────

interface Picture {
  img: HTMLImageElement;
  state: 'loading' | 'ready' | 'failed';
  at: number;
}
/** decoded pictures, the least recently drawn first; a tile is about 1 MB once decoded */
const pictures = new Map<string, Picture>();
const MOST = 56;
const listeners = new Set<() => void>();

function picture(url: string): HTMLImageElement | null {
  const known = pictures.get(url);
  if (known) {
    if (known.state === 'failed' && Date.now() - known.at > 8000) pictures.delete(url);
    else {
      pictures.delete(url);
      pictures.set(url, known);
      return known.state === 'ready' ? known.img : null;
    }
  }
  const img = new Image();
  const entry: Picture = { img, state: 'loading', at: Date.now() };
  img.decoding = 'async';
  img.onload = () => {
    entry.state = 'ready';
    listeners.forEach((f) => f());
  };
  img.onerror = () => {
    entry.state = 'failed';
    entry.at = Date.now();
  };
  img.src = url;
  pictures.set(url, entry);
  for (const [key, p] of pictures) {
    if (pictures.size <= MOST) break;
    // the picture of the whole world stays: it is what shows while the others arrive
    if (p.state !== 'loading' && !key.endsWith('/0.webp')) pictures.delete(key);
  }
  return null;
}

export interface Relief {
  /** draws what has arrived; false while even the picture of the whole world is not there */
  draw(ctx: CanvasRenderingContext2D, view: ReliefView): boolean;
  destroy(): void;
}

export function createRelief(onLoad: () => void): Relief {
  listeners.add(onLoad);
  const put = (ctx: CanvasRenderingContext2D, p: ReliefPiece): boolean => {
    const img = picture(p.url);
    if (img) ctx.drawImage(img, p.x, p.y, p.width, p.height);
    return img !== null;
  };
  return {
    draw(ctx, view) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      if (!put(ctx, piecesFor(0, view)[0]!)) return false;
      const level = levelFor(view.scale);
      if (level > 0) for (const p of piecesFor(level, view)) put(ctx, p);
      return true;
    },
    destroy() {
      listeners.delete(onLoad);
    },
  };
}
