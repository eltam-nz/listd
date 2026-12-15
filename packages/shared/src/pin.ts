/**
 * PIN rules: exactly 6 digits, and not one of the easily guessed patterns.
 * With only 6 attempts before a lock, an attacker would try the most common PINs first,
 * so those are refused. Shared so the app can explain the problem before submitting.
 */
const COMMON = new Set([
  '123456', '654321', '123123', '321321', '112233', '332211', '121212', '101010', '102030',
  '123321', '456654', '159753', '357951', '147258', '258369', '369258', '741852', '852963',
  '963852', '147852', '159357', '753951', '951753', '789456', '456789', '987654', '789789',
  '456456', '520520', '131313', '141414', '202020', '696969', '112358', '246810', '135790',
  '314159', '142536', '010203', '123654', '100000', '000001', '199019', '200020', '123789',
  '987456', '147369', '159951', '122333', '111222', '112211', '001122', '121314', '131415',
]);

export type PinProblem = 'format' | 'repeated' | 'sequence' | 'pattern' | 'common';

export function pinProblem(pin: string): PinProblem | null {
  if (!/^\d{6}$/.test(pin)) return 'format';
  if (/^(\d)\1{5}$/.test(pin)) return 'repeated'; // 111111
  const d = [...pin].map(Number);
  const steps = d.slice(1).map((x, i) => x - d[i]);
  if (steps.every((s) => s === 1) || steps.every((s) => s === -1)) return 'sequence'; // 234567, 765432
  if (/^(\d\d)\1\1$/.test(pin) || /^(\d{3})\1$/.test(pin)) return 'pattern'; // 343434, 456456
  if (pin === [...pin].reverse().join('')) return 'pattern'; // 123321-style mirrors
  if (COMMON.has(pin)) return 'common';
  return null;
}

export const PIN_PROBLEM_TEXT: Record<PinProblem, string> = {
  format: 'The PIN must be exactly 6 digits.',
  repeated: 'The PIN can’t be one digit repeated.',
  sequence: 'The PIN can’t be a run of digits like 234567.',
  pattern: 'The PIN can’t be a repeating or mirrored pattern.',
  common: 'That PIN is one of the most commonly used. Choose another.',
};
