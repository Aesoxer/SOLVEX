/** Server configuration, the signed-in user, today's quota and the network state. */
import type { AppConfig, UsageInfo, UserPublic } from '../../shared/types.ts';
import { api, humanError } from '../lib/api.ts';
import { createStore } from '../lib/store.ts';
import { syncFavorites } from './local.ts';
import { env, pullSettings } from './settings.ts';

export interface SessionState {
  config: AppConfig | null;
  configError: string | null;
  user: UserPublic | null;
  /** false until the first /api/me answer (or failure) */
  userLoaded: boolean;
  usage: UsageInfo | null;
  online: boolean;
}

export const session = createStore<SessionState>({ config: null, configError: null, user: null, userLoaded: false, usage: null, online: navigator.onLine });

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

async function onSignedIn(user: UserPublic): Promise<void> {
  session.set((s) => ({ ...s, user, userLoaded: true }));
  env.set((e) => ({ ...e, loggedIn: true }));
  await Promise.all([pullSettings(), syncFavorites(), refreshUsage()]);
}

export async function bootSession(): Promise<void> {
  const [, me] = await Promise.allSettled([loadConfig(), api.me()]);
  if (me.status === 'fulfilled' && me.value.user) await onSignedIn(me.value.user);
  else {
    session.set((s) => ({ ...s, userLoaded: true }));
    void refreshUsage();
  }
}

export async function signIn(login: string, password: string): Promise<void> {
  const { user } = await api.login(login, password);
  await onSignedIn(user);
}

export async function signUp(login: string, password: string, displayName: string | null): Promise<void> {
  const { user } = await api.register(login, password, displayName);
  await onSignedIn(user);
}

export async function signOut(): Promise<void> {
  await api.logout().catch(() => undefined);
  session.set((s) => ({ ...s, user: null }));
  env.set((e) => ({ ...e, loggedIn: false }));
  void refreshUsage();
}

export function setUser(user: UserPublic): void {
  session.set((s) => ({ ...s, user }));
}
