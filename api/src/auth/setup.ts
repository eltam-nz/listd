import { randomInt } from 'node:crypto';
import { safeEqual } from './crypto';

const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // no 0/O, 1/I/L
const MAX_WRONG = 10;

/**
 * One-time code that must accompany first-run setup, so nobody else can claim a fresh
 * instance that the tunnel already exposes. Printed to the API log; replaced with a new
 * one after 10 wrong tries or a restart.
 */
export class SetupCode {
  private code: string | null = null;
  private wrong = 0;

  constructor(private onNewCode: (code: string) => void) {}

  issue() {
    const raw = Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
    this.code = `${raw.slice(0, 4)}-${raw.slice(4)}`;
    this.wrong = 0;
    this.onNewCode(this.code);
  }

  check(input: string): boolean {
    if (!this.code) return false;
    const norm = (s: string) => s.toUpperCase().replace(/[^0-9A-Z]/g, '');
    if (safeEqual(norm(input), norm(this.code))) return true;
    if (++this.wrong >= MAX_WRONG) this.issue();
    return false;
  }

  clear() {
    this.code = null;
  }

  get current() {
    return this.code;
  }
}
