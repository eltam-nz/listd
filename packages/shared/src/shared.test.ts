import { describe, expect, it } from 'vitest';
import { isUuidv7, uuidv7 } from './ids';
import { pinProblem } from './pin';
import { bySortKey, isSortKey, keyAfter, keyBefore, keyBetween, keysAfter } from './sortkey';
import { addDaysIso, isValidTimeZone, localDate, todayIn, wallClock } from './time';

describe('uuidv7', () => {
  it('is a valid v7 uuid', () => expect(isUuidv7(uuidv7())).toBe(true));
  it('sorts by time', () => {
    const a = uuidv7(1_700_000_000_000);
    const b = uuidv7(1_700_000_000_001);
    expect(a < b).toBe(true);
  });
});

describe('pinProblem', () => {
  it.each([
    ['12345', 'format'],
    ['12345a', 'format'],
    ['1234567', 'format'],
    ['000000', 'repeated'],
    ['234567', 'sequence'],
    ['876543', 'sequence'],
    ['343434', 'pattern'],
    ['818818', 'pattern'],
    ['274472', 'pattern'],
    ['123456', 'sequence'],
    ['147258', 'common'],
    ['112233', 'common'],
  ])('%s -> %s', (pin, problem) => expect(pinProblem(pin)).toBe(problem));
  it.each(['482915', '730164', '905318'])('accepts %s', (pin) => expect(pinProblem(pin)).toBeNull());
});

describe('wallClock / todayIn', () => {
  const at = new Date('2026-12-15T12:00:00Z');
  it('shows the user’s wall-clock time whatever the process timezone', () => {
    expect(localDate(wallClock('Pacific/Auckland', at))).toBe('2026-12-16');
    expect(wallClock('Pacific/Auckland', at).getHours()).toBe(1);
    expect(wallClock('Europe/London', at).getHours()).toBe(12);
    expect(todayIn('America/Los_Angeles', at)).toBe('2026-12-15');
  });
  it('handles DST changes and validates zones', () => {
    // NZ daylight time starts 2026-09-27 02:00 -> 03:00
    expect(wallClock('Pacific/Auckland', new Date('2026-09-26T13:59:00Z')).getHours()).toBe(1);
    expect(wallClock('Pacific/Auckland', new Date('2026-09-26T14:00:00Z')).getHours()).toBe(3);
    expect(isValidTimeZone('Pacific/Auckland')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
  });
  it('adds days across months and years', () => {
    expect(addDaysIso('2026-12-15', -30)).toBe('2026-11-15');
    expect(addDaysIso('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDaysIso('2028-03-01', -1)).toBe('2028-02-29');
  });
});

describe('sort keys', () => {
  it('generate in order and fit between neighbours', () => {
    const [a, b, c] = keysAfter(null, 3);
    expect(a < b && b < c).toBe(true);
    const mid = keyBetween(a, b);
    expect(a < mid && mid < b).toBe(true);
    expect(keyAfter(c) > c).toBe(true);
    expect(keyBefore(a) < a).toBe(true);
  });
  it('validate', () => {
    expect(isSortKey('a0')).toBe(true);
    expect(isSortKey('a0V')).toBe(true);
    expect(isSortKey('!!')).toBe(false);
    expect(isSortKey('a')).toBe(false);
    expect(isSortKey('a00')).toBe(false); // trailing zero isn't canonical
  });
  it('ties break on id', () => {
    const rows = [
      { id: 'b', sortKey: 'a1' },
      { id: 'a', sortKey: 'a1' },
      { id: 'c', sortKey: 'a0' },
    ];
    expect(rows.sort(bySortKey).map((r) => r.id)).toEqual(['c', 'a', 'b']);
  });
});
