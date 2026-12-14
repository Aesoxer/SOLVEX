/** Service worker registration, update detection, the running build id. */
import { createStore } from './store.ts';

export const pwa = createStore<{ supported: boolean; controlled: boolean; updateReady: boolean; build: string | null; version: string | null }>({
  supported: 'serviceWorker' in navigator,
  controlled: false,
  updateReady: false,
  build: null,
  version: null,
});

let reg: ServiceWorkerRegistration | null = null;

async function readVersion(): Promise<{ build: string; version: string } | null> {
  try {
    const r = await fetch('/version.json', { cache: 'no-store' });
    if (!r.ok) return null;
    const v = (await r.json()) as { build?: string; version?: string };
    return typeof v.build === 'string' ? { build: v.build, version: String(v.version ?? '') } : null;
  } catch {
    return null;
  }
}

export async function registerSW(): Promise<void> {
  void readVersion().then((v) => v && pwa.set((s) => ({ ...s, build: v.build, version: v.version })));
  if (!('serviceWorker' in navigator)) return;
  try {
    const hadController = !!navigator.serviceWorker.controller;
    reg = await navigator.serviceWorker.register('/sw.js');
    pwa.set((s) => ({ ...s, controlled: hadController }));
    // the worker activates itself; when it takes over a page that was already running, the page is out of date
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController) pwa.set((s) => ({ ...s, updateReady: true, controlled: true }));
      else pwa.set((s) => ({ ...s, controlled: true }));
    });
  } catch {
    /* no service worker (private mode, http): the app works online as a normal site */
  }
}

export type UpdateCheck = 'current' | 'ready' | 'offline' | 'unknown';
export async function checkForUpdate(): Promise<UpdateCheck> {
  if (!navigator.onLine) return 'offline';
  const latest = await readVersion();
  if (!latest) return 'unknown';
  await reg?.update().catch(() => undefined);
  const mine = pwa.get().build;
  if (mine && latest.build !== mine) {
    pwa.set((s) => ({ ...s, updateReady: true }));
    return 'ready';
  }
  return pwa.get().updateReady ? 'ready' : 'current';
}

export const applyUpdate = (): void => location.reload();

export async function clearAppCaches(): Promise<number> {
  let n = 0;
  if ('caches' in window) for (const k of await caches.keys()) if (await caches.delete(k)) n++;
  return n;
}
