import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSnake, speedMs, step, turn } from '../src/shared/lab/snake.ts';
import type { Cell, SnakeState } from '../src/shared/lab/snake.ts';

const board = (over: Partial<SnakeState> = {}): SnakeState => ({ ...createSnake({ cols: 8, rows: 8, wrap: false, seed: 1 }), ...over });
const at = (s: SnakeState): string => s.snake.map((c) => `${c.x},${c.y}`).join(' ');

test('a new game: three cells in the middle heading right, food on a free cell', () => {
  const s = createSnake({ cols: 15, rows: 15, wrap: false, seed: 7 });
  assert.equal(s.snake.length, 3);
  assert.deepEqual(s.snake[0], { x: 7, y: 7 });
  assert.equal(s.dir, 'right');
  assert.ok(s.alive && !s.won && s.score === 0);
  assert.ok(s.food && !s.snake.some((c) => c.x === (s.food as Cell).x && c.y === (s.food as Cell).y));
});

test('the same seed gives the same game, another seed gives other food', () => {
  const a = createSnake({ cols: 15, rows: 15, wrap: false, seed: 5 });
  const b = createSnake({ cols: 15, rows: 15, wrap: false, seed: 5 });
  assert.deepEqual(a.food, b.food);
  const foods = new Set(Array.from({ length: 12 }, (_, i) => JSON.stringify(createSnake({ cols: 15, rows: 15, wrap: false, seed: i }).food)));
  assert.ok(foods.size > 6, 'food is spread over the board');
});

test('step moves the whole snake by one cell and keeps its length', () => {
  let s = board({ food: { x: 0, y: 0 } });
  const before = s.snake.length;
  s = step(s);
  assert.equal(at(s), '5,4 4,4 3,4');
  assert.equal(s.snake.length, before);
  assert.equal(s.steps, 1);
});

test('turns: no reversing, no repeats, at most two waiting, made one per step', () => {
  let s = board({ food: { x: 0, y: 0 } });
  assert.equal(turn(s, 'left'), s, 'a turn back is ignored');
  assert.equal(turn(s, 'right'), s, 'the same direction is ignored');
  s = turn(s, 'up');
  s = turn(s, 'left');
  assert.deepEqual(s.queue, ['up', 'left'], 'a quick double swipe is kept');
  assert.equal(turn(s, 'down'), s, 'down after left is allowed in principle, but the queue is full');
  s = step(s);
  assert.equal(s.dir, 'up');
  assert.equal(at(s), '4,3 4,4 3,4');
  s = step(s);
  assert.equal(s.dir, 'left');
  assert.equal(at(s), '3,3 4,3 4,4');
});

test('a turn that would reverse the snake after a queued turn is also ignored', () => {
  let s = board({ food: { x: 0, y: 0 } });
  s = turn(s, 'up');
  assert.equal(turn(s, 'down'), s, 'down right after up is a reversal of the pending move');
});

test('eating: the snake grows, the score rises, new food appears on a free cell', () => {
  let s = board({ food: { x: 5, y: 4 } });
  s = step(s);
  assert.equal(s.snake.length, 4);
  assert.equal(s.score, 1);
  assert.ok(s.food);
  assert.ok(!s.snake.some((c) => c.x === (s.food as Cell).x && c.y === (s.food as Cell).y));
  assert.ok(s.alive);
});

test('walls end the game, wrapping lets the snake through', () => {
  let s = board({ snake: [{ x: 7, y: 3 }, { x: 6, y: 3 }, { x: 5, y: 3 }], food: { x: 0, y: 0 } });
  s = step(s);
  assert.ok(!s.alive);
  assert.equal(s.death, 'wall');
  assert.equal(at(s), '7,3 6,3 5,3', 'the snake stays where it was');
  assert.equal(step(s), s, 'a finished game does not move');

  let w = createSnake({ cols: 8, rows: 8, wrap: true, seed: 1 });
  w = { ...w, snake: [{ x: 7, y: 3 }, { x: 6, y: 3 }, { x: 5, y: 3 }], food: { x: 0, y: 0 } };
  w = step(w);
  assert.ok(w.alive || w.score === 1);
  assert.equal(w.snake[0]?.x, 0);
  w = { ...createSnake({ cols: 8, rows: 8, wrap: true, seed: 1 }), snake: [{ x: 3, y: 0 }, { x: 3, y: 1 }, { x: 3, y: 2 }], dir: 'up', food: { x: 6, y: 6 } };
  w = step(w);
  assert.deepEqual(w.snake[0], { x: 3, y: 7 }, 'out at the top, in at the bottom');
});

test('biting itself ends the game; the cell the tail leaves is free', () => {
  // a loop: head at (3,3) heading down into the body at (3,4)
  const loop: Cell[] = [{ x: 3, y: 3 }, { x: 4, y: 3 }, { x: 4, y: 4 }, { x: 3, y: 4 }, { x: 2, y: 4 }, { x: 2, y: 3 }];
  let s = board({ snake: loop, dir: 'left', food: { x: 0, y: 0 }, queue: ['down'] });
  s = step(s);
  assert.ok(!s.alive);
  assert.equal(s.death, 'self');

  // a square of four: the head may enter the cell the tail is just leaving
  const square: Cell[] = [{ x: 3, y: 3 }, { x: 4, y: 3 }, { x: 4, y: 4 }, { x: 3, y: 4 }];
  let t = board({ snake: square, dir: 'left', food: { x: 0, y: 0 }, queue: ['down'] });
  t = step(t);
  assert.ok(t.alive, 'following its own tail is allowed');
  assert.equal(at(t), '3,4 3,3 4,3 4,4');
});

test('filling the board wins the game', () => {
  const cols = 3, rows = 2;
  // snake of five cells, one cell left: the food, right next to the head
  const snake: Cell[] = [{ x: 1, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 }];
  let s: SnakeState = { ...createSnake({ cols, rows, wrap: false, seed: 1 }), snake, dir: 'right', food: { x: 2, y: 0 } };
  s = step(s);
  assert.equal(s.snake.length, 6);
  assert.equal(s.food, null);
  assert.ok(s.won && !s.alive);
});

test('speed: calm at the start, quicker with the score, never faster than 70 ms', () => {
  assert.equal(speedMs(0), 140);
  assert.ok(speedMs(10) < speedMs(0));
  assert.equal(speedMs(100), 70);
  for (let i = 1; i < 60; i++) assert.ok(speedMs(i) <= speedMs(i - 1));
});

test('a long random game never puts food on the snake and never loses a cell', () => {
  let s = createSnake({ cols: 15, rows: 15, wrap: true, seed: 42 });
  const dirs = ['up', 'right', 'down', 'left'] as const;
  let r = 12345;
  for (let i = 0; i < 4000 && s.alive; i++) {
    r = (r * 1103515245 + 12345) & 0x7fffffff;
    if (i % 3 === 0) s = turn(s, dirs[r % 4] as (typeof dirs)[number]);
    const len = s.snake.length;
    const next = step(s);
    if (next.alive) {
      assert.equal(next.snake.length, len + (next.score - s.score), 'length = start + apples');
      const seen = new Set(next.snake.map((c) => `${c.x},${c.y}`));
      assert.equal(seen.size, next.snake.length, 'no cell twice');
      if (next.food) assert.ok(!seen.has(`${next.food.x},${next.food.y}`), 'food is on a free cell');
    }
    s = next;
  }
});
