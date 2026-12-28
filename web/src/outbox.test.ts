import { describe, expect, it, vi } from 'vitest';
import { ApiError, NetworkError } from './api';
import { createOutbox, useOutbox } from './outbox';

type Call = { method: string; path: string; body?: unknown };

/** An outbox whose requests are answered by `reply` (default: echo the body). */
function setup(reply: (c: Call, n: number) => unknown = (c) => c.body) {
  const calls: Call[] = [];
  const rejected: unknown[] = [];
  const signedOut = vi.fn();
  const box = createOutbox({
    debounceMs: 20,
    maxBackoffMs: 20,
    send: async (method, path, body) => {
      const c = { method, path, body };
      calls.push(c);
      const r = reply(c, calls.length);
      if (r instanceof Error) throw r;
      return r;
    },
    onRejected: (_op, e) => rejected.push(e),
    onSignedOut: signedOut,
  });
  return { box, calls, rejected, signedOut };
}

const problem = (status: number, detail = 'nope') => new ApiError({ title: 'Error', status, detail });

describe('outbox', () => {
  it('sends in order and applies replies', async () => {
    const { box, calls } = setup();
    const applied: unknown[] = [];
    box.push({ key: 'task:1', method: 'POST', path: '/api/tasks', body: { id: 1 }, apply: (r) => applied.push(r) });
    box.push({ key: 'task:2', method: 'POST', path: '/api/tasks', body: { id: 2 }, apply: (r) => applied.push(r) });
    box.push({ key: 'task:1', method: 'DELETE', path: '/api/tasks/1' });
    await box.idle();
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(['POST /api/tasks', 'POST /api/tasks', 'DELETE /api/tasks/1']);
    // task 1's reply wasn't applied: a newer change to it was waiting
    expect(applied).toEqual([{ id: 2 }]);
    expect(useOutbox.getState()).toEqual({ state: 'idle', pending: 0 });
  });

  it('merges edits to the same row while they wait (typing)', async () => {
    const { box, calls } = setup();
    for (const title of ['b', 'bu', 'buy', 'buy milk']) box.push({ key: 'task:1', method: 'PATCH', path: '/api/tasks/1', body: { title } });
    box.push({ key: 'task:1', method: 'PATCH', path: '/api/tasks/1', body: { priority: 2 } });
    await box.idle();
    expect(calls).toEqual([{ method: 'PATCH', path: '/api/tasks/1', body: { title: 'buy milk', priority: 2 } }]);
  });

  it('retries when offline, then carries on in order', async () => {
    const states: string[] = [];
    const unsub = useOutbox.subscribe((s) => states.push(s.state));
    const { box, calls } = setup((c, n) => (n <= 2 ? new NetworkError('down') : c.body));
    box.push({ key: 'task:1', method: 'POST', path: '/api/tasks', body: { id: 1 } });
    box.push({ key: 'task:2', method: 'POST', path: '/api/tasks', body: { id: 2 } });
    await box.idle();
    unsub();
    expect(calls.map((c) => (c.body as { id: number }).id)).toEqual([1, 1, 1, 2]);
    expect(states).toContain('offline');
    expect(useOutbox.getState().state).toBe('idle');
  });

  it('treats a 502 from nginx (API restarting) as offline', async () => {
    const { box, calls, rejected } = setup((c, n) => (n === 1 ? problem(502) : c.body));
    box.push({ key: 'task:1', method: 'POST', path: '/api/tasks', body: { id: 1 } });
    await box.idle();
    expect(calls).toHaveLength(2);
    expect(rejected).toEqual([]);
  });

  it('drops a rejected change and the changes that depended on it', async () => {
    const { box, calls, rejected } = setup((c) => (c.method === 'POST' && (c.body as { id: number }).id === 1 ? problem(400, 'The title is too long') : c.body));
    box.push({ key: 'task:1', method: 'POST', path: '/api/tasks', body: { id: 1 } });
    box.push({ key: 'task:2', method: 'POST', path: '/api/tasks', body: { id: 2 } });
    box.push({ key: 'task:1', method: 'DELETE', path: '/api/tasks/1' });
    await box.idle();
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as ApiError).message).toBe('The title is too long');
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(['POST /api/tasks', 'POST /api/tasks']);
  });

  it('counts a 404 on DELETE as done (an earlier try got through)', async () => {
    const { box, rejected } = setup(() => problem(404));
    const done = vi.fn();
    box.push({ key: 'task:1', method: 'DELETE', path: '/api/tasks/1', done });
    await box.idle();
    expect(done).toHaveBeenCalled();
    expect(rejected).toEqual([]);
  });

  it('pauses on 401 and resumes after signing in, losing nothing', async () => {
    let signedIn = false;
    const { box, calls, signedOut } = setup((c) => (signedIn ? c.body : problem(401)));
    box.push({ key: 'task:1', method: 'POST', path: '/api/tasks', body: { id: 1 } });
    box.push({ key: 'task:2', method: 'POST', path: '/api/tasks', body: { id: 2 } });
    await vi.waitFor(() => expect(signedOut).toHaveBeenCalled());
    expect(useOutbox.getState()).toMatchObject({ state: 'signed-out', pending: 2 });
    signedIn = true;
    box.resume();
    await box.idle();
    expect(calls.filter((c) => c.body).map((c) => (c.body as { id: number }).id)).toEqual([1, 1, 2]);
  });

  it('flush sends a waiting edit straight away', async () => {
    const calls: Call[] = [];
    const slow = createOutbox({ debounceMs: 60_000, send: async (m, p, b) => (calls.push({ method: m, path: p, body: b }), b) });
    slow.push({ key: 'task:1', method: 'PATCH', path: '/api/tasks/1', body: { title: 'x' } });
    slow.flush();
    await slow.idle();
    expect(calls).toHaveLength(1);
  });
});
