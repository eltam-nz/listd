import { describe, expect, it } from 'vitest';
import { isUuidv7, uuidv7 } from './ids';
import { pinProblem } from './pin';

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
