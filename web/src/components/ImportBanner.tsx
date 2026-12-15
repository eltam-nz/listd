import { useState } from 'react';
import { Download } from 'lucide-react';
import { dismissLegacy, importLegacy, useLegacy } from '../legacy';
import { refresh } from '../session';

/** Offers, once, to copy the prototype's browser data into the account. */
export function ImportBanner() {
  const { data, offer, dismissed, progress, result } = useLegacy();
  const [error, setError] = useState<string | null>(null);

  if (result)
    return (
      <div className="banner">
        <Download size={18} />
        <div className="banner__text">
          Imported {result.imported} item{result.imported === 1 ? '' : 's'} from this browser.
          {result.failed.length > 0 && (
            <details>
              <summary>{result.failed.length} couldn’t be imported</summary>
              <ul>
                {result.failed.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            </details>
          )}
        </div>
        <button className="link" onClick={() => useLegacy.setState({ result: null })}>
          Close
        </button>
      </div>
    );
  if (!data || (dismissed && !offer)) return null;

  const n = { groups: data.groups.length, tasks: data.tasks.length, lists: data.lists.length, events: data.events.length };
  const run = async () => {
    setError(null);
    try {
      await importLegacy();
      await refresh();
    } catch {
      setError('Lost the connection part-way. Try again to carry on where it stopped.');
    }
  };
  return (
    <div className="banner">
      <Download size={18} />
      <div className="banner__text">
        <b>This browser has data from the listd prototype</b>: {n.tasks} tasks, {n.lists} lists, {n.events} events and {n.groups} groups.
        Copy it into your account? (If you never changed the demo data, you probably don’t want it.)
        {progress && (
          <div className="progress banner__progress">
            <span style={{ width: `${(progress.done / Math.max(progress.total, 1)) * 100}%` }} />
          </div>
        )}
        {error && <div className="field-error">{error}</div>}
      </div>
      <div className="banner__actions">
        <button className="btn primary sm" onClick={run} disabled={!!progress}>
          {progress ? `Importing ${progress.done}/${progress.total}…` : 'Import'}
        </button>
        {!progress && (
          <button className="link" onClick={dismissLegacy}>
            Not now
          </button>
        )}
      </div>
    </div>
  );
}
