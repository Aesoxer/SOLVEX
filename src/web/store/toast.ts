import { createStore } from '../lib/store.ts';
import { motionK } from '../lib/motion.ts';
import { getSetting } from './settings.ts';

export interface ToastItem {
  id: number;
  text: string;
  kind: 'ok' | 'error' | 'info';
  /** on its way out: the animation plays, then the toast is removed */
  leaving?: boolean;
}

export const toasts = createStore<ToastItem[]>([]);
let seq = 0;

/** Confirmations obey the "Всплывающие сообщения" setting; errors are always shown. */
export function toast(text: string, kind: ToastItem['kind'] = 'ok', force = false): void {
  if (!force && kind !== 'error' && getSetting('notify.toasts') === false) return;
  const id = ++seq;
  toasts.set((l) => [...l.slice(-2), { id, text, kind }]);
  setTimeout(() => {
    toasts.set((l) => l.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
    setTimeout(() => toasts.set((l) => l.filter((t) => t.id !== id)), 260 * motionK());
  }, kind === 'error' ? 4600 : 2400);
}
