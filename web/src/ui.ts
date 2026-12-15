import { useSyncExternalStore } from 'react';
import { create } from 'zustand';
import type { ID, Mode } from '@listd/shared/types';

/* ------------------------------------------------------------------ routing (hash based, so the back button works on mobile) */

export type Route =
  | { name: 'home' }
  | { name: 'inbox' }
  | { name: 'today' }
  | { name: 'upcoming' }
  | { name: 'events' }
  | { name: 'lists' }
  | { name: 'completed' }
  | { name: 'group'; id: ID }
  | { name: 'list'; id: ID };

function parseHash(): Route {
  const [name, id] = location.hash.replace(/^#\/?/, '').split('/');
  switch (name) {
    case 'inbox':
    case 'today':
    case 'upcoming':
    case 'events':
    case 'lists':
    case 'completed':
      return { name };
    case 'group':
    case 'list':
      if (id) return { name, id: decodeURIComponent(id) };
  }
  return { name: 'home' };
}

let current = parseHash();
const subs = new Set<() => void>();
window.addEventListener('hashchange', () => {
  current = parseHash();
  subs.forEach((f) => f());
});

export function useRoute(): Route {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => current,
  );
}

export function href(r: Route): string {
  return 'id' in r ? `#/${r.name}/${encodeURIComponent(r.id)}` : r.name === 'home' ? '#/' : `#/${r.name}`;
}

export function go(r: Route) {
  location.hash = href(r);
  useUI.getState().setDrawer(false);
}

/* ------------------------------------------------------------------ transient UI state */

export type DetailRef = { kind: 'task' | 'event'; id: ID } | null;

export interface ToastAction {
  label: string;
  run: () => void;
}

export interface ToastState {
  message: string;
  actions: ToastAction[];
  tone: 'info' | 'error';
  key: number;
}

interface UIState {
  drawer: boolean; // mobile sidebar drawer
  sidebarHidden: boolean; // desktop sidebar collapsed
  capture: { open: boolean; mode: Mode; contextGroupId: ID | null; listId?: ID };
  detail: DetailRef;
  toast: ToastState | null;
  search: boolean;
  cheatsheet: boolean;
  settings: boolean;
  /** list whose add-item box should take focus when its page opens */
  focusListId: ID | null;
  setDrawer: (v: boolean) => void;
  toggleSidebar: () => void;
  openCapture: (mode?: Mode, contextGroupId?: ID | null) => void;
  closeCapture: () => void;
  setMode: (m: Mode) => void;
  openDetail: (d: DetailRef) => void;
  showToast: (message: string, actions?: ToastAction[], tone?: ToastState['tone']) => void;
  hideToast: () => void;
  setSearch: (v: boolean) => void;
  setCheatsheet: (v: boolean) => void;
  setSettings: (v: boolean) => void;
}

export const useUI = create<UIState>()((set) => ({
  drawer: false,
  sidebarHidden: false,
  capture: { open: false, mode: 'task', contextGroupId: null },
  detail: null,
  toast: null,
  search: false,
  cheatsheet: false,
  settings: false,
  focusListId: null,
  setDrawer: (drawer) => set({ drawer }),
  toggleSidebar: () => set((s) => ({ sidebarHidden: !s.sidebarHidden })),
  openCapture: (mode, contextGroupId = null) =>
    set((s) => ({ capture: { open: true, mode: mode ?? s.capture.mode, contextGroupId } })),
  closeCapture: () => set((s) => ({ capture: { ...s.capture, open: false } })),
  setMode: (mode) => set((s) => ({ capture: { ...s.capture, mode } })),
  openDetail: (detail) => set({ detail }),
  showToast: (message, actions = [], tone = 'info') => set({ toast: { message, actions, tone, key: Date.now() } }),
  hideToast: () => set({ toast: null }),
  setSearch: (search) => set({ search }),
  setCheatsheet: (cheatsheet) => set({ cheatsheet }),
  setSettings: (settings) => set({ settings }),
}));
