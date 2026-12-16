import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { DELTA, createSnake, speedMs, step, turn } from '../../shared/lab/snake.ts';
import type { Cell, Dir, SnakeState } from '../../shared/lab/snake.ts';
import { Icon } from '../ui/Icon.tsx';
import { Button, Segmented, Switch } from '../ui/kit.tsx';

const COLS = 15;
const ROWS = 15;
const SWIPE = 22; // px of finger travel that count as a swipe
type Phase = 'ready' | 'playing' | 'paused' | 'over';
type Mode = 'walls' | 'wrap';

const store = {
  get(k: string): string | null {
    try {
      return localStorage.getItem(k);
    } catch {
      return null; // private mode or blocked storage: the game still works, it just forgets
    }
  },
  set(k: string, v: string): void {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* ignore */
    }
  },
};
const readBest = (m: Mode): number => Number(store.get(`solvex.snake.best.${m}`)) || 0;

const KEYS: Record<string, Dir> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', w: 'up', s: 'down', a: 'left', d: 'right', W: 'up', S: 'down', A: 'left', D: 'right', ц: 'up', ы: 'down', ф: 'left', в: 'right' };

/** Where a segment is drawn: between its previous and its new cell. A jump across the edge (wrap) is not tweened. */
function lerpCell(from: Cell, to: Cell, a: number): { x: number; y: number } {
  if (Math.abs(to.x - from.x) > 1 || Math.abs(to.y - from.y) > 1) return { x: to.x, y: to.y };
  return { x: from.x + (to.x - from.x) * a, y: from.y + (to.y - from.y) * a };
}

export function draw(ctx: CanvasRenderingContext2D, size: number, g: SnakeState, prev: Cell[], alpha: number, time: number, calm: boolean, over: boolean): void {
  const cell = size / COLS;
  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = '#070707';
  ctx.fillRect(0, 0, size, size);

  // grid
  ctx.strokeStyle = 'rgba(255,255,255,0.17)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 1; i < COLS; i++) {
    const p = Math.round(i * cell) + 0.5;
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
  }
  ctx.stroke();

  // food: a white ball with a soft halo that breathes
  if (g.food) {
    const pulse = calm ? 0 : Math.sin(time / 260) * 0.04;
    const fx = (g.food.x + 0.5) * cell;
    const fy = (g.food.y + 0.5) * cell;
    const halo = ctx.createRadialGradient(fx, fy, cell * 0.1, fx, fy, cell * (0.95 + pulse));
    halo.addColorStop(0, 'rgba(255,255,255,0.34)');
    halo.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = halo;
    ctx.fillRect(fx - cell, fy - cell, cell * 2, cell * 2);
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(fx, fy, cell * (0.32 + pulse), 0, Math.PI * 2);
    ctx.fill();
  }

  const head = g.snake[0] as Cell;
  const hp = lerpCell(prev[0] ?? head, head, alpha);
  const hx = (hp.x + 0.5) * cell;
  const hy = (hp.y + 0.5) * cell;

  // a soft halo under the head, like the ball's
  if (!over) {
    const glow = ctx.createRadialGradient(hx, hy, cell * 0.3, hx, hy, cell * 1.25);
    glow.addColorStop(0, 'rgba(255,255,255,0.16)');
    glow.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(hx - cell * 1.3, hy - cell * 1.3, cell * 2.6, cell * 2.6);
  }

  // the worm: a chain of balls, bright at the head and fading towards the tail
  const n = g.snake.length;
  const dim = over ? 0.55 : 1;
  for (let i = n - 1; i >= 0; i--) {
    const to = g.snake[i] as Cell;
    const from = prev[i] ?? prev[prev.length - 1] ?? to; // a new tail cell grows out of the old tail
    const p = lerpCell(from, to, alpha);
    const t = n > 1 ? i / (n - 1) : 0;
    const bright = (1 - 0.66 * t) * dim;
    const r = cell * (i === 0 ? 0.58 : 0.54 - 0.16 * t); // the balls overlap, so the body reads as one soft chain
    const x = (p.x + 0.5) * cell;
    const y = (p.y + 0.5) * cell;
    const grad = ctx.createRadialGradient(x - r * 0.3, y - r * 0.35, r * 0.1, x, y, r);
    grad.addColorStop(0, `rgba(255,255,255,${Math.min(1, bright + 0.12)})`);
    grad.addColorStop(1, `rgba(214,214,214,${bright * 0.82})`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // the head: two eyes and a small antenna in the direction of travel
  const d = DELTA[g.dir];
  const px = -d.y;
  const py = d.x;
  ctx.fillStyle = '#0a0a0a';
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.arc(hx + d.x * cell * 0.13 + px * side * cell * 0.17, hy + d.y * cell * 0.13 + py * side * cell * 0.17, cell * 0.085, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = `rgba(255,255,255,${0.95 * dim})`;
  ctx.lineWidth = Math.max(1.5, cell * 0.05);
  ctx.lineCap = 'round';
  const bx = hx + d.x * cell * 0.5;
  const by = hy + d.y * cell * 0.5;
  const tx = hx + d.x * cell * 0.7;
  const ty = hy + d.y * cell * 0.7;
  ctx.beginPath();
  ctx.moveTo(bx, by);
  ctx.lineTo(tx, ty);
  for (const side of [-1, 1]) {
    ctx.moveTo(tx, ty);
    ctx.lineTo(tx + d.x * cell * 0.17 + px * side * cell * 0.13, ty + d.y * cell * 0.17 + py * side * cell * 0.13);
  }
  ctx.stroke();
}

export default function Snake() {
  const [mode, setMode] = useState<Mode>('walls');
  const [phase, setPhase] = useState<Phase>('ready');
  const [score, setScore] = useState(0);
  const [best, setBest] = useState(() => readBest('walls'));
  const [pad, setPad] = useState(() => store.get('solvex.snake.pad') === '1');
  const [won, setWon] = useState(false);

  const canvas = useRef<HTMLCanvasElement>(null);
  const game = useRef<SnakeState>(createSnake({ cols: COLS, rows: ROWS, wrap: false }));
  const prev = useRef<Cell[]>(game.current.snake);
  const phaseRef = useRef<Phase>('ready');
  const modeRef = useRef<Mode>('walls');
  const acc = useRef(0);
  const alpha = useRef(1);
  const size = useRef(0);
  const touch = useRef<{ x: number; y: number; sx: number; sy: number; moved: boolean } | null>(null);

  const setPhaseBoth = useCallback((p: Phase): void => {
    phaseRef.current = p;
    setPhase(p);
  }, []);

  const fresh = useCallback((m: Mode): void => {
    game.current = createSnake({ cols: COLS, rows: ROWS, wrap: m === 'wrap' });
    prev.current = game.current.snake;
    acc.current = 0;
    alpha.current = 1;
    setScore(0);
    setWon(false);
  }, []);

  const begin = useCallback((): void => {
    if (phaseRef.current === 'over') fresh(modeRef.current);
    if (phaseRef.current !== 'playing') setPhaseBoth('playing');
  }, [fresh, setPhaseBoth]);

  const pause = useCallback((): void => {
    if (phaseRef.current === 'playing') setPhaseBoth('paused');
  }, [setPhaseBoth]);

  const steer = useCallback((d: Dir): void => {
    if (phaseRef.current === 'over') return;
    game.current = turn(game.current, d);
    if (phaseRef.current !== 'playing') begin();
  }, [begin]);

  const changeMode = (m: string): void => {
    const next = m as Mode;
    modeRef.current = next;
    setMode(next);
    setBest(readBest(next));
    fresh(next);
    setPhaseBoth('ready');
  };

  // the loop: the rules move on a clock, the picture moves every frame (so the worm glides instead of jumping)
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const loop = (now: number): void => {
      const dt = Math.min(100, now - last);
      last = now;
      if (phaseRef.current === 'playing') {
        acc.current += dt;
        let guard = 0;
        while (guard++ < 3 && acc.current >= speedMs(game.current.score)) {
          acc.current -= speedMs(game.current.score);
          const before = game.current;
          prev.current = before.snake;
          game.current = step(before);
          if (game.current.score !== before.score) setScore(game.current.score);
          if (!game.current.alive) {
            const final = game.current.score;
            const key = `solvex.snake.best.${modeRef.current}`;
            if (final > (Number(store.get(key)) || 0)) {
              store.set(key, String(final));
              setBest(final);
            }
            setWon(game.current.won);
            acc.current = 0;
            setPhaseBoth('over');
            break;
          }
        }
        alpha.current = phaseRef.current === 'playing' ? Math.min(1, acc.current / speedMs(game.current.score)) : 1;
      }
      const el = canvas.current;
      const ctx = el?.getContext('2d');
      if (el && ctx && size.current > 0) {
        const k = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--k'));
        draw(ctx, size.current, game.current, prev.current, alpha.current, now, k === 0, phaseRef.current === 'over');
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [setPhaseBoth]);

  // the canvas is drawn in CSS pixels and scaled for the screen's pixel density, so lines stay sharp on a Retina display
  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const fit = (): void => {
      // clientWidth is the layout size inside the border and is not changed by the tilt (getBoundingClientRect is)
      const css = el.clientWidth || 300;
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      el.width = Math.round(css * dpr);
      el.height = Math.round(css * dpr);
      el.getContext('2d')?.setTransform(dpr, 0, 0, dpr, 0, 0);
      size.current = css;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const d = KEYS[e.key];
      if (d) {
        e.preventDefault();
        steer(d);
      } else if (e.key === ' ' || e.key === 'p' || e.key === 'P') {
        e.preventDefault();
        if (phaseRef.current === 'playing') pause();
        else begin();
      }
    };
    const onHide = (): void => {
      if (document.hidden) pause();
    };
    addEventListener('keydown', onKey);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      removeEventListener('keydown', onKey);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, [steer, pause, begin]);

  // swipes: every SWIPE px of travel turn the worm once, so a long gesture can make several turns
  const onDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    e.currentTarget.setPointerCapture(e.pointerId);
    touch.current = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false };
  };
  const onMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const t = touch.current;
    if (!t) return;
    const dx = e.clientX - t.x;
    const dy = e.clientY - t.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE) return;
    t.moved = true;
    steer(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up');
    t.x = e.clientX;
    t.y = e.clientY;
  };
  const onUp = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const t = touch.current;
    touch.current = null;
    if (!t) return;
    // a tap (no swipe) starts, resumes or restarts the game
    if (!t.moved && Math.hypot(e.clientX - t.sx, e.clientY - t.sy) < 10) begin();
  };

  const togglePad = (v: boolean): void => {
    setPad(v);
    store.set('solvex.snake.pad', v ? '1' : '0');
  };

  const lead = phase === 'ready' ? 'Свайпни по полю, чтобы начать' : phase === 'paused' ? 'Пауза' : won ? 'Вся доска занята — победа!' : 'Игра окончена';

  return (
    <div className="snake">
      <div className="snake-hud">
        <div className="snake-stat"><b data-testid="snake-score">{score}</b><span>Счёт</span></div>
        <button type="button" className="snake-pause" aria-label={phase === 'playing' ? 'Пауза' : 'Играть'} onClick={() => (phase === 'playing' ? pause() : begin())}>
          <Icon name={phase === 'playing' ? 'pause' : 'play'} size={20} />
        </button>
        <div className="snake-stat end"><b data-testid="snake-best">{best}</b><span>Рекорд</span></div>
      </div>

      <div className="snake-stage" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { touch.current = null; }}>
        <div className="snake-board">
          <canvas ref={canvas} className="snake-canvas" role="img" aria-label={`Игровое поле змейки, счёт ${score}`} />
        </div>
        {phase !== 'playing' ? (
          <div className="snake-overlay" data-phase={phase}>
            <div className="snake-card">
              <strong>{lead}</strong>
              {phase === 'over' ? <span>Счёт {score}{score > 0 && score >= best ? ' — новый рекорд' : ''}</span> : <span>{phase === 'paused' ? 'Коснись поля, чтобы продолжить' : 'Стрелки или WASD на компьютере'}</span>}
              {phase === 'over' ? <Button size="sm" icon="rotate-cw" onClick={begin}>Ещё раз</Button> : null}
            </div>
          </div>
        ) : null}
      </div>

      {pad ? (
        <div className="snake-pad" role="group" aria-label="Кнопки управления">
          <button type="button" aria-label="Вверх" className="up" onClick={() => steer('up')}><Icon name="down" size={22} /></button>
          <button type="button" aria-label="Влево" className="left" onClick={() => steer('left')}><Icon name="down" size={22} /></button>
          <button type="button" aria-label="Вправо" className="right" onClick={() => steer('right')}><Icon name="down" size={22} /></button>
          <button type="button" aria-label="Вниз" className="down" onClick={() => steer('down')}><Icon name="down" size={22} /></button>
        </div>
      ) : null}

      <div className="snake-options">
        <Segmented label="Правила" value={mode} onChange={changeMode} options={[{ value: 'walls', label: 'Стены' }, { value: 'wrap', label: 'Сквозь стены' }]} />
        <label className="snake-switch"><span>Кнопки управления</span><Switch checked={pad} onChange={togglePad} label="Кнопки управления" /></label>
      </div>
      <p className="hint">Чем больше шариков съедено, тем быстрее червяк. Рекорд для каждого режима хранится в этом браузере.</p>
    </div>
  );
}
