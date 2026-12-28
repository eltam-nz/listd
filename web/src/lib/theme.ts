/**
 * The backdrop (Settings ▸ Appearance). public/theme.js applies the saved one before the
 * first paint; this keeps it in step with the account, so it follows you between devices.
 */
import { BACKGROUNDS, DEFAULT_BACKGROUND, type Background } from '@listd/shared/types';
import { useSession } from '../session';

/** Each backdrop's --mid: the browser's theme colour (status bar, task switcher). */
export const BACKGROUND_MID: Record<Background, string> = {
  sand: '#6a5a4a',
  clay: '#775649',
  sage: '#4a644e',
  ocean: '#476073',
  plum: '#745467',
  charcoal: '#32373e',
};

export const BACKGROUND_LABEL: Record<Background, string> = {
  sand: 'Sand',
  clay: 'Clay',
  sage: 'Sage',
  ocean: 'Ocean',
  plum: 'Plum',
  charcoal: 'Charcoal',
};

const KEY = 'listd-background';
const isBackground = (v: unknown): v is Background => BACKGROUNDS.includes(v as Background);

export function currentBackground(): Background {
  const v = document.documentElement.dataset.background;
  return isBackground(v) ? v : DEFAULT_BACKGROUND;
}

/**
 * Shows a backdrop and remembers it on this device. The icons follow it too: iOS takes the
 * home-screen icon from the page when "Add to Home Screen" is tapped and never updates it.
 */
export function applyBackground(bg: Background) {
  document.documentElement.dataset.background = bg;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BACKGROUND_MID[bg]);
  document.querySelector('link[rel="apple-touch-icon"]')?.setAttribute('href', `/icons/apple-touch-icon-${bg}.png`);
  document.querySelector('link[rel="icon"]')?.setAttribute('href', `/icons/icon-${bg}.svg`);
  try {
    localStorage.setItem(KEY, bg);
  } catch {
    /* private mode: it still applies for this visit */
  }
}

// the account's choice wins once it is known (sign-in, or a change on another device)
useSession.subscribe((s, prev) => {
  const bg = s.me?.user.background;
  if (bg !== prev.me?.user.background && isBackground(bg) && bg !== currentBackground()) applyBackground(bg);
});
