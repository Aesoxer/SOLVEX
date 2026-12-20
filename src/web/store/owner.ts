/** The owner's session in the browser: only what the server says (is there an owner, is this browser signed in). The key itself is never kept. */
import type { OwnerAccountState } from '../../shared/owner.ts';
import { ApiFail, api, humanError } from '../lib/api.ts';
import { createStore } from '../lib/store.ts';

/** loading: not asked yet · off: this server has no owner · account: the panel opens only from the owner's account, and it is not the one signed in · out: the key screen · in: the panel */
export type OwnerView = 'loading' | 'off' | 'account' | 'out' | 'in';

export interface OwnerSession {
  view: OwnerView;
  /** when this sign-in ends (the server's absolute limit) */
  expiresAt: string | null;
  /** why the page could not ask (no connection...) */
  error: string | null;
  /** with view = 'account': nobody is signed in ('none') or somebody else is ('wrong') */
  account: OwnerAccountState;
}

export const owner = createStore<OwnerSession>({ view: 'loading', expiresAt: null, error: null, account: 'ok' });

export async function loadOwner(): Promise<void> {
  try {
    const s = await api.owner.state();
    owner.set({ view: !s.enabled ? 'off' : s.account !== 'ok' ? 'account' : s.loggedIn ? 'in' : 'out', expiresAt: s.expiresAt, error: null, account: s.account });
  } catch (e) {
    owner.set((o) => ({ ...o, error: humanError(e) }));
  }
}

/** Throws with the server's words ("Неверный ключ владельца", "Слишком много неудачных попыток..."): the form shows them. */
export async function ownerSignIn(key: string): Promise<void> {
  const r = await api.owner.login(key);
  owner.set({ view: 'in', expiresAt: r.expiresAt, error: null, account: 'ok' });
}

export async function ownerSignOut(): Promise<void> {
  await api.owner.logout().catch(() => undefined);
  owner.set({ view: 'out', expiresAt: null, error: null, account: 'ok' });
}

/**
 * Every panel request that fails goes through here: when the server says the owner's session is over (it ended by time, or
 * the key was replaced somewhere else) the page goes back to the key screen. Returns the text to show for any other failure.
 */
export function ownerFailure(e: unknown): string {
  if (e instanceof ApiFail && e.code === 'owner_required') {
    owner.set({ view: 'out', expiresAt: null, error: null, account: 'ok' });
    // the session may have ended because another account is open now: ask again, the page then shows the right screen
    void loadOwner();
    return 'Сеанс владельца закончился. Введите ключ ещё раз.';
  }
  return humanError(e);
}
