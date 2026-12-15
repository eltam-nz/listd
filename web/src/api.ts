/** Thin client for the listd API. Grows in milestone B4, when the store moves off localStorage. */

export interface Health {
  status: 'ok' | 'degraded' | 'needs-config';
  version: string;
  setupNeeded?: boolean;
  checks: Record<string, string>;
}

export async function getHealth(signal?: AbortSignal): Promise<Health | null> {
  try {
    const res = await fetch('/api/health', { signal, headers: { Accept: 'application/json' } });
    if (!res.headers.get('content-type')?.includes('json')) return null; // e.g. the SPA fallback page
    return (await res.json()) as Health;
  } catch {
    return null;
  }
}
