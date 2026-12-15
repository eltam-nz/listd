/**
 * Start-up and sign-in. Decides which screen to show (setup, sign in, a server problem,
 * or the app), loads the data, and keeps it fresh when the tab comes back.
 */
import { create } from 'zustand';
import type { BootstrapDto } from '@listd/shared/api';
import { api, ApiError, browserTimezone, getHealth, isTransient, type Health, type Me, type Problem } from './api';
import { configureOutbox, outbox, useOutbox } from './outbox';
import { setReload, useData } from './store';
import { useUI } from './ui';

export type Status = 'loading' | 'unreachable' | 'needs-config' | 'setup' | 'signin' | 'ready';

interface SessionState {
  status: Status;
  me: Me | null;
  health: Health | null;
  /** Signed out while the app was open (session expired or revoked): sign in over it and carry on. */
  reauth: boolean;
}

export const useSession = create<SessionState>()(() => ({ status: 'loading', me: null, health: null, reauth: false }));
const set = useSession.setState;

let lastLoad = 0;

async function loadData() {
  const b = await api.get<BootstrapDto>('/api/bootstrap');
  useData.getState().load(b);
  lastLoad = Date.now();
}

async function enter(me: Me) {
  // the browser knows the timezone; the server uses it to read "tomorrow" in quick-add
  const tz = browserTimezone();
  if (tz && tz !== me.user.timezone) me = await api.patch<Me>('/api/me', { timezone: tz }).catch(() => me);
  await loadData();
  set({ status: 'ready', me, reauth: false });
}

/** Works out where we are: no server, server not configured, first run, signed out, or in. */
export async function boot() {
  set({ status: 'loading' });
  const health = await getHealth();
  set({ health });
  if (!health) return set({ status: 'unreachable' });
  if (health.status === 'needs-config') return set({ status: 'needs-config' });
  try {
    await enter(await api.get<Me>('/api/me'));
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return set({ status: health.setupNeeded ? 'setup' : 'signin' });
    if (isTransient(e)) return set({ status: 'unreachable' });
    throw e;
  }
}

/** Sign-in result for the form: ok, or the server's problem (attemptsLeft, retryAt, locked). */
export async function signIn(username: string, pin: string): Promise<Problem | null> {
  try {
    const me = await api.post<Me>('/api/auth/login', { username, pin });
    const prev = useSession.getState().me;
    if (useSession.getState().reauth && prev?.user.id === me.user.id) {
      // same person, same data: send what was waiting and carry on
      set({ status: 'ready', me, reauth: false });
      outbox.resume();
      return null;
    }
    outbox.clear();
    await enter(me);
    return null;
  } catch (e) {
    if (e instanceof ApiError) return e.problem;
    return { title: 'Offline', status: 0, detail: 'Can’t reach the server. Check the connection and try again.' };
  }
}

export interface SetupInput {
  code: string;
  username: string;
  email: string;
  displayName?: string;
  pin: string;
}

export async function createFirstAccount(input: SetupInput): Promise<Problem | null> {
  try {
    const me = await api.post<Me>('/api/setup', { ...input, timezone: browserTimezone() });
    await enter(me);
    return null;
  } catch (e) {
    if (e instanceof ApiError) return e.problem;
    return { title: 'Offline', status: 0, detail: 'Can’t reach the server. Check the connection and try again.' };
  }
}

export async function signOut() {
  // send what's waiting first (but don't hang on a dead connection)
  await Promise.race([outbox.idle(), new Promise((r) => setTimeout(r, 3000))]);
  await api.post('/api/auth/logout').catch(() => {});
  outbox.clear();
  useData.setState({ loaded: false, groups: [], tasks: [], lists: [], events: [] });
  set({ status: 'signin', me: null, reauth: false });
  location.hash = '#/';
}

let refreshing: Promise<void> | null = null;

/** Reload everything from the server, once the outbox has drained. */
export function refresh(): Promise<void> {
  refreshing ??= (async () => {
    try {
      await outbox.idle();
      await loadData();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) set({ reauth: true });
      // offline: keep what we have; the next focus tries again
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

export function updateMe(me: Me) {
  set({ me });
}

/* ------------------------------------------------------------------ wiring */

setReload(() => void refresh());

configureOutbox({
  onRejected: (_op, err) => {
    const detail = err instanceof ApiError ? (err.problem.detail ?? err.problem.title) : 'Something went wrong.';
    useUI.getState().showToast(`Not saved: ${detail}`, [], 'error');
    void refresh(); // put the screen back in line with the server
  },
  onSignedOut: () => set({ reauth: true }),
});

if (typeof window !== 'undefined') {
  // for end-to-end tests and debugging: <html data-sync="idle|saving|offline|signed-out">
  useOutbox.subscribe((o) => (document.documentElement.dataset.sync = o.state));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') outbox.flush();
    // another device may have changed things (live sync arrives in B5)
    else if (useSession.getState().status === 'ready' && Date.now() - lastLoad > 30_000) void refresh();
  });
  window.addEventListener('online', () => outbox.retry());
  window.addEventListener('beforeunload', (e) => {
    if (!outbox.pending) return;
    outbox.flush();
    e.preventDefault(); // "changes you made may not be saved"
  });
}
