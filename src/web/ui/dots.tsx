/** The dot-matrix display: 5×7 glyphs drawn as SVG circles. Lit dots are big, unlit ones are tiny, like on the reference. */
import { memo, useRef } from 'react';

const ROWS: Record<string, string> = {
  A: '.###.|#...#|#...#|#####|#...#|#...#|#...#', B: '####.|#...#|#...#|####.|#...#|#...#|####.', C: '.###.|#...#|#....|#....|#....|#...#|.###.',
  D: '####.|#...#|#...#|#...#|#...#|#...#|####.', E: '#####|#....|#....|####.|#....|#....|#####', F: '#####|#....|#....|####.|#....|#....|#....',
  G: '.###.|#...#|#....|#.###|#...#|#...#|.###.', H: '#...#|#...#|#...#|#####|#...#|#...#|#...#', I: '.###.|..#..|..#..|..#..|..#..|..#..|.###.',
  J: '..###|...#.|...#.|...#.|...#.|#..#.|.##..', K: '#...#|#..#.|#.#..|##...|#.#..|#..#.|#...#', L: '#....|#....|#....|#....|#....|#....|#####',
  M: '#...#|##.##|#.#.#|#.#.#|#...#|#...#|#...#', N: '#...#|##..#|#.#.#|#..##|#...#|#...#|#...#', O: '.###.|#...#|#...#|#...#|#...#|#...#|.###.',
  P: '####.|#...#|#...#|####.|#....|#....|#....', Q: '.###.|#...#|#...#|#...#|#.#.#|#..#.|.##.#', R: '####.|#...#|#...#|####.|#.#..|#..#.|#...#',
  S: '.####|#....|#....|.###.|....#|....#|####.', T: '#####|..#..|..#..|..#..|..#..|..#..|..#..', U: '#...#|#...#|#...#|#...#|#...#|#...#|.###.',
  V: '#...#|#...#|#...#|#...#|#...#|.#.#.|..#..', W: '#...#|#...#|#...#|#.#.#|#.#.#|##.##|#...#', X: '#...#|#...#|.#.#.|..#..|.#.#.|#...#|#...#',
  Y: '#...#|#...#|.#.#.|..#..|..#..|..#..|..#..', Z: '#####|....#|...#.|..#..|.#...|#....|#####',
  '0': '.###.|#...#|#..##|#.#.#|##..#|#...#|.###.', '1': '..#..|.##..|..#..|..#..|..#..|..#..|.###.', '2': '.###.|#...#|....#|...#.|..#..|.#...|#####',
  '3': '.###.|#...#|....#|..##.|....#|#...#|.###.', '4': '...#.|..##.|.#.#.|#..#.|#####|...#.|...#.', '5': '#####|#....|####.|....#|....#|#...#|.###.',
  '6': '..##.|.#...|#....|####.|#...#|#...#|.###.', '7': '#####|....#|...#.|..#..|.#...|.#...|.#...', '8': '.###.|#...#|#...#|.###.|#...#|#...#|.###.',
  '9': '.###.|#...#|#...#|.####|....#|...#.|.##..',
  '.': '.....|.....|.....|.....|.....|.##..|.##..', ':': '.....|.##..|.##..|.....|.##..|.##..|.....', '-': '.....|.....|.....|#####|.....|.....|.....',
  '/': '....#|....#|...#.|..#..|.#...|#....|#....', '+': '.....|..#..|..#..|#####|..#..|..#..|.....', ' ': '.....|.....|.....|.....|.....|.....|.....',
  '?': '.###.|#...#|....#|...#.|..#..|.....|..#..',
};
const GLYPHS: Record<string, string[]> = Object.fromEntries(Object.entries(ROWS).map(([k, v]) => [k, v.split('|')]));
const BLANK = GLYPHS[' '] as string[];

interface Props {
  text: string;
  label?: string;
  className?: string;
  /** light the dots one after another */
  animate?: boolean;
  /** width of one dot column in px; without it the drawing fills the width of its container */
  unit?: number;
}

export const DotText = memo(function DotText({ text, label, className, animate = true, unit }: Props) {
  const chars = [...text.toUpperCase()];
  const dots: Array<{ key: string; x: number; y: number; on: boolean }> = [];
  let col = 0;
  chars.forEach((ch, i) => {
    const g = GLYPHS[ch] ?? BLANK;
    for (let y = 0; y < 7; y++) for (let x = 0; x < 5; x++) dots.push({ key: `${i}-${x}-${y}`, x: col + x, y, on: (g[y] as string)[x] === '#' });
    col += 5 + (i < chars.length - 1 ? 1 : 0);
  });
  return (
    <svg className={`dots${className ? ` ${className}` : ''}`} viewBox={`0 0 ${col} 7`} role="img" aria-label={label ?? text} preserveAspectRatio="xMinYMid meet" {...(unit ? { style: { width: col * unit, height: 7 * unit } } : {})}>
      {dots.map((d) =>
        d.on ? (
          <circle key={d.key} className={animate ? 'd dots-in' : 'd'} cx={d.x + 0.5} cy={d.y + 0.5} r={0.4} {...(animate ? { style: { animationDelay: `${d.x * 22 + d.y * 9}ms` } } : {})} />
        ) : (
          <circle key={d.key} className="o" cx={d.x + 0.5} cy={d.y + 0.5} r={0.085} />
        ),
      )}
    </svg>
  );
});

/** A row of dots as a progress meter: filled = done. */
export function DotMeter({ done, total, label }: { done: number; total: number; label?: string }) {
  const n = Math.min(20, Math.max(1, total));
  const filled = Math.min(n, Math.round((Math.min(done, total) / Math.max(1, total)) * n));
  // the dots that are lit when the meter appears light up one after another; one lit later pops on its own, at once
  const initial = useRef(filled);
  return (
    <span className="meter" role="img" aria-label={label ?? `${done} из ${total}`}>
      {Array.from({ length: n }, (_, i) => (
        <i key={i} className={i < filled ? 'on' : ''} style={{ ['--mi' as string]: i < initial.current ? i : 0 }} />
      ))}
    </span>
  );
}
