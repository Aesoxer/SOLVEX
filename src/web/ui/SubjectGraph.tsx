import { useEffect, useRef } from 'react';
import { asleep, buildSim, grab, moveHeld, release, resize, settle, step } from '../lib/graphSim.ts';
import type { Sim } from '../lib/graphSim.ts';
import { Link } from '../lib/router.tsx';
import { markGraphHintSeen } from '../store/local.ts';
import { isMotionOff, settings, useSetting } from '../store/settings.ts';
import { cx } from './kit.tsx';

export interface GraphItem {
  id: string;
  /** short name inside the ball */
  label: string;
  /** small line under the name ("6 уч."), may be empty */
  sub: string;
  aria: string;
  /** 0..1: how big the ball is */
  weight: number;
  /** a subject that does not exist in the chosen grade */
  dim: boolean;
  to: string;
}

/** Subjects that are close to each other get a faint thread of their own. */
const KIN: ReadonlyArray<readonly [string, string]> = [
  ['math', 'algebra'], ['math', 'geometry'], ['algebra', 'geometry'], ['russian', 'literature'],
  ['history', 'social'], ['geography', 'biology'], ['biology', 'chemistry'], ['chemistry', 'physics'],
];

/** One picture per launch of the app: different every time, but the same while the app is open. */
const SEED = (Math.random() * 4294967296) >>> 0;
/** The bloom from the hub is played once per launch; later visits show the settled picture. */
let introPlayed = false;

const SVG_NS = 'http://www.w3.org/2000/svg';
const STAGGER = 36;
const POP = 460;

const clamp = (x: number, a: number, b: number): number => Math.min(b, Math.max(a, x));
const easeOutBack = (t: number): number => 1 + 2.4 * Math.pow(t - 1, 3) + 1.4 * Math.pow(t - 1, 2);

/** Font size (px) that lets a label fit into a ball of diameter d. */
function fit(label: string, d: number, max: number): number {
  return clamp((d * 0.84) / (Math.max(label.length, 3) * 0.58), 9.5, max);
}

/**
 * The home screen graph (like the one in Obsidian): "Textbooks" in the middle, a ball for every subject on a thread
 * to it. Balls can be dragged; the threads pull them back. Positions are computed by `graphSim` and written straight
 * to the elements every frame, React is not involved while it moves.
 */
export function SubjectGraph({ items, total, ready }: { items: GraphItem[]; total: number | null; ready: boolean }) {
  const mode = useSetting<string>('home.graph');
  const kinOn = useSetting<boolean>('home.graphLinks');
  const rootRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const key = items.map((i) => `${i.id}:${Math.round(i.weight * 20)}`).join('|');

  useEffect(() => {
    const root = rootRef.current;
    const svg = svgRef.current;
    if (!root || !svg || !ready) return;
    const els = Array.from(root.querySelectorAll<HTMLElement>('.g-node'));
    const list = itemsRef.current;
    if (els.length !== list.length + 1) return;

    let sim: Sim | null = null;
    let raf = 0;
    let running = false;
    let visible = true;
    let last = 0;
    let born = 0;
    let maxDelay = 0;
    let gone = false;
    let active = -1;
    let motionOff = isMotionOff();
    const calm = motionOff || mode === 'still';
    const lines: Array<{ el: SVGLineElement; a: number; b: number }> = [];
    const speed = (): number => {
      const k = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--k'));
      return Number.isFinite(k) ? k : 1;
    };

    const sizes = (): void => {
      if (!sim) return;
      sim.nodes.forEach((n, i) => {
        const el = els[i] as HTMLElement;
        el.style.width = `${n.r * 2}px`;
        el.style.height = `${n.r * 2}px`;
        const label = i === 0 ? 'Учебники' : (list[i - 1] as GraphItem).label;
        el.style.setProperty('--fit', `${fit(label, n.r * 2, i === 0 ? 15 : 13).toFixed(1)}px`);
      });
    };

    const appear = (i: number, now: number): number => {
      const k = speed();
      if (k <= 0) return 1;
      return clamp((now - born - i * STAGGER * k) / (POP * k), 0, 1);
    };

    const render = (now: number): void => {
      if (!sim) return;
      for (let i = 0; i < sim.nodes.length; i++) {
        const n = sim.nodes[i]!;
        const el = els[i] as HTMLElement;
        const p = appear(i, now);
        const s = (0.3 + 0.7 * easeOutBack(p)) * (n.held ? 1.07 : 1);
        el.style.transform = `translate3d(${(n.x - n.r).toFixed(2)}px,${(n.y - n.r).toFixed(2)}px,0) scale(${s.toFixed(3)})`;
        el.style.opacity = p >= 1 ? '1' : String(Math.min(1, p * 2.4).toFixed(3));
      }
      for (const l of lines) {
        const A = sim.nodes[l.a]!;
        const B = sim.nodes[l.b]!;
        const dx = B.x - A.x;
        const dy = B.y - A.y;
        const d = Math.hypot(dx, dy) || 1;
        const ux = dx / d;
        const uy = dy / d;
        const hide = d <= A.r + B.r + 1;
        l.el.setAttribute('x1', (A.x + ux * A.r).toFixed(2));
        l.el.setAttribute('y1', (A.y + uy * A.r).toFixed(2));
        l.el.setAttribute('x2', (hide ? A.x + ux * A.r : B.x - ux * B.r).toFixed(2));
        l.el.setAttribute('y2', (hide ? A.y + uy * A.r : B.y - uy * B.r).toFixed(2));
        const o = Math.min(appear(l.a, now), appear(l.b, now));
        l.el.style.opacity = o >= 1 ? '' : o.toFixed(3);
      }
    };

    const frame = (now: number): void => {
      raf = 0;
      running = false;
      if (!sim || gone) return;
      let s = clamp((now - last) / (1000 / 60), 0, 3);
      last = now;
      while (s > 0) {
        const k = Math.min(s, 1.5);
        step(sim, k);
        s -= k;
      }
      render(now);
      const introducing = now < born + maxDelay + POP * Math.max(speed(), 0.01) + 50;
      if ((!asleep(sim) || introducing) && visible && !document.hidden) wake();
    };
    const wake = (): void => {
      if (running || !sim || gone || !visible || document.hidden) return;
      running = true;
      if (!last) last = performance.now();
      raf = requestAnimationFrame(frame);
    };
    const wakeFresh = (): void => {
      last = performance.now();
      wake();
    };

    const setActive = (i: number): void => {
      if (active === i) return;
      active = i;
      root.classList.toggle('act', i >= 0);
      els.forEach((el, k) => el.classList.toggle('on', k === i));
      for (const l of lines) l.el.classList.toggle('on', i >= 0 && (l.a === i || l.b === i));
    };

    // ── building ──────────────────────────────────────────────────────────────
    const build = (w: number, h: number): void => {
      const sc = clamp(Math.min(w / 440, h / 580), 0.7, 1.15);
      const sim0 = buildSim({
        w,
        h,
        hubId: 'hub',
        hubR: Math.round(46 * sc),
        items: list.map((it) => ({ id: it.id, r: Math.round((27 + 11 * it.weight) * sc) })),
        kin: kinOn ? KIN : [],
        seed: SEED,
        drift: !calm,
      });
      sim = sim0;
      svg.replaceChildren();
      lines.length = 0;
      sim0.links.forEach((l) => {
        const el = document.createElementNS(SVG_NS, 'line');
        el.setAttribute('class', l.kin ? 'g-line kin' : 'g-line');
        svg.appendChild(el);
        lines.push({ el, a: l.a, b: l.b });
      });
      sizes();
      const burst = !calm && !introPlayed;
      if (!burst) settle(sim0, 900);
      introPlayed = true;
      born = performance.now();
      maxDelay = (sim0.nodes.length - 1) * STAGGER * speed();
      last = 0;
      root.classList.add('go');
      render(born);
      wakeFresh();
    };

    // ── dragging ──────────────────────────────────────────────────────────────
    interface Drag { id: number; i: number; x0: number; y0: number; ox: number; oy: number; moved: boolean; el: HTMLElement; t: number; left: number; top: number }
    let drag: Drag | null = null;
    let suppress = false;
    let suppressTimer = 0;

    const onDown = (e: PointerEvent): void => {
      if (!sim || drag || (e.pointerType === 'mouse' && e.button !== 0)) return;
      const el = (e.target as Element | null)?.closest<HTMLElement>('.g-node');
      if (!el) return;
      const i = els.indexOf(el);
      if (i < 0) return;
      const rect = root.getBoundingClientRect();
      const n = sim.nodes[i]!;
      suppress = false;
      drag = { id: e.pointerId, i, x0: e.clientX, y0: e.clientY, ox: e.clientX - rect.left - n.x, oy: e.clientY - rect.top - n.y, moved: false, el, t: performance.now(), left: rect.left, top: rect.top };
      setActive(i);
    };
    const onMove = (e: PointerEvent): void => {
      if (!sim) return;
      if (!drag) {
        if (e.pointerType === 'mouse') {
          const el = (e.target as Element | null)?.closest<HTMLElement>('.g-node');
          setActive(el ? els.indexOf(el) : -1);
        }
        return;
      }
      if (e.pointerId !== drag.id) return;
      if (!drag.moved) {
        if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < (e.pointerType === 'mouse' ? 4 : 8)) return;
        drag.moved = true;
        try {
          drag.el.setPointerCapture(e.pointerId);
        } catch {
          /* the pointer is gone: the next event ends the drag */
        }
        const n = sim.nodes[drag.i]!;
        grab(sim, drag.i, n.x, n.y);
        drag.el.classList.add('held');
        markGraphHintSeen();
      }
      const now = performance.now();
      moveHeld(sim, drag.i, e.clientX - drag.left - drag.ox, e.clientY - drag.top - drag.oy, clamp((now - drag.t) / (1000 / 60), 0.25, 4));
      drag.t = now;
      if (motionOff) render(now);
      else wakeFresh();
      e.preventDefault();
    };
    const onUp = (e: PointerEvent): void => {
      if (!drag || e.pointerId !== drag.id || !sim) return;
      const d = drag;
      drag = null;
      d.el.classList.remove('held');
      try {
        d.el.releasePointerCapture(e.pointerId);
      } catch {
        /* already released */
      }
      if (d.moved) {
        release(sim, d.i);
        // the click that follows a drag must not open the subject
        suppress = true;
        window.clearTimeout(suppressTimer);
        suppressTimer = window.setTimeout(() => (suppress = false), 400);
        if (motionOff) {
          settle(sim, 900);
          render(performance.now());
        } else wakeFresh();
      }
      setActive(nodeAt(e));
    };
    /** index of the ball under a mouse pointer (touch has no hover: -1) */
    const nodeAt = (e: PointerEvent): number => {
      if (e.pointerType !== 'mouse') return -1;
      const el = (document.elementFromPoint(e.clientX, e.clientY) as Element | null)?.closest<HTMLElement>('.g-node');
      return el ? els.indexOf(el) : -1;
    };
    const onClickCapture = (e: MouseEvent): void => {
      if (!suppress) return;
      suppress = false;
      e.preventDefault();
      e.stopPropagation();
    };
    const onFocusIn = (e: FocusEvent): void => {
      const el = (e.target as Element | null)?.closest<HTMLElement>('.g-node');
      if (el && el.matches(':focus-visible')) setActive(els.indexOf(el));
    };
    const onFocusOut = (): void => {
      if (!drag) setActive(-1);
    };
    const onLeave = (e: PointerEvent): void => {
      if (e.pointerType === 'mouse' && !drag) setActive(-1);
    };

    root.addEventListener('pointerdown', onDown);
    root.addEventListener('pointermove', onMove);
    root.addEventListener('pointerup', onUp);
    root.addEventListener('pointercancel', onUp);
    root.addEventListener('pointerleave', onLeave);
    root.addEventListener('click', onClickCapture, true);
    root.addEventListener('focusin', onFocusIn);
    root.addEventListener('focusout', onFocusOut);

    // ── keeping up with the screen ────────────────────────────────────────────
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (!r || r.width < 80 || r.height < 120) return;
      if (!sim) build(r.width, r.height);
      else if (Math.abs(r.width - sim.w) > 0.5 || Math.abs(r.height - sim.h) > 0.5) {
        resize(sim, r.width, r.height);
        sizes();
        if (calm) {
          settle(sim, 900);
          render(performance.now());
        } else wakeFresh();
      }
    });
    ro.observe(root);
    const io = new IntersectionObserver((entries) => {
      visible = entries.some((x) => x.isIntersecting);
      if (visible) wakeFresh();
    });
    io.observe(root);
    const onVis = (): void => {
      if (!document.hidden) wakeFresh();
    };
    document.addEventListener('visibilitychange', onVis);
    const mq = matchMedia('(prefers-reduced-motion: reduce)');
    const onMotion = (): void => {
      motionOff = isMotionOff();
    };
    mq.addEventListener('change', onMotion);
    const unsub = settings.subscribe(onMotion);

    return () => {
      gone = true;
      cancelAnimationFrame(raf);
      window.clearTimeout(suppressTimer);
      ro.disconnect();
      io.disconnect();
      document.removeEventListener('visibilitychange', onVis);
      mq.removeEventListener('change', onMotion);
      unsub();
      root.removeEventListener('pointerdown', onDown);
      root.removeEventListener('pointermove', onMove);
      root.removeEventListener('pointerup', onUp);
      root.removeEventListener('pointercancel', onUp);
      root.removeEventListener('pointerleave', onLeave);
      root.removeEventListener('click', onClickCapture, true);
      root.removeEventListener('focusin', onFocusIn);
      root.removeEventListener('focusout', onFocusOut);
      root.classList.remove('go', 'act');
      svg.replaceChildren();
    };
    // the picture is rebuilt when the set of balls or their sizes change, or the mode does
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ready, mode, kinOn]);

  return (
    <div ref={rootRef} className="graph" role="group" aria-label="Граф предметов: в центре «Учебники», вокруг предметы">
      <svg ref={svgRef} className="g-lines" aria-hidden="true" focusable="false" />
      <Link to="/catalog" className="g-node g-hub" draggable={false} aria-label={`Все учебники${total !== null ? `: ${total}` : ''}`}>
        <span className="g-name">Учебники</span>
        <span className="g-n">{total !== null ? total : ' '}</span>
      </Link>
      {items.map((it) => (
        <Link key={it.id} to={it.to} className={cx('g-node', it.dim && 'dim')} draggable={false} aria-label={it.aria}>
          <span className="g-name">{it.label}</span>
          <span className="g-n">{it.sub || ' '}</span>
        </Link>
      ))}
    </div>
  );
}
