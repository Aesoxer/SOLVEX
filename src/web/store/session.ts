/** Server configuration, the signed-in user, today's quota and the network state. */
import type { AccessInfo, OwnerPanelHint } from '../../shared/owner.ts';
import type { AppConfig, UsageInfo, UserPublic } from '../../shared/types.ts';
import { api, humanError } from '../lib/api.ts';
import { createStore } from '../lib/store.ts';
import { syncFavorites } from './local.ts';
import { env, pullSettings } from './settings.ts';

export interface SessionState {
  config: AppConfig | null;
  configError: string | null;
  user: UserPublic | null;
  /** what the account has through access keys (null: signed out, or the server has no such thing) */
  access: AccessInfo | null;
  /** what this account may see of the owner's panel: only the owner's own account is told anything (null for everybody else) */
  ownerPanel: OwnerPanelHint | null;
  /** false until the first /api/me answer (or failure) */
  userLoaded: boolean;
  usage: UsageInfo | null;
  online: boolean;
}

export const session = createStore<SessionState>({ config: null, configError: null, user: null, access: null, ownerPanel: null, userLoaded: false, usage: null, online: navigator.onLine });

addEventListener('online', () => session.set((s) => ({ ...s, online: true })));
addEventListener('offline', () => session.set((s) => ({ ...s, online: false })));

export async function loadConfig(): Promise<void> {
  try {
    const config = await api.config();
    session.set((s) => ({ ...s, config, configError: null }));
    env.set((e) => ({ ...e, config }));
  } catch (e) {
    session.set((s) => ({ ...s, configError: humanError(e) }));
  }
}

export async function refreshUsage(): Promise<void> {
  try {
    const usage = await api.usage();
    session.set((s) => ({ ...s, usage }));
  } catch {
    /* not critical */
  }
}

async function onSignedIn(user: UserPublic, access?: AccessInfo, ownerPanel?: OwnerPanelHint | null): Promise<void> {
  session.set((s) => ({ ...s, user, access: access ?? null, ownerPanel: ownerPanel ?? null, userLoaded: true }));
  env.set((e) => ({ ...e, loggedIn: true }));
  await Promise.all([pullSettings(), syncFavorites(), refreshUsage()]);
}

export async function bootSession(): Promise<void> {
  const [, me] = await Promise.allSettled([loadConfig(), api.me()]);
  if (me.status === 'fulfilled' && me.value.user) await onSignedIn(me.value.user, me.value.access, me.value.ownerPanel);
  else {
    session.set((s) => ({ ...s, userLoaded: true }));
    void refreshUsage();
  }
}

export async function signIn(login: string, password: string): Promise<void> {
  const { user, access, ownerPanel } = await api.login(login, password);
  await onSignedIn(user, access, ownerPanel);
}

export async function signUp(login: string, password: string, displayName: string | null, accessKey?: string): Promise<void> {
  const { user, access, ownerPanel } = await api.register(login, password, displayName, accessKey);
  await onSignedIn(user, access, ownerPanel);
}

/** An access key from the owner of the service: the daily limit changes at once, so the counter is read again. */
export async function redeemAccessKey(key: string): Promise<AccessInfo> {
  const { access } = await api.redeemKey(key);
  session.set((s) => ({ ...s, access }));
  void refreshUsage();
  return access;
}

export async function signOut(): Promise<void> {
  await api.logout().catch(() => undefined);
  session.set((s) => ({ ...s, user: null, access: null, ownerPanel: null }));
  env.set((e) => ({ ...e, loggedIn: false }));
  void refreshUsage();
}

export function setUser(user: UserPublic): void {
  session.set((s) => ({ ...s, user }));
}
