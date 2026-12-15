import { useEffect, useState } from 'react';
import { CloudOff, RefreshCw } from 'lucide-react';
import { outbox, useOutbox } from '../outbox';

/** Shows when changes are waiting: "Saving…" (only if it takes a moment) or "Offline". */
export function SyncBadge() {
  const { state, pending } = useOutbox();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (state !== 'saving') return setSlow(false);
    const t = setTimeout(() => setSlow(true), 1200);
    return () => clearTimeout(t);
  }, [state]);

  if (state === 'offline')
    return (
      <button className="sync-badge offline" onClick={() => outbox.retry()} title="Can’t reach the server. Changes are kept and sent when it’s back. Tap to retry now.">
        <CloudOff size={14} /> Offline · {pending} waiting
      </button>
    );
  if (state === 'saving' && slow)
    return (
      <span className="sync-badge" title={`${pending} change${pending === 1 ? '' : 's'} being saved`}>
        <RefreshCw size={13} className="spin" /> Saving…
      </span>
    );
  return null;
}
