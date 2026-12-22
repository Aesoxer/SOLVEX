/**
 * Server configuration, the signed-in user, today's quota and the network state — and who the data on this device belongs to.
 *
 * Whose data is on screen is decided here (lib/scope.ts keeps the data apart): signing in switches to the account's own data, signing out goes back to the guest's.
 * Two ways for a session to end are told apart on purpose:
 *   - the person signs out → their data leaves this device (after what is only here has been confirmed, see pages/Account.tsx). Without a network the
 *     server cannot close the session at once: that is remembered, the session is not taken up again here, and it is closed as soon as the server answers;
 *   - the server says nobody is signed in (the session expired, was closed on another device, the account was blocked — or the server lost its database) →
 *     the data stays on the device, hidden from the guest, because it may be the only copy. It comes back when the same account signs in again.
 */
import type { AccessInfo, OwnerPanelHint } from '../../shared/owner.ts';
import type { AppConfig, UsageInfo, UserPublic } from '../../shared/types.ts';
import { api, humanError } from '../lib/api.ts';
import { GUEST, PENDING_LOGOUT_KEY, POINTER_KEY, accountScope, adoptGuestData, followPointer, getScope, isUnmarked, markGuest, mine, setScope, wipeScope } from '../lib/scope.ts';
import { createStore, safeStorage } from '../lib/store.ts';
import { flushOutbox, pullHistory, syncFavorites } from './local.ts';
import { env, flushSettings, pullSettings } from './settings.ts';
import { toast } from './toast.ts';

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

// ── who was signed in last time ────────────────────────────────────────────────
const USER_KEY = 'solvex.user.v1';
const isUser = (x: unknown): x is UserPublic => !!x && typeof x === 'object' && typeof (x as UserPublic).id === 'string' && typeof (x as UserPublic).login === 'string';
/** The account this device showed last time (kept with its data): the app opens as that person even without a network. */
const rememberedUser = (): UserPublic | null => {
  if (getScope() === GUEST) return null;
  const u = mine.json<unknown>(USER_KEY, null);
  return isUser(u) && accountScope(u.id) === getScope() ? u : null;
};

// Changes made before the server has answered who is signed in are kept for that account and sent when it is confirmed.
if (rememberedUser()) env.set((e) => ({ ...e, loggedIn: true }));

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

/** The account's data is read again and what was changed here is sent (each part asks first whether the person is still the same). */
const syncAccount = async (): Promise<void> => {
  await Promise.all([pullSettings(), syncFavorites(), pullHistory(), refreshUsage()]);
};

async function onSignedIn(user: UserPublic, access?: AccessInfo, ownerPanel?: OwnerPanelHint | null): Promise<void> {
  const scope = accountScope(user.id);
  if (!scope) throw new Error('Сервер прислал некорректный идентификатор аккаунта');
  setScope(scope); // this account's own data, before anything of it is shown or sent
  mine.set(USER_KEY, JSON.stringify(user));
  session.set((s) => ({ ...s, user, access: access ?? null, ownerPanel: ownerPanel ?? null, userLoaded: true }));
  env.set((e) => ({ ...e, loggedIn: true }));
  await syncAccount();
}

/** Nobody is signed in any more. What the account left on the device stays there (hidden), nothing is wiped here. */
function endSession(): void {
  session.set((s) => ({ ...s, user: null, access: null, ownerPanel: null }));
  env.set((e) => ({ ...e, loggedIn: false }));
  setScope(GUEST);
}

let finishing: Promise<boolean> | null = null;
/**
 * Closes on the server a session whose sign-out was made without a network (the cookie is still in the browser until then).
 * Answers true while the server has not heard yet.
 */
function finishPendingLogout(): Promise<boolean> {
  if (safeStorage.get(PENDING_LOGOUT_KEY) === null) return Promise.resolve(false);
  finishing ??= api
    .logout()
    .then(
      () => {
        safeStorage.remove(PENDING_LOGOUT_KEY);
        return false;
      },
      () => true,
    )
    .finally(() => {
      finishing = null;
    });
  return finishing;
}

/** Another tab may have signed in or out: this one follows at once (no network is needed for that). True when it did. */
function followOtherTab(): boolean {
  if (!followPointer()) return false;
  const user = rememberedUser(); // null when the other tab went back to the guest
  session.set((s) => ({ ...s, user, access: null, ownerPanel: null }));
  env.set((e) => ({ ...e, loggedIn: !!user }));
  return true;
}

export async function bootSession(): Promise<void> {
  const unmarked = isUnmarked(); // read before anything here can write the pointer
  const signedOutHere = await finishPendingLogout();
  const [, me] = await Promise.allSettled([loadConfig(), api.me()]);
  if (me.status === 'fulfilled' && !signedOutHere) {
    if (me.value.user) {
      // signed in already, and this device has not kept data per person before: what is here was this person's
      const scope = accountScope(me.value.user.id);
      if (unmarked && scope) adoptGuestData(scope);
      await onSignedIn(me.value.user, me.value.access, me.value.ownerPanel);
    } else {
      endSession();
      markGuest();
      session.set((s) => ({ ...s, userLoaded: true }));
      void refreshUsage();
    }
    return;
  }
  // the server did not answer (no network, or it is starting), or it still holds a session that was signed out here:
  // the device goes on as the person it was showing
  const user = rememberedUser();
  if (user) {
    session.set((s) => ({ ...s, user, userLoaded: true }));
    env.set((e) => ({ ...e, loggedIn: true }));
  } else {
    endSession();
    session.set((s) => ({ ...s, userLoaded: true }));
  }
  void refreshUsage();
}

export async function signIn(login: string, password: string): Promise<void> {
  await finishPendingLogout(); // the old session is closed before a new one is opened
  const { user, access, ownerPanel } = await api.login(login, password);
  safeStorage.remove(PENDING_LOGOUT_KEY);
  await onSignedIn(user, access, ownerPanel);
}

export async function signUp(login: string, password: string, displayName: string | null, accessKey?: string): Promise<void> {
  await finishPendingLogout();
  const { user, access, ownerPanel } = await api.register(login, password, displayName, accessKey);
  safeStorage.remove(PENDING_LOGOUT_KEY);
  await onSignedIn(user, access, ownerPanel);
}

/** An access key from the owner of the service: the daily limit changes at once, so the counter is read again. */
export async function redeemAccessKey(key: string): Promise<AccessInfo> {
  const { access } = await api.redeemKey(key);
  session.set((s) => ({ ...s, access }));
  void refreshUsage();
  return access;
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * The person signs out. What was changed a moment ago is sent first (for at most a few seconds), then the session is closed on the server and the account's data
 * leaves this device. `closedOnServer` is false when the server could not be reached: the session is then closed there as soon as it can be.
 */
export async function signOut(): Promise<{ closedOnServer: boolean }> {
  const leaving = getScope();
  await Promise.race([Promise.all([flushSettings(), flushOutbox()]), wait(4000)]);
  let closedOnServer = true;
  try {
    await api.logout();
  } catch {
    closedOnServer = false;
    safeStorage.set(PENDING_LOGOUT_KEY, '1'); // written before the pointer moves, so other tabs see it too
  }
  endSession();
  if (leaving !== GUEST) wipeScope(leaving);
  void refreshUsage();
  return { closedOnServer };
}

export function setUser(user: UserPublic): void {
  session.set((s) => ({ ...s, user }));
  mine.set(USER_KEY, JSON.stringify(user));
}

// ── the account's data follows the person from device to device ────────────────
const REFRESH_MIN_MS = 15_000;
const POLL_MS = 60_000;
let lastRefresh = 0;
let refreshing: Promise<void> | null = null;
/** a forced check was asked for while one was running: the running one may have started before the news */
let again = false;

/**
 * Checks who is signed in and reads the account's data again (settings: the newer copy wins; favourites and history: the account's list, with what is
 * still waiting to be sent laid over it). Called when the app comes back to the front, when the network returns, when another tab signs in or out, and now and then while the app is open.
 */
export function refreshAccount(force = false): Promise<void> {
  if (refreshing) {
    again ||= force;
    return refreshing;
  }
  if (!force && Date.now() - lastRefresh < REFRESH_MIN_MS) return Promise.resolve();
  if (!navigator.onLine) return Promise.resolve();
  const job = async (): Promise<void> => {
    lastRefresh = Date.now();
    if (await finishPendingLogout()) return; // signed out here, the server has not heard yet: nothing of that session is read
    const switched = followOtherTab();
    if (getScope() === GUEST && !switched && !session.get().user) return; // a guest has nothing on the server to read
    let me: Awaited<ReturnType<typeof api.me>>;
    try {
      me = await api.me();
    } catch {
      return; // no answer: what is on screen stays
    }
    if (me.user) {
      if (session.get().user?.id === me.user.id && getScope() === accountScope(me.user.id)) {
        session.set((s) => ({ ...s, user: me.user, access: me.access ?? null, ownerPanel: me.ownerPanel ?? null }));
        await syncAccount();
      } else await onSignedIn(me.user, me.access, me.ownerPanel); // somebody else (or this person in another tab) has signed in
    } else if (session.get().user || getScope() !== GUEST) {
      endSession();
      toast('Сеанс завершён. Войдите снова: данные аккаунта сохранены на устройстве', 'info', true);
    }
  };
  refreshing = job().finally(() => {
    refreshing = null;
    if (again) {
      again = false;
      void refreshAccount(true);
    }
  });
  return refreshing;
}

export function startAccountSync(): void {
  const visible = (): boolean => document.visibilityState === 'visible';
  const go = (): void => {
    if (visible()) void refreshAccount();
  };
  document.addEventListener('visibilitychange', go);
  addEventListener('focus', go);
  addEventListener('pageshow', go);
  addEventListener('online', () => void refreshAccount(true));
  addEventListener('storage', (e) => {
    if (e.key !== POINTER_KEY) return;
    followOtherTab();
    void refreshAccount(true);
  });
  setInterval(go, POLL_MS);
}
