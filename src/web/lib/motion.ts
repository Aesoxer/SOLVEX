/**
 * Motion helpers. The stylesheet (styles/motion.css) does most of the work; what CSS cannot do lives here:
 * a sliding thumb that follows the selected item, numbers that count up, lists that re-order smoothly.
 * Everything asks the same question as the CSS does: how fast is motion (`--k`, 0 = off).
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';

/** The duration multiplier from the settings (animation style × speed). 0 means "no motion". */
export function motionK(): number {
  const v = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--k'));
  return Number.isFinite(v) ? v : 1;
}
export const motionOn = (): boolean => motionK() > 0;

/** A named easing from the stylesheet (`--spring`, `--spring-soft`...) as a string the Web Animations API understands. */
export function easing(name: 'spring' | 'spring-soft' | 'spring-gentle' | 'ease' = 'spring-soft'): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();
  return v || 'cubic-bezier(0.22, 0.8, 0.2, 1)';
}

// ── the sliding thumb ──────────────────────────────────────────────────────────────

/**
 * A "thumb" that slides under the selected item of a segmented control or the tab bar.
 *
 * The host element contains a `<span class="thumb"><i/></span>` and the items. This hook measures the selected item
 * (`selector`) and writes its place into CSS variables on the host (`--tx --ty --tw --th`); the stylesheet moves the thumb there with a spring.
 *  - `data-thumb="1"`: the thumb works (without it the selected item simply has its own background: nothing breaks if this never runs);
 *  - `data-thumb="none"`: nothing is selected (the tab bar while a screen outside the bar is open): the thumb fades out;
 *  - `data-ready="1"`: transitions are on. They are off for the first placement and for resizes, so nothing flies in on load.
 * `key` must change whenever the selection (or the set of items) changes.
 */
export function useThumb(host: RefObject<HTMLElement>, selector: string, key: string, scroll = false): void {
  const measure = useRef<(snap: boolean) => void>(() => undefined);

  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    let width = -1;
    let height = -1;
    measure.current = (snap: boolean): void => {
      const on = el.querySelector<HTMLElement>(selector);
      if (!on) {
        el.dataset.thumb = 'none';
        return;
      }
      if (on.offsetWidth === 0 || on.offsetHeight === 0) {
        el.dataset.thumb = '0'; // hidden for now: the selected item keeps its own background
        return;
      }
      const quiet = snap || el.dataset.thumb !== '1' || el.dataset.ready !== '1';
      const fromX = Number.parseFloat(el.style.getPropertyValue('--tx')) || 0;
      if (quiet) el.dataset.ready = '0';
      el.style.setProperty('--tx', `${on.offsetLeft}px`);
      el.style.setProperty('--ty', `${on.offsetTop}px`);
      el.style.setProperty('--tw', `${on.offsetWidth}px`);
      el.style.setProperty('--th', `${on.offsetHeight}px`);
      el.dataset.thumb = '1';
      if (quiet) {
        void el.offsetWidth; // flush the style: the new place is taken without a transition
        el.dataset.ready = '1';
      } else {
        stretch(el, Math.abs(on.offsetLeft - fromX) / Math.max(1, el.clientWidth));
      }
      if (scroll && el.scrollWidth > el.clientWidth + 1) {
        const left = on.offsetLeft;
        const right = left + on.offsetWidth;
        if (left < el.scrollLeft + 6 || right > el.scrollLeft + el.clientWidth - 6) {
          el.scrollTo({ left: Math.max(0, left - (el.clientWidth - on.offsetWidth) / 2), behavior: quiet || !motionOn() ? 'auto' : 'smooth' });
        }
      }
    };
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === width && el.clientHeight === height) return;
      width = el.clientWidth;
      height = el.clientHeight;
      measure.current(true);
    });
    ro.observe(el);
    void document.fonts?.ready.then(() => measure.current(true));
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selector, scroll]);

  useLayoutEffect(() => measure.current(false), [key]);
}

/** The thumb stretches a little while it travels, like a drop of liquid. */
function stretch(host: HTMLElement, travel: number): void {
  const k = motionK();
  const blob = host.querySelector<HTMLElement>(':scope > .thumb > i');
  if (!blob || k <= 0 || travel <= 0 || typeof blob.animate !== 'function') return;
  const sx = 1 + Math.min(0.16, travel * 0.5);
  blob.animate(
    [{ transform: 'scale(1, 1)' }, { transform: `scale(${sx.toFixed(3)}, 0.9)`, offset: 0.4 }, { transform: 'scale(1, 1)' }],
    { duration: 460 * k, easing: 'ease-out' },
  );
}

// ── numbers ────────────────────────────────────────────────────────────────────────

const counted = new Set<string>();

/**
 * A number that counts up to its value. The first time it appears in a session it runs from 0, later changes run from the old value.
 * With motion off the value is shown at once. `id` says which number this is (so "already shown" is remembered per number).
 */
export function useCountUp(value: number, id: string, ms = 700): number {
  const [shown, setShown] = useState(() => (motionOn() && !counted.has(id) && value > 0 ? 0 : value));
  const from = useRef(shown);
  useEffect(() => {
    counted.add(id);
    const k = motionK();
    const a = from.current;
    if (k <= 0 || a === value || Math.abs(value - a) < 1) {
      from.current = value;
      setShown(value);
      return;
    }
    const t0 = performance.now();
    const span = ms * k;
    let raf = 0;
    const tick = (t: number): void => {
      const p = Math.min(1, (t - t0) / span);
      const e = 1 - (1 - p) ** 3;
      from.current = a + (value - a) * e;
      setShown(Math.round(from.current));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return shown;
}

// ── re-ordering ────────────────────────────────────────────────────────────────────

/**
 * Smooth re-ordering ("FLIP"): direct children marked `data-flip="<id>"` glide from their old place to the new one when `order` changes
 * (items moved up or down, a row deleted and the rest closing the gap). The host must be positioned (`position: relative`).
 */
export function useFlip(host: RefObject<HTMLElement>, order: string): void {
  const last = useRef(new Map<string, { x: number; y: number }>());
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const k = motionK();
    const next = new Map<string, { x: number; y: number }>();
    for (const c of Array.from(el.children) as HTMLElement[]) {
      const id = c.dataset.flip;
      if (!id) continue;
      const pos = { x: c.offsetLeft, y: c.offsetTop };
      next.set(id, pos);
      const prev = last.current.get(id);
      if (prev && k > 0 && (prev.x !== pos.x || prev.y !== pos.y) && typeof c.animate === 'function') {
        c.animate([{ transform: `translate(${prev.x - pos.x}px, ${prev.y - pos.y}px)` }, { transform: 'translate(0, 0)' }], { duration: 420 * k, easing: easing('spring-soft') });
      }
    }
    last.current = next;
  }, [order]); // eslint-disable-line react-hooks/exhaustive-deps
}
