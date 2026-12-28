/**
 * Start-up and sign-in. Decides which screen to show (setup, sign in, a server problem,
 * or the app), loads the data, and keeps it in step with other devices: /api/sync runs
 * when the tab comes back or regains focus, when the browser comes back online, and
 * every minute while the tab is visible.
 */
import { create } from 'zustand';
import type { BootstrapDto, SyncDto } from '@listd/shared/api';
import { api, ApiError, browserTimezone, getHealth, isTransient, type Health, type Me, type Problem } from './api';
import { configureOutbox, outbox, useOutbox } from './outbox';
import { setReload, setSyncNow, useData } from './store';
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

/** Where /api/sync carries on from; null until the first load. */
let cursor: string | null = null;
/** When the data was last loaded or a sync was last tried. */
let lastSync = 0;
export const SYNC_EVERY_MS = 60_000;

async function loadData() {
  const b = await api.get<BootstrapDto>('/api/bootstrap');
  useData.getState().load(b);
  cursor = b.cursor;
  lastSync = Date.now();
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
      void sync();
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
  cursor = null;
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

let syncing: Promise<void> | null = null;
let syncAgain = false;

/**
 * Fetches what changed on the server and applies it. It waits until nothing is waiting
 * in the outbox, and if a change is made while the request is out, it throws the answer
 * away and asks again once that change is sent, so it never overwrites local edits.
 */
export function sync(): Promise<void> {
  if (useSession.getState().status !== 'ready' || !cursor) return Promise.resolve();
  if (syncing) {
    syncAgain = true;
    return syncing;
  }
  syncing = (async () => {
    try {
      await outbox.idle();
      const since = cursor;
      if (!since) return;
      lastSync = Date.now(); // counts attempts, so an offline tab doesn't ask every 5 s
      const changes = await api.get<SyncDto>(`/api/sync?since=${encodeURIComponent(since)}`);
      if (cursor !== since) return; // reloaded meanwhile
      if (changes.reset) return void (await refresh());
      if (outbox.pending) {
        syncAgain = true;
        return;
      }
      useData.getState().applySync(changes);
      cursor = changes.cursor;
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) set({ reauth: true });
      // offline: keep what we have and try again on the next trigger
    } finally {
      syncing = null;
      if (syncAgain) {
        syncAgain = false;
        void sync();
      }
    }
  })();
  return syncing;
}

export function updateMe(me: Me) {
  set({ me });
}

/* ------------------------------------------------------------------ wiring */

setReload(() => void refresh());
setSyncNow(() => void sync());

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
    else void sync(); // another device may have changed things
  });
  // switching back to a window that stayed visible (two windows side by side)
  window.addEventListener('focus', () => Date.now() - lastSync > 5_000 && void sync());
  window.addEventListener('online', () => {
    outbox.retry();
    void sync();
  });
  setInterval(() => {
    if (document.visibilityState === 'visible' && Date.now() - lastSync >= SYNC_EVERY_MS - 1000) void sync();
  }, 5_000);
  window.addEventListener('beforeunload', (e) => {
    if (!outbox.pending) return;
    outbox.flush();
    e.preventDefault(); // "changes you made may not be saved"
  });
}
