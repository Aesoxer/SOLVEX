/**
 * "Liquid" tabs: press and hold a tab (or drag along the control) and the selection turns into a drop of glass that follows
 * the finger; let go over an item to choose it (it is clicked, as if tapped), or away from the control to change nothing.
 * A short tap stays an ordinary click, and nothing here is needed to use the control. The stylesheet draws the drop (styles/motion.css,
 * `[data-drop]`); this file only says where it is: `--dx --dy --dw --dh` (`--do` 0 hides it), how much it stretches `--sx --sy`,
 * `data-over` on the item that letting go would choose, and `data-under` on the item the drop lies on.
 */
import { useEffect } from 'react';
import type { RefObject } from 'react';
import { haptic } from './feedback.ts';

/** How long a finger rests before the drop appears. */
const HOLD_MS = 180;
/** A sideways move this long makes the drop appear at once. */
const DRAG_PX = 8;
/** This far off the control, letting go chooses nothing. */
const AWAY_PX = 56;

export function useLiquid(host: RefObject<HTMLElement>, items: string): void {
  useEffect(() => {
    const el = host.current;
    return el ? attachLiquid(el, items) : undefined;
  }, [host, items]);
}

interface Press {
  id: number;
  x: number;
  y: number;
  last: number;
  on: boolean;
  over: number;
  hold: ReturnType<typeof setTimeout>;
}

/**
 * The browser still sends its own click for a press that raised the drop (a short hold is a tap to it), and it must not choose
 * again, wherever the page has moved meanwhile. Clicks from scripts and keys (`detail` 0) pass; a new press ends the watch.
 */
function swallowClick(): void {
  const done = (): void => {
    clearTimeout(timer);
    removeEventListener('click', eat, true);
    removeEventListener('pointerdown', done, true);
  };
  const eat = (e: MouseEvent): void => {
    if (e.detail === 0) return;
    done();
    e.preventDefault();
    e.stopPropagation();
  };
  const timer = setTimeout(done, 350);
  addEventListener('click', eat, true);
  addEventListener('pointerdown', done, true);
}

export function attachLiquid(el: HTMLElement, items: string): () => void {
  let press: Press | null = null;
  let relax: ReturnType<typeof setTimeout> | undefined;

  const list = (): HTMLElement[] => Array.from(el.querySelectorAll<HTMLElement>(`:scope > ${items}`));
  /** the items are stacked (the bar at the side of a wide screen) instead of standing in a row */
  const stacked = (all: HTMLElement[]): boolean => all.length > 1 && all[1]!.offsetTop >= all[0]!.offsetTop + all[0]!.offsetHeight - 1;

  const move = (clientX: number, clientY: number): void => {
    const p = press;
    if (!p) return;
    const all = list();
    if (all.length === 0) return;
    const down = stacked(all);
    const box = el.getBoundingClientRect();
    const away = down ? Math.abs(clientX - (box.left + box.width / 2)) > box.width / 2 + AWAY_PX : Math.abs(clientY - (box.top + box.height / 2)) > box.height / 2 + AWAY_PX;
    const at = down ? clientY - box.top - el.clientTop : clientX - box.left - el.clientLeft + el.scrollLeft;
    const start = (i: HTMLElement): number => (down ? i.offsetTop : i.offsetLeft);
    const size = (i: HTMLElement): number => (down ? i.offsetHeight : i.offsetWidth);

    let over = -1;
    let gap = Infinity;
    if (!away) {
      all.forEach((item, i) => {
        if ((item as HTMLButtonElement).disabled) return;
        const g = Math.max(start(item) - at, at - start(item) - size(item), 0);
        if (g < gap) {
          gap = g;
          over = i;
        }
      });
    }
    if (over !== p.over) {
      if (over >= 0 && p.over >= 0) haptic(8);
      all.forEach((item, i) => item.toggleAttribute('data-over', i === over));
      p.over = over;
    }

    // the drop: the shape of the item it is over, but where the finger is; off the control it goes home to the chosen item
    const home = all.find((i) => i.matches('[aria-pressed="true"], [aria-current="page"]'));
    const under = all[over] ?? home;
    // off the control with nothing chosen yet there is nowhere to go home to: the drop fades until the finger returns
    el.style.setProperty('--do', under ? '1' : '0');
    all.forEach((item) => item.toggleAttribute('data-under', item === under));
    if (!under) return;
    const first = all[0]!;
    const last = all[all.length - 1]!;
    const free = Math.min(Math.max(at - size(under) / 2, start(first)), start(last) + size(last) - size(under));
    const along = away ? start(under) : free;
    el.style.setProperty('--dx', `${down ? under.offsetLeft : along}px`);
    el.style.setProperty('--dy', `${down ? along : under.offsetTop}px`);
    el.style.setProperty('--dw', `${under.offsetWidth}px`);
    el.style.setProperty('--dh', `${under.offsetHeight}px`);

    // it swells, stretches along the way it goes with the speed of the finger, and settles when the finger stops
    const pos = down ? clientY : clientX;
    const speed = Math.min(1, Math.abs(pos - p.last) / 24);
    p.last = pos;
    const swell = (lengthwise: number, crosswise: number): void => {
      el.style.setProperty('--sx', (down ? crosswise : lengthwise).toFixed(3));
      el.style.setProperty('--sy', (down ? lengthwise : crosswise).toFixed(3));
    };
    swell(1.12 + speed * 0.2, 1.24 - speed * 0.14);
    clearTimeout(relax);
    relax = setTimeout(() => swell(1.12, 1.24), 90);
  };

  const raise = (clientX: number, clientY: number): void => {
    const p = press;
    if (!p || p.on) return;
    p.on = true;
    p.last = stacked(list()) ? clientY : clientX;
    clearTimeout(p.hold);
    try {
      el.setPointerCapture(p.id);
    } catch {
      /* the pointer is already gone: the window listeners still follow it */
    }
    move(clientX, clientY);
    el.setAttribute('data-drop', '1');
    haptic(10);
  };

  const end = (): void => {
    if (!press) return;
    clearTimeout(press.hold);
    clearTimeout(relax);
    press = null;
    el.removeAttribute('data-drop');
    for (const v of ['--sx', '--sy', '--do']) el.style.removeProperty(v);
    for (const item of list()) {
      item.removeAttribute('data-over');
      item.removeAttribute('data-under');
    }
    removeEventListener('pointermove', onMove);
    removeEventListener('pointerup', onUp);
    removeEventListener('pointercancel', onCancel);
  };

  const onMove = (e: PointerEvent): void => {
    if (!press || e.pointerId !== press.id) return;
    if (press.on) return move(e.clientX, e.clientY);
    const dx = Math.abs(e.clientX - press.x);
    const dy = Math.abs(e.clientY - press.y);
    const down = stacked(list());
    const along = down ? dy : dx;
    const across = down ? dx : dy;
    if (across > DRAG_PX && across > along) end(); // the person is scrolling the page
    else if (along > DRAG_PX) raise(e.clientX, e.clientY);
  };

  const onUp = (e: PointerEvent): void => {
    if (!press || e.pointerId !== press.id) return;
    const { on } = press;
    if (on) move(e.clientX, e.clientY);
    const chosen = press.over >= 0 ? list()[press.over] : undefined;
    end();
    if (!on) return; // a plain tap: the browser's own click does it
    swallowClick();
    chosen?.click();
  };

  const onCancel = (e: PointerEvent): void => {
    if (press && e.pointerId === press.id) end();
  };

  const onDown = (e: PointerEvent): void => {
    if (e.button !== 0 || !e.isPrimary || press) return;
    // a control whose options do not fit scrolls sideways, and the gesture is the scroll's (measured on the items: transforms do not move them)
    const all = list();
    const tail = all[all.length - 1];
    if (tail && !stacked(all) && tail.offsetLeft + tail.offsetWidth > el.clientWidth + 1) return;
    const item = all.find((i) => i.contains(e.target as Node));
    if (!item || (item as HTMLButtonElement).disabled) return;
    const { clientX, clientY } = e;
    press = { id: e.pointerId, x: clientX, y: clientY, last: clientX, on: false, over: -1, hold: setTimeout(() => raise(clientX, clientY), HOLD_MS) };
    addEventListener('pointermove', onMove);
    addEventListener('pointerup', onUp);
    addEventListener('pointercancel', onCancel);
  };

  // a long press on a link would open the browser's menu, and a dragged link would be carried off
  const quiet = (e: Event): void => {
    if (press) e.preventDefault();
  };

  el.addEventListener('pointerdown', onDown);
  el.addEventListener('contextmenu', quiet);
  el.addEventListener('dragstart', quiet);
  return () => {
    end();
    el.removeEventListener('pointerdown', onDown);
    el.removeEventListener('contextmenu', quiet);
    el.removeEventListener('dragstart', quiet);
  };
}
