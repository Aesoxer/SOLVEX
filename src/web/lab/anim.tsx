import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { easing, motionK } from '../lib/motion.ts';
import { cx } from '../ui/kit.tsx';

/**
 * How the «Интерактив» tools move from one state to another (the CSS half is in styles/motion.css). Every duration is
 * multiplied by the «--k» of the settings, so with motion off (or the phone asking for less) things simply appear.
 */

/**
 * Which way a choice last moved: 1 towards the end of its list, -1 towards the start, and 0 until it first moves
 * (a freshly opened screen has its own entrance already).
 */
export function useStep(at: number): number {
  const [seen, setSeen] = useState({ at, step: 0 });
  if (seen.at === at) return seen.step;
  const step = at > seen.at ? 1 : -1;
  setSeen({ at, step });
  return step;
}

/** A part of a screen that a tab or a chip replaces: the new one glides in from the side it lies on. */
export function Swap({ id, step, className = 'stack', children }: { id: string; step: number; className?: string; children: ReactNode }) {
  return (
    <div key={id} className={cx(className, 'lab-swap')} data-step={step || undefined}>
      {children}
    </div>
  );
}

/** Content that unfolds under the row that opened it, and folds back when it is closed. */
export function Fold({ open, children }: { open: boolean; children: ReactNode }) {
  const [present, setPresent] = useState(open);
  const [shown, setShown] = useState(open);
  useEffect(() => {
    if (open) {
      setPresent(true);
      // one frame closed, so that there is something to unfold from
      let frame = requestAnimationFrame(() => (frame = requestAnimationFrame(() => setShown(true))));
      return () => cancelAnimationFrame(frame);
    }
    setShown(false);
    const timer = setTimeout(() => setPresent(false), 340 * motionK());
    return () => clearTimeout(timer);
  }, [open]);
  if (!present) return null;
  return (
    <div className="lab-fold" data-open={shown ? '1' : '0'}>
      <div>{children}</div>
    </div>
  );
}

/** Moves numbers from where they are to new values over time (corners to a preset, gravity, an angle). Returns a cancel. */
export function glide(from: readonly number[], to: readonly number[], ms: number, frame: (now: number[], done: boolean) => void): () => void {
  const span = ms * motionK();
  if (span <= 0) {
    frame([...to], true);
    return () => undefined;
  }
  let raf = 0;
  let start = 0;
  const tick = (at: number): void => {
    start ||= at;
    const part = Math.min(1, (at - start) / span);
    const e = 1 - (1 - part) ** 3;
    frame(part >= 1 ? [...to] : from.map((v, i) => v + (to[i]! - v) * e), part >= 1);
    if (part < 1) raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(raf);
}

/** A value that moves to each new target instead of jumping; the first one is shown at once. */
export function useGlide(target: number, ms = 600): number {
  const [now, setNow] = useState(target);
  const last = useRef(target);
  useEffect(
    () =>
      glide([last.current], [target], ms, ([v]) => {
        last.current = v!;
        setNow(v!);
      }),
    [target, ms],
  );
  return now;
}

/** A one-off movement of an element (a wave, a shake, a bounce), left out when motion is off. */
export function play(el: Element | null | undefined, frames: Keyframe[], ms: number, how: { delay?: number; ease?: 'spring' | 'spring-soft' | 'spring-gentle' | 'ease' } = {}): void {
  const k = motionK();
  if (!el || k <= 0 || typeof el.animate !== 'function') return;
  el.animate(frames, { duration: ms * k, delay: (how.delay ?? 0) * k, easing: easing(how.ease ?? 'spring-gentle'), fill: 'backwards' });
}

/** «No, that is wrong»: a quick shake from side to side. */
export const shake = (el: Element | null | undefined): void => play(el, [0, -9, 8, -6, 4, -2, 0].map((x) => ({ transform: `translateX(${x}px)` })), 460, { ease: 'ease' });
