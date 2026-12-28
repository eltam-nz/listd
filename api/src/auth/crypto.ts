import { createHash, createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto';

const scrypt = (pw: Buffer, salt: Buffer, len: number, opts: ScryptOptions) =>
  new Promise<Buffer>((resolve, reject) => scryptCb(pw, salt, len, opts, (err, key) => (err ? reject(err) : resolve(key))));

export interface ScryptParams {
  N: number;
  r: number;
  p: number;
}
/** ~32 MiB and roughly 50–100 ms per hash. */
export const DEFAULT_SCRYPT: ScryptParams = { N: 2 ** 15, r: 8, p: 1 };

/**
 * PIN hash: scrypt over HMAC-SHA256(LISTD_SECRET, pin), stored as
 * `scrypt$N$r$p$salt$hash`. The HMAC "pepper" means a copy of the database alone can't be
 * brute-forced offline (a 6-digit PIN otherwise falls in seconds).
 */
export async function hashPin(secret: string, pin: string, params: ScryptParams = DEFAULT_SCRYPT): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(pepper(secret, pin), salt, 32, { ...params, maxmem: 128 * params.N * params.r * 2 });
  return ['scrypt', params.N, params.r, params.p, salt.toString('base64'), key.toString('base64')].join('$');
}

export async function verifyPin(secret: string, stored: string, pin: string): Promise<boolean> {
  const [alg, N, r, p, saltB64, keyB64] = stored.split('$');
  if (alg !== 'scrypt' || !keyB64) return false;
  const expected = Buffer.from(keyB64, 'base64');
  const params = { N: Number(N), r: Number(r), p: Number(p) };
  const key = await scrypt(pepper(secret, pin), Buffer.from(saltB64, 'base64'), expected.length, {
    ...params,
    maxmem: 128 * params.N * params.r * 2,
  });
  return timingSafeEqual(key, expected);
}

const pepper = (secret: string, pin: string) => createHmac('sha256', secret).update(pin).digest();

/** Random URL-safe token (256 bits) and its storage hash. */
export const newToken = () => randomBytes(32).toString('base64url');
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
