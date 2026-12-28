import { useRef, useState } from 'react';
import { Check, Download, LogOut, Upload, X } from 'lucide-react';
import { BACKGROUNDS, type Background } from '@listd/shared/types';
import { applyBackground, BACKGROUND_LABEL, currentBackground } from '../lib/theme';
import type { ImportResult } from '@listd/shared/api';
import { describeImport } from '../lib/describe';
import { api, ApiError, NetworkError, type Me } from '../api';
import { signOut, sync, updateMe, useSession } from '../session';
import { useUI } from '../ui';

export function SettingsSheet() {
  const open = useUI((s) => s.settings);
  const setOpen = useUI((s) => s.setSettings);
  const me = useSession((s) => s.me);
  if (!open || !me) return null;
  const close = () => setOpen(false);
  return (
    <div className="overlay overlay--side" onMouseDown={(e) => e.target === e.currentTarget && close()} onKeyDown={(e) => e.key === 'Escape' && close()}>
      <aside className="sheet detail settings">
        <button className="icon-btn detail__close" onClick={close} aria-label="Close">
          <X size={18} />
        </button>
        <h2>Settings</h2>
        <Account me={me} />
        <Appearance />
        <YourData />
        <button className="btn" onClick={() => (close(), void signOut())}>
          <LogOut size={15} /> Sign out
        </button>
      </aside>
    </div>
  );
}

function Account({ me }: { me: Me }) {
  return (
    <section className="form">
      <label>Name</label>
      <div>{me.user.displayName}</div>
      <label>Username</label>
      <div>{me.user.username}</div>
      <label>Timezone</label>
      <div className="muted">{me.user.timezone} · taken from this browser</div>
      <p className="muted small">Your name, username, PIN and signed-in devices are managed in Eltam.</p>
    </section>
  );
}

/** The backdrop: shown at once, kept on this device and on the account. */
function Appearance() {
  const [bg, setBg] = useState(currentBackground);
  const pick = (next: Background) => {
    setBg(next);
    applyBackground(next);
    api.patch<Me>('/api/me', { background: next }).then(updateMe, () => {
      /* offline: this device keeps it, and the account catches up on the next change */
    });
  };
  return (
    <section>
      <h3>Background</h3>
      <div className="swatches" role="group" aria-label="Background">
        {BACKGROUNDS.map((b) => (
          <button key={b} className="swatch glass-backdrop" data-background={b} aria-pressed={b === bg} onClick={() => pick(b)}>
            {b === bg && <Check size={18} aria-hidden />}
            <span>{BACKGROUND_LABEL[b]}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

function YourData() {
  const [msg, setMsg] = useState<{ text: string; ok?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const importFile = async (f: File) => {
    setBusy(true);
    setMsg(null);
    try {
      let json: unknown;
      try {
        json = JSON.parse(await f.text());
      } catch {
        throw new Error('That file isn’t a listd export (it isn’t JSON).');
      }
      const r = await api.post<ImportResult>('/api/import', json);
      setMsg({ ok: true, text: describeImport(r) });
      void sync();
    } catch (e) {
      setMsg({ text: e instanceof ApiError ? (e.problem.detail ?? e.problem.title) : e instanceof NetworkError || !(e instanceof Error) ? 'Can’t reach the server.' : e.message });
    }
    setBusy(false);
    if (file.current) file.current.value = '';
  };
  return (
    <section className="form">
      <h3>Your data</h3>
      <p className="muted small">Export saves everything as a file. Importing an export adds what isn’t here yet; nothing here is changed or deleted.</p>
      <div className="row-btns">
        <a className="btn sm" href="/api/export" download>
          <Download size={15} /> Export
        </a>
        <button className="btn sm" disabled={busy} onClick={() => file.current?.click()}>
          <Upload size={15} /> {busy ? 'Importing…' : 'Import a file…'}
        </button>
        <input ref={file} type="file" accept="application/json,.json" hidden onChange={(e) => e.target.files?.[0] && void importFile(e.target.files[0])} />
      </div>
      {msg && <div className={msg.ok ? 'muted small' : 'field-error'}>{msg.text}</div>}
      <p className="muted small">
        The server also keeps a backup of everything each night. To list or restore them, run <code>listd backups</code> in the api container’s console.
      </p>
    </section>
  );
}
