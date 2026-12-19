/** The owner's session in the browser: only what the server says (is there an owner, is this browser signed in). The key itself is never kept. */
import { ApiFail, api, humanError } from '../lib/api.ts';
import { createStore } from '../lib/store.ts';

/** loading: not asked yet · off: this server has no owner · out: the key screen · in: the panel */
export type OwnerView = 'loading' | 'off' | 'out' | 'in';

export interface OwnerSession {
  view: OwnerView;
  /** when this sign-in ends (the server's absolute limit) */
  expiresAt: string | null;
  /** why the page could not ask (no connection...) */
  error: string | null;
}

export const owner = createStore<OwnerSession>({ view: 'loading', expiresAt: null, error: null });

export async function loadOwner(): Promise<void> {
  try {
    const s = await api.owner.state();
    owner.set({ view: !s.enabled ? 'off' : s.loggedIn ? 'in' : 'out', expiresAt: s.expiresAt, error: null });
  } catch (e) {
    owner.set((o) => ({ ...o, error: humanError(e) }));
  }
}

/** Throws with the server's words ("Неверный ключ владельца", "Слишком много неудачных попыток..."): the form shows them. */
export async function ownerSignIn(key: string): Promise<void> {
  const r = await api.owner.login(key);
  owner.set({ view: 'in', expiresAt: r.expiresAt, error: null });
}

export async function ownerSignOut(): Promise<void> {
  await api.owner.logout().catch(() => undefined);
  owner.set({ view: 'out', expiresAt: null, error: null });
}

/**
 * Every panel request that fails goes through here: when the server says the owner's session is over (it ended by time, or
 * the key was replaced somewhere else) the page goes back to the key screen. Returns the text to show for any other failure.
 */
export function ownerFailure(e: unknown): string {
  if (e instanceof ApiFail && e.code === 'owner_required') {
    owner.set({ view: 'out', expiresAt: null, error: null });
    return 'Сеанс владельца закончился. Введите ключ ещё раз.';
  }
  return humanError(e);
}
