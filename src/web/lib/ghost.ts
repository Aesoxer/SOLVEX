import type { Dir } from './router.tsx';
import { motionK } from './motion.ts';

/**
 * The screen that is leaving. React has already taken it out of the page, but its elements are still whole. It is put back
 * as a frozen picture on top of the new screen and fades away (or slides off, depending on the direction), so screens cross over
 * instead of cutting to black for a moment. It cannot be touched, is hidden from screen readers, and removes itself.
 */
export function leaveGhost(old: HTMLElement, dir: Dir, scrollY: number): void {
  if (motionK() <= 0 || dir === 'none' || document.documentElement.dataset.trans !== '1') return;
  try {
    const all = document.querySelectorAll('body > .ghost');
    if (all.length > 2) all[0]?.remove(); // quick taps: never a pile of pictures
    const wrap = document.createElement('div');
    wrap.className = 'ghost';
    wrap.dataset.dir = dir;
    wrap.setAttribute('aria-hidden', 'true');
    wrap.setAttribute('inert', '');
    wrap.append(old);
    document.body.append(wrap);
    wrap.scrollTop = scrollY; // the picture shows the place where the screen was left (and its pinned header stays pinned)
    const done = (): void => wrap.remove();
    wrap.addEventListener('animationend', (e) => {
      if (e.target === wrap) done();
    });
    setTimeout(done, 700 * motionK() + 120);
  } catch {
    // the picture is only a nicety: the new screen is already in place
  }
}
