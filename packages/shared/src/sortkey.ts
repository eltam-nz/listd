/**
 * Sort keys: short strings that sort with plain string comparison, so an item can be
 * moved between two others by writing one row (fractional indexing). Two devices that
 * reorder at the same time can produce equal keys; ties fall back to the id.
 */
import { generateKeyBetween, generateNKeysBetween } from 'fractional-indexing';

export const keyAfter = (last: string | null | undefined) => generateKeyBetween(last ?? null, null);
export const keyBefore = (first: string | null | undefined) => generateKeyBetween(null, first ?? null);
export const keyBetween = (a: string | null | undefined, b: string | null | undefined) => generateKeyBetween(a ?? null, b ?? null);
export const keysAfter = (last: string | null | undefined, n: number) => generateNKeysBetween(last ?? null, null, n);
export const keysBetween = (a: string | null | undefined, b: string | null | undefined, n: number) =>
  generateNKeysBetween(a ?? null, b ?? null, n);

export function isSortKey(key: string) {
  if (!/^[0-9A-Za-z]{2,64}$/.test(key)) return false;
  try {
    generateKeyBetween(key, null);
    return true;
  } catch {
    return false;
  }
}

/** Comparator for rows with a sort key (and an id to break ties). */
export const bySortKey = (a: { sortKey: string; id: string }, b: { sortKey: string; id: string }) =>
  a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
