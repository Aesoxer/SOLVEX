/**
 * Snake: the rules only, no drawing and no clock, so they can be tested without a browser.
 * The board is a grid; the snake is a list of cells with the head first. `step` makes one move.
 */
export type Dir = 'up' | 'down' | 'left' | 'right';

export interface Cell {
  x: number;
  y: number;
}

export interface SnakeOptions {
  cols: number;
  rows: number;
  /** true: the snake comes out on the opposite side; false: a wall ends the game */
  wrap: boolean;
  /** makes the food positions repeatable (tests); a random one is taken when omitted */
  seed?: number;
}

export interface SnakeState {
  cols: number;
  rows: number;
  wrap: boolean;
  /** head first */
  snake: Cell[];
  /** direction of the last move */
  dir: Dir;
  /** turns that were asked for but not yet made (at most two, so a quick double swipe is not lost) */
  queue: Dir[];
  /** null when the board is full */
  food: Cell | null;
  score: number;
  alive: boolean;
  won: boolean;
  steps: number;
  /** state of the pseudo-random generator */
  rng: number;
  /** why the game ended */
  death: 'wall' | 'self' | null;
}

export const DELTA: Record<Dir, Cell> = { up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };
export const OPPOSITE: Record<Dir, Dir> = { up: 'down', down: 'up', left: 'right', right: 'left' };
export const MAX_QUEUE = 2;

/** Small seeded generator (mulberry32): the next state and a number in [0, 1). */
function nextRandom(state: number): { state: number; value: number } {
  const s = (state + 0x6d2b79f5) | 0;
  let t = s;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return { state: s, value: ((t ^ (t >>> 14)) >>> 0) / 4294967296 };
}

const key = (c: Cell): number => c.y * 1000 + c.x;

/** A free cell chosen at random, or null when the snake fills the whole board. */
function placeFood(cols: number, rows: number, snake: Cell[], rng: number): { food: Cell | null; rng: number } {
  const taken = new Set(snake.map(key));
  const free: Cell[] = [];
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) if (!taken.has(y * 1000 + x)) free.push({ x, y });
  if (free.length === 0) return { food: null, rng };
  const r = nextRandom(rng);
  return { food: free[Math.floor(r.value * free.length)] as Cell, rng: r.state };
}

export function createSnake(o: SnakeOptions): SnakeState {
  const cx = Math.floor(o.cols / 2);
  const cy = Math.floor(o.rows / 2);
  const snake: Cell[] = [{ x: cx, y: cy }, { x: cx - 1, y: cy }, { x: cx - 2, y: cy }];
  const seed = o.seed ?? Math.floor(Math.random() * 2 ** 31);
  const placed = placeFood(o.cols, o.rows, snake, seed);
  return { cols: o.cols, rows: o.rows, wrap: o.wrap, snake, dir: 'right', queue: [], food: placed.food, score: 0, alive: true, won: false, steps: 0, rng: placed.rng, death: null };
}

/** Asks for a turn. Turning back on itself and repeating the same direction are ignored. */
export function turn(s: SnakeState, d: Dir): SnakeState {
  if (!s.alive) return s;
  const last = s.queue.length > 0 ? (s.queue[s.queue.length - 1] as Dir) : s.dir;
  if (d === last || d === OPPOSITE[last]) return s;
  if (s.queue.length >= MAX_QUEUE) return s;
  return { ...s, queue: [...s.queue, d] };
}

/** One move. A finished game stays as it is. */
export function step(s: SnakeState): SnakeState {
  if (!s.alive) return s;
  const dir = s.queue[0] ?? s.dir;
  const queue = s.queue.slice(1);
  const head = s.snake[0] as Cell;
  const d = DELTA[dir];
  let nx = head.x + d.x;
  let ny = head.y + d.y;

  if (s.wrap) {
    nx = (nx + s.cols) % s.cols;
    ny = (ny + s.rows) % s.rows;
  } else if (nx < 0 || ny < 0 || nx >= s.cols || ny >= s.rows) {
    return { ...s, dir, queue, alive: false, death: 'wall' };
  }

  const eats = s.food !== null && s.food.x === nx && s.food.y === ny;
  // the tail moves away on the same step, so the cell it leaves may be entered, unless the snake grows
  const body = eats ? s.snake : s.snake.slice(0, -1);
  if (body.some((c) => c.x === nx && c.y === ny)) return { ...s, dir, queue, alive: false, death: 'self' };

  const snake = [{ x: nx, y: ny }, ...(eats ? s.snake : s.snake.slice(0, -1))];
  if (!eats) return { ...s, snake, dir, queue, steps: s.steps + 1 };

  const placed = placeFood(s.cols, s.rows, snake, s.rng);
  const won = placed.food === null;
  return { ...s, snake, dir, queue, food: placed.food, rng: placed.rng, score: s.score + 1, steps: s.steps + 1, alive: !won, won };
}

/** Milliseconds per move: starts calm and gets quicker with every apple, but never faster than 70 ms. */
export function speedMs(score: number): number {
  return Math.max(70, Math.round(140 - score * 2.5));
}
