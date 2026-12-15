/**
 * The outbox: every change the store makes locally is sent to the API from here, one
 * request at a time and in order, so the screen never waits for the network.
 *
 * - Edits to the same row merge while they wait (typing a title sends one PATCH, not
 *   one per key), and a PATCH waits briefly for more typing.
 * - "Try again later" failures (offline, the API restarting) are retried with backoff.
 *   Creates carry client ids and the API makes them idempotent, so a retry never
 *   duplicates anything.
 * - A rejected change (validation, conflict) is dropped with the later changes to the
 *   same row, reported, and the store reloads from the server.
 * - 401 pauses the queue until the user signs in again; nothing is lost.
 */
import { create } from 'zustand';
import { ApiError, isTransient, request } from './api';

export interface Op {
  /** The row this changes, e.g. "task:<id>"; edits merge and responses apply per row. */
  key: string;
  method: 'POST' | 'PATCH' | 'DELETE';
  path: string;
  body?: Record<string, unknown>;
  /** Applies the server's copy, unless a newer change to the same row is still waiting. */
  apply?: (response: unknown) => void;
  /** Called after the request succeeded, whether or not `apply` ran. */
  done?: (response: unknown) => void;
}

interface Queued extends Op {
  seq: number;
  notBefore: number;
}

export type OutboxState = 'idle' | 'saving' | 'offline' | 'signed-out';

export const useOutbox = create<{ state: OutboxState; pending: number }>()(() => ({ state: 'idle', pending: 0 }));

export interface OutboxOptions {
  send?: (method: string, path: string, body?: unknown) => Promise<unknown>;
  onRejected?: (op: Op, error: unknown) => void;
  onSignedOut?: () => void;
  debounceMs?: number;
  maxBackoffMs?: number;
}

export function createOutbox(opts: OutboxOptions = {}) {
  const send = opts.send ?? request;
  const debounceMs = opts.debounceMs ?? 400;
  const maxBackoff = opts.maxBackoffMs ?? 30_000;
  const queue: Queued[] = [];
  let inFlight: Queued | null = null;
  let running = false;
  let paused = false;
  let seq = 0;
  let wake: (() => void) | null = null;
  let idleWaiters: (() => void)[] = [];

  const publish = (state?: OutboxState) => {
    const pending = queue.length + (inFlight ? 1 : 0);
    const current = useOutbox.getState().state;
    const next = state ?? (paused ? 'signed-out' : pending ? (current === 'offline' ? 'offline' : 'saving') : 'idle');
    useOutbox.setState({ state: next, pending });
    if (!pending && !paused) {
      const w = idleWaiters;
      idleWaiters = [];
      w.forEach((f) => f());
    }
  };

  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      const t = setTimeout(() => ((wake = null), resolve()), ms);
      wake = () => (clearTimeout(t), (wake = null), resolve());
    });

  async function run() {
    if (running) return;
    running = true;
    let backoff = 1000;
    try {
      while (queue.length && !paused) {
        const head = queue[0];
        const wait = head.notBefore - Date.now();
        if (wait > 0) {
          await sleep(wait);
          continue; // the head may have changed (merged, flushed)
        }
        queue.shift();
        inFlight = head;
        publish();
        try {
          const res = await send(head.method, head.path, head.body);
          inFlight = null;
          backoff = 1000;
          if (!queue.some((q) => q.key === head.key)) head.apply?.(res);
          head.done?.(res);
          publish(queue.length ? 'saving' : undefined);
        } catch (err) {
          inFlight = null;
          if (head.method === 'DELETE' && err instanceof ApiError && err.status === 404) {
            head.done?.(undefined); // already gone (an earlier attempt got through)
          } else if (err instanceof ApiError && err.status === 401) {
            queue.unshift(head);
            paused = true;
            publish('signed-out');
            opts.onSignedOut?.();
          } else if (isTransient(err)) {
            queue.unshift(head);
            publish('offline');
            await sleep(backoff);
            backoff = Math.min(backoff * 2, maxBackoff);
          } else {
            // drop it, and the changes that depended on it
            for (let i = queue.length - 1; i >= 0; i--) if (queue[i].key === head.key) queue.splice(i, 1);
            publish();
            opts.onRejected?.(head, err);
          }
        }
      }
    } finally {
      running = false;
      publish();
    }
  }

  return {
    /** Queue a change. A PATCH merges into a waiting PATCH of the same row. */
    push(op: Op) {
      const last = [...queue].reverse().find((q) => q.key === op.key);
      if (op.method === 'PATCH' && last && last.method === 'PATCH' && last.path === op.path) {
        last.body = { ...last.body, ...op.body };
        last.apply = op.apply ?? last.apply;
        last.done = op.done ?? last.done;
        last.notBefore = Date.now() + debounceMs;
      } else {
        queue.push({ ...op, seq: ++seq, notBefore: op.method === 'PATCH' ? Date.now() + debounceMs : 0 });
      }
      publish();
      void run();
    },
    /** Send what's waiting now (page hidden, before a reload). */
    flush() {
      for (const q of queue) q.notBefore = 0;
      wake?.();
    },
    /** Retry straight away (back online). */
    retry() {
      wake?.();
    },
    /** After signing in again. */
    resume() {
      paused = false;
      publish();
      void run();
    },
    /** Forget everything waiting (signing out, or switching account). */
    clear() {
      queue.length = 0;
      paused = false;
      publish();
    },
    /** Changes not yet confirmed by the server, including the one being sent. */
    get pending() {
      return queue.length + (inFlight ? 1 : 0);
    },
    /** Whether a change to this row is waiting or being sent. */
    isPending(key: string) {
      return inFlight?.key === key || queue.some((q) => q.key === key);
    },
    /** Resolves once everything has been sent. */
    idle() {
      if (!queue.length && !inFlight && !paused) return Promise.resolve();
      return new Promise<void>((r) => idleWaiters.push(r));
    },
  };
}

export type Outbox = ReturnType<typeof createOutbox>;

/** The app's outbox; `configureOutbox` wires its callbacks at start-up. */
let hooks: Pick<OutboxOptions, 'onRejected' | 'onSignedOut'> = {};
export const outbox = createOutbox({
  onRejected: (op, err) => hooks.onRejected?.(op, err),
  onSignedOut: () => hooks.onSignedOut?.(),
});
export const configureOutbox = (h: typeof hooks) => (hooks = h);
