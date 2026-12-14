/**
 * Renders the app icon (public/icons/*.png) and the iPhone launch pictures (public/splash/*.png) from code.
 * The look is the one of the app: black, white dots of the 5×7 dot-matrix display. Dev-time only: needs `sharp`, the PNGs are committed.
 * Run: node scripts/make-icons.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { SCREENS, splashName } from './splash-sizes.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const iconsDir = join(root, 'public', 'icons');
const splashDir = join(root, 'public', 'splash');
mkdirSync(iconsDir, { recursive: true });
mkdirSync(splashDir, { recursive: true });

/** the same 5×7 glyphs as src/web/ui/dots.tsx (only the letters of the name) */
const GLYPHS: Record<string, string[]> = {
  S: '.####|#....|#....|.###.|....#|....#|####.'.split('|'),
  O: '.###.|#...#|#...#|#...#|#...#|#...#|.###.'.split('|'),
  L: '#....|#....|#....|#....|#....|#....|#####'.split('|'),
  V: '#...#|#...#|#...#|#...#|#...#|.#.#.|..#..'.split('|'),
  E: '#####|#....|#....|####.|#....|#....|#####'.split('|'),
  X: '#...#|#...#|.#.#.|..#..|.#.#.|#...#|#...#'.split('|'),
};

/** a word as dots: lit ones are big and white, unlit ones are tiny (like in the app). Returns the svg circles and the size in cells. */
function dots(word: string, cell: number): { svg: string; w: number; h: number } {
  const out: string[] = [];
  let col = 0;
  [...word].forEach((ch, i) => {
    const g = GLYPHS[ch] as string[];
    for (let y = 0; y < 7; y++)
      for (let x = 0; x < 5; x++) {
        const on = (g[y] as string)[x] === '#';
        const cx = ((col + x) * cell + cell / 2).toFixed(2);
        const cy = (y * cell + cell / 2).toFixed(2);
        out.push(on ? `<circle cx="${cx}" cy="${cy}" r="${(cell * 0.4).toFixed(2)}" fill="#fff"/>` : `<circle cx="${cx}" cy="${cy}" r="${(cell * 0.085).toFixed(2)}" fill="#fff" fill-opacity="0.2"/>`);
      }
    col += 5 + (i < word.length - 1 ? 1 : 0);
  });
  return { svg: out.join(''), w: col * cell, h: 7 * cell };
}

/**
 * The icon: a black tile with the white dot-matrix "S".
 * pad: share of the canvas kept free around the tile (maskable icons need a safe zone); rounded: draw the squircle ourselves
 * (iOS and Android round the corners themselves, so those files are plain squares).
 */
const icon = (pad: number, rounded: boolean): string => {
  const s = 512;
  const inner = s * (1 - pad * 2);
  const r = rounded ? inner * 0.225 : 0;
  // a plain square fills the whole canvas (the system draws the corners); only the artwork keeps the safe zone
  const o = rounded ? s * pad : 0;
  const side = rounded ? inner : s;
  const cell = 46;
  const g = dots('S', cell);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 ${s} ${s}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#232327"/><stop offset="0.5" stop-color="#050506"/><stop offset="1" stop-color="#000"/></linearGradient>
    <radialGradient id="sheen" cx="0.3" cy="0.05" r="0.8"><stop offset="0" stop-color="#fff" stop-opacity="0.16"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
  </defs>
  <rect x="${o}" y="${o}" width="${side}" height="${side}" rx="${r}" fill="url(#bg)"/>
  <rect x="${o}" y="${o}" width="${side}" height="${side}" rx="${r}" fill="url(#sheen)"/>
  <g transform="translate(${s / 2} ${s / 2}) scale(${inner / 512}) translate(${-g.w / 2} ${-g.h / 2})">${g.svg}</g>
</svg>`;
};

const jobs: Array<[string, number, number, boolean]> = [
  ['icon-512.png', 512, 0.04, true],
  ['icon-192.png', 192, 0.04, true],
  ['icon-maskable-512.png', 512, 0.14, false],
  ['apple-touch-icon.png', 180, 0, false], // iOS rounds the corners itself and dislikes transparency
  ['icon-32.png', 32, 0.02, true],
];
for (const [name, size, pad, rounded] of jobs) {
  let img = sharp(Buffer.from(icon(pad, rounded)), { density: 144 }).resize(size, size);
  if (name === 'apple-touch-icon.png' || name.startsWith('icon-maskable')) img = img.flatten({ background: '#000000' });
  writeFileSync(join(iconsDir, name), await img.png({ compressionLevel: 9 }).toBuffer());
}
writeFileSync(join(iconsDir, 'logo.svg'), icon(0.04, true));

/** launch pictures: black, the name in dots a little above the middle (iOS shows it until the first frame of the app is ready) */
for (const sc of SCREENS) {
  const W = sc.w * sc.dpr;
  const H = sc.h * sc.dpr;
  const cell = (W * 0.42) / 35; // 6 letters of 5 columns + 5 gaps
  const g = dots('SOLVEX', cell);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="#000"/><g transform="translate(${((W - g.w) / 2).toFixed(1)} ${(H * 0.46 - g.h / 2).toFixed(1)})">${g.svg}</g></svg>`;
  writeFileSync(join(splashDir, splashName(sc)), await sharp(Buffer.from(svg), { density: 72 }).flatten({ background: '#000000' }).png({ compressionLevel: 9, palette: true, colours: 16 }).toBuffer());
}
console.log('icons written to', iconsDir, '| launch pictures:', SCREENS.length, 'in', splashDir);
