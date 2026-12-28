/**
 * A second line behind the per-username lockout: failed sign-ins (and wrong setup codes)
 * counted per client IP. One address that keeps failing, say by trying many usernames,
 * is told to wait, without using up anyone's tries.
 *
 * In memory: a restart forgets it, which is fine for a speed bump. Behind the tunnel the
 * address is Cloudflare's CF-Connecting-IP, which clients can't set.
 */
export const IP_MAX_FAILURES = 20;
export const IP_WINDOW_MS = 60 * 60_000;
const MAX_TRACKED = 10_000;

export class IpThrottle {
  private failures = new Map<string, number[]>();

  constructor(
    private readonly max = IP_MAX_FAILURES,
    private readonly windowMs = IP_WINDOW_MS,
  ) {}

  private recent(ip: string, now: number) {
    const list = (this.failures.get(ip) ?? []).filter((t) => now - t < this.windowMs);
    if (list.length) this.failures.set(ip, list);
    else this.failures.delete(ip);
    return list;
  }

  /** null if this address may try; otherwise when it may try again. */
  blockedUntil(ip: string, now: Date): Date | null {
    const list = this.recent(ip, now.getTime());
    return list.length >= this.max ? new Date(list[list.length - this.max] + this.windowMs) : null;
  }

  fail(ip: string, now: Date) {
    const list = this.recent(ip, now.getTime());
    list.push(now.getTime());
    this.failures.delete(ip); // re-insert: the Map's order is least recently failed first
    this.failures.set(ip, list);
    if (this.failures.size > MAX_TRACKED) this.failures.delete(this.failures.keys().next().value!);
  }
}
