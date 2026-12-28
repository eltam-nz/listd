/** Thin client for the listd API (see docs/BACKEND.md › API). */
import type { Background } from '@listd/shared/types';

/** /api/health, the one address open to anyone: says only whether listd is up. */
export interface Health {
  status: 'ok' | 'degraded';
}

export interface Me {
  /** username and displayName come from Eltam; listd keeps the timezone and background. */
  user: { id: string; username: string; displayName: string; timezone: string; background?: Background | null };
  workspace: { id: string; name: string; kind: 'personal' | 'shared'; role: 'owner' | 'editor' | 'viewer' };
}

/** An RFC 9457 problem from the API. */
export interface Problem {
  title: string;
  status: number;
  detail?: string;
  errors?: { path: string; message: string }[];
  [extra: string]: unknown;
}

/** The server answered with an error status. */
export class ApiError extends Error {
  constructor(public problem: Problem) {
    super(problem.detail ?? problem.title);
  }
  get status() {
    return this.problem.status;
  }
}

/** The server couldn't be reached (offline, or the API container is restarting). */
export class NetworkError extends Error {}

/**
 * Statuses that mean "try again later", not "this request is wrong": offline, the API
 * restarting, or Eltam not answering (503). A 401 is never one of these: it means signed out.
 */
export const isTransient = (e: unknown) => e instanceof NetworkError || (e instanceof ApiError && [502, 503, 504].includes(e.status));

export async function request<T = unknown>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      signal,
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new NetworkError('Can’t reach the server.');
  }
  const json = res.headers.get('content-type')?.includes('json');
  if (!res.ok) {
    // nginx answers 502/504 with HTML while the API restarts
    const problem: Problem = json ? await res.json() : { title: res.statusText || 'Error', status: res.status };
    throw new ApiError({ ...problem, status: res.status });
  }
  if (res.status === 204 || !json) return undefined as T;
  return (await res.json()) as T;
}

export const api = {
  get: <T>(path: string, signal?: AbortSignal) => request<T>('GET', path, undefined, signal),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body ?? {}),
  patch: <T>(path: string, body: unknown) => request<T>('PATCH', path, body),
  del: (path: string) => request<void>('DELETE', path),
};

export async function getHealth(signal?: AbortSignal): Promise<Health | null> {
  try {
    const res = await fetch('/api/health', { signal, headers: { Accept: 'application/json' } });
    if (!res.headers.get('content-type')?.includes('json')) return null; // e.g. the SPA fallback page
    return (await res.json()) as Health;
  } catch {
    return null;
  }
}

/** The browser's timezone, e.g. "Pacific/Auckland". */
export const browserTimezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
