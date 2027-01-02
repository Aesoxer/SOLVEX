import { inside } from '../../shared/lab/maps.ts';
import { cityShown, webZoom } from '../../shared/lab/political.ts';
import type { City, Country, Disputed, Political } from '../../shared/lab/political.ts';
import type { Frame, Painter, Tone } from './mapView.ts';
import { TONES } from './mapView.ts';

/**
 * The political layer over the relief: countries in colours no two neighbours share, their borders, areas of dispute
 * hatched, and names of countries and cities that give way to one another instead of overlapping.
 */

export interface PoliticsView {
  country?: Country | undefined;
  city?: City | undefined;
  dispute?: Disputed | undefined;
  marks?: Array<{ country: Country; tone: Tone }>;
  /** false while the game asks: a name on the map would be the answer */
  names: boolean;
}

const FILLS = ['#ff6b6b', '#4dabf7', '#ffd43b', '#69db7c', '#b197fc', '#ffa94d', '#63e6be'];
const LOOK = {
  dark: { fill: 0.32, border: 'rgba(255,255,255,0.7)', text: '#ffffff', halo: 'rgba(0,0,0,0.75)', city: '#ffffff', rim: '#101014', hatch: 'rgba(255,255,255,0.55)' },
  light: { fill: 0.36, border: 'rgba(70,30,55,0.72)', text: '#111113', halo: 'rgba(255,255,255,0.9)', city: '#111113', rim: '#ffffff', hatch: 'rgba(30,20,30,0.45)' },
};
const FONT = '-apple-system, BlinkMacSystemFont, system-ui, sans-serif';
/** places inside a frame to try for a name, the middle first */
const SPOTS = [[0.5, 0.5], [0.3, 0.5], [0.7, 0.5], [0.5, 0.3], [0.5, 0.7], [0.3, 0.3], [0.7, 0.7], [0.3, 0.7], [0.7, 0.3]] as const;

const trace = (rings: Float32Array[], into = new Path2D()): Path2D => {
  for (const r of rings) {
    into.moveTo(r[0]!, r[1]!);
    for (let i = 2; i + 1 < r.length; i += 2) into.lineTo(r[i]!, r[i + 1]!);
    into.closePath();
  }
  return into;
};

const shapes = new WeakMap<Country, Path2D>();
const pathFor = (c: Country): Path2D => shapes.get(c) ?? shapes.set(c, trace(c.rings)).get(c)!;
const borderPaths = new WeakMap<Political, Path2D>();
const bordersOf = (p: Political): Path2D => {
  let path = borderPaths.get(p);
  if (!path) {
    path = new Path2D();
    for (const line of p.borders) {
      path.moveTo(line[0]!, line[1]!);
      for (let i = 2; i + 1 < line.length; i += 2) path.lineTo(line[i]!, line[i + 1]!);
    }
    borderPaths.set(p, path);
  }
  return path;
};
const bySize = new WeakMap<Political, Country[]>();
const largestFirst = (p: Political): Country[] => bySize.get(p) ?? bySize.set(p, [...p.countries].sort((a, b) => b.area - a.area)).get(p)!;

/** diagonal lines at a steady pitch on the screen, whatever the zoom */
function hatching(ctx: CanvasRenderingContext2D, color: string, dpr: number): CanvasPattern {
  const size = Math.round(8 * dpr);
  const tile = document.createElement('canvas');
  tile.width = tile.height = size;
  const t = tile.getContext('2d')!;
  t.strokeStyle = color;
  t.lineWidth = 1.4 * dpr;
  t.beginPath();
  for (const shift of [-size, 0, size]) {
    t.moveTo(shift, size);
    t.lineTo(shift + size, 0);
  }
  t.stroke();
  return ctx.createPattern(tile, 'repeat')!;
}

const onCanvas = (rings: Float32Array[], f: Frame): Path2D => {
  const path = new Path2D();
  for (const r of rings) {
    path.moveTo(...f.toScreen(r[0]!, r[1]!));
    for (let i = 2; i + 1 < r.length; i += 2) path.lineTo(...f.toScreen(r[i]!, r[i + 1]!));
    path.closePath();
  }
  return path;
};

type Rect = [number, number, number, number];

export function painter(p: Political, view: PoliticsView): Painter {
  const seen = (b: Country['box'], f: Frame): boolean => b.x1 >= f.box.x0 && b.x0 <= f.box.x1 && b.y1 >= f.box.y0 && b.y0 <= f.box.y1;

  return {
    shapes(f) {
      const { ctx } = f;
      const look = f.light ? LOOK.light : LOOK.dark;
      const px = (n: number): number => (n * f.dpr) / f.scale;
      const zoom = webZoom(f.scale / f.dpr);

      ctx.globalAlpha = look.fill;
      for (const c of p.countries) {
        if (c.id === 'ATA' || !seen(c.box, f)) continue;
        ctx.fillStyle = FILLS[c.color]!;
        ctx.fill(pathFor(c), 'evenodd');
      }
      ctx.globalAlpha = 1;
      ctx.strokeStyle = look.border;
      ctx.lineWidth = px(zoom > 3 ? 1.2 : 0.7);
      ctx.stroke(bordersOf(p));

      const paint = (c: Country, color: string): void => {
        ctx.globalAlpha = 0.55;
        ctx.fillStyle = color;
        ctx.fill(pathFor(c), 'evenodd');
        ctx.globalAlpha = 1;
        ctx.strokeStyle = color;
        ctx.lineWidth = px(2.2);
        ctx.stroke(pathFor(c));
      };
      if (view.country) paint(view.country, TONES.on);
      for (const m of view.marks ?? []) paint(m.country, TONES[m.tone]);

      // hatching and dashes are measured on the screen
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const hatch = hatching(ctx, look.hatch, f.dpr);
      for (const d of p.disputed) {
        if (!seen(d.box, f)) continue;
        const chosen = view.dispute === d;
        const path = onCanvas(d.rings, f);
        ctx.fillStyle = chosen ? hatching(ctx, TONES.on, f.dpr) : hatch;
        ctx.fill(path, 'evenodd');
        ctx.setLineDash(chosen ? [] : [4 * f.dpr, 3 * f.dpr]);
        ctx.strokeStyle = chosen ? TONES.on : look.hatch;
        ctx.lineWidth = (chosen ? 2 : 1) * f.dpr;
        ctx.stroke(path);
      }
      ctx.restore();

      // states too small to be seen get a dot of their own once the map comes closer
      if (zoom < 2) return;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      for (const c of p.countries) {
        if (!seen(c.box, f) || Math.max(c.main.x1 - c.main.x0, c.main.y1 - c.main.y0) * f.scale >= 6 * f.dpr) continue;
        const mark = view.marks?.find((m) => m.country === c);
        const [x, y] = f.toScreen(...c.at);
        ctx.beginPath();
        ctx.arc(x, y, (mark || view.country === c ? 6 : 4) * f.dpr, 0, 2 * Math.PI);
        ctx.fillStyle = mark ? TONES[mark.tone] : view.country === c ? TONES.on : FILLS[c.color]!;
        ctx.fill();
        ctx.strokeStyle = look.rim;
        ctx.lineWidth = 1.5 * f.dpr;
        ctx.stroke();
      }
      ctx.restore();
    },

    names(f) {
      const { ctx } = f;
      const look = f.light ? LOOK.light : LOOK.dark;
      const d = f.dpr;
      const zoom = webZoom(f.scale / d);
      const placed: Rect[] = [];
      const free = ([a, b, c, e]: Rect): boolean => placed.every(([x0, y0, x1, y1]) => c < x0 || a > x1 || e < y0 || b > y1);
      const visible = (x: number, y: number): boolean => x >= 0 && y >= 0 && x <= f.width && y <= f.height;
      const write = (text: string, x: number, y: number, color: string): void => {
        ctx.strokeStyle = look.halo;
        ctx.lineWidth = 3.5 * d;
        ctx.strokeText(text, x, y);
        ctx.fillStyle = color;
        ctx.fillText(text, x, y);
      };
      const dot = (city: City, x: number, y: number, chosen: boolean): void => {
        ctx.beginPath();
        ctx.arc(x, y, (chosen ? 6 : city.capital ? 4 : 2.6) * d, 0, 2 * Math.PI);
        ctx.fillStyle = chosen ? TONES.on : look.city;
        ctx.fill();
        ctx.strokeStyle = look.rim;
        ctx.lineWidth = (city.capital || chosen ? 1.8 : 1) * d;
        ctx.stroke();
      };
      const cityName = (city: City, x: number, y: number, chosen: boolean): void => {
        ctx.font = `${chosen || city.capital ? 600 : 500} ${(chosen ? 13 : 11) * d}px ${FONT}`;
        const w = ctx.measureText(city.name).width;
        const gap = (chosen ? 9 : 7) * d;
        const left = x + gap + w > f.width; // near the right edge the name goes to the other side
        const box: Rect = left ? [x - gap - w, y - 7 * d, x - gap, y + 7 * d] : [x + gap, y - 7 * d, x + gap + w, y + 7 * d];
        if (!chosen && !free(box)) return;
        placed.push(box);
        ctx.textAlign = left ? 'right' : 'left';
        write(city.name, left ? x - gap : x + gap, y, chosen ? TONES.on : look.text);
      };
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.setLineDash([]);

      // what was chosen is named first, so that nothing else takes its place
      if (view.city) {
        const [x, y] = f.toScreen(view.city.x, view.city.y);
        if (visible(x, y)) {
          dot(view.city, x, y, true);
          cityName(view.city, x, y, true);
        }
      }
      if (!view.names) return;
      /** where a country is named: its own spot or, for one that fills a good part of the view, a spot that is seen */
      const spotOf = (c: Country): [number, number] | null => {
        const own = f.toScreen(...c.at);
        if (visible(...own)) return own;
        const x0 = Math.max(f.box.x0, c.main.x0);
        const x1 = Math.min(f.box.x1, c.main.x1);
        const y0 = Math.max(f.box.y0, c.main.y0);
        const y1 = Math.min(f.box.y1, c.main.y1);
        if (x1 <= x0 || y1 <= y0 || (x1 - x0) * (y1 - y0) < 0.08 * (f.box.x1 - f.box.x0) * (f.box.y1 - f.box.y0)) return null;
        for (const [u, v] of SPOTS) {
          const [px, py] = [x0 + u * (x1 - x0), y0 + v * (y1 - y0)];
          if (inside(px, py, c.rings)) return f.toScreen(px, py);
        }
        return null;
      };
      const countryName = (c: Country, always: boolean, color: string): void => {
        ctx.font = `700 ${(zoom < 2 ? 11 : 12) * d}px ${FONT}`;
        const w = ctx.measureText(c.name).width;
        const roomy = (c.main.x1 - c.main.x0) * f.scale > w * 0.6 && (c.main.y1 - c.main.y0) * f.scale > 10 * d;
        if (!always && !roomy) return;
        const spot = spotOf(c);
        if (!spot) return;
        const [x, y] = [Math.min(f.width - w / 2 - 3 * d, Math.max(w / 2 + 3 * d, spot[0])), spot[1]];
        const box: Rect = [x - w / 2 - 3 * d, y - 8 * d, x + w / 2 + 3 * d, y + 8 * d];
        if (!always && !free(box)) return;
        placed.push(box);
        ctx.textAlign = 'center';
        write(c.name, x, y, color);
      };
      // white or black reads better than orange on the orange of the chosen country
      if (view.country) countryName(view.country, true, look.text);
      for (const m of view.marks ?? []) countryName(m.country, true, look.text);
      for (const c of largestFirst(p)) if (c !== view.country) countryName(c, false, look.text);

      if (zoom < 1.7) return;
      let dots = 0;
      let names = 0;
      for (const city of p.cities) {
        if (city === view.city || !cityShown(city, zoom)) continue;
        const [x, y] = f.toScreen(city.x, city.y);
        if (!visible(x, y)) continue;
        dot(city, x, y, false);
        if (names < 60) {
          const before = placed.length;
          cityName(city, x, y, false);
          if (placed.length > before) names++;
        }
        if (++dots >= 300) break;
      }
    },
  };
}
