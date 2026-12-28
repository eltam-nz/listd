import { useEffect, useRef, useState } from 'react';
import { formatDistanceToNowStrict } from 'date-fns';
import { Check, Download, LogOut, Monitor, Upload, X } from 'lucide-react';
import { BACKGROUNDS, type Background } from '@listd/shared/types';
import { applyBackground, BACKGROUND_LABEL, currentBackground } from '../lib/theme';
import type { ImportResult } from '@listd/shared/api';
import { describeImport } from '../lib/describe';
import { PIN_PROBLEM_TEXT, pinProblem } from '@listd/shared/pin';
import { api, ApiError, NetworkError, type Me } from '../api';
import { signOut, sync, updateMe, useSession } from '../session';
import { useUI } from '../ui';
import { PinInput } from './PinInput';

interface SessionRow {
  id: string;
  deviceName: string;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
}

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
        <ChangePin />
        <Devices />
        <YourData />
        <button className="btn" onClick={() => (close(), void signOut())}>
          <LogOut size={15} /> Sign out
        </button>
      </aside>
    </div>
  );
}

function Account({ me }: { me: Me }) {
  const [displayName, setName] = useState(me.user.displayName);
  const [email, setEmail] = useState(me.user.email);
  const [msg, setMsg] = useState<string | null>(null);
  const save = async (patch: { displayName?: string; email?: string }) => {
    if ((patch.displayName ?? me.user.displayName) === me.user.displayName && (patch.email ?? me.user.email) === me.user.email) return;
    try {
      updateMe(await api.patch<Me>('/api/me', patch));
      setMsg('Saved.');
    } catch (e) {
      setMsg(e instanceof ApiError ? (e.problem.detail ?? e.problem.title) : 'Can’t reach the server.');
    }
  };
  return (
    <section className="form">
      <label>Username</label>
      <div>{me.user.username}</div>
      <label htmlFor="s-name">Display name</label>
      <input id="s-name" value={displayName} onChange={(e) => (setName(e.target.value), setMsg(null))} onBlur={() => displayName.trim() && save({ displayName: displayName.trim() })} />
      <label htmlFor="s-email">Email</label>
      <input id="s-email" type="email" value={email} onChange={(e) => (setEmail(e.target.value), setMsg(null))} onBlur={() => email.includes('@') && save({ email: email.trim() })} />
      <label>Timezone</label>
      <div className="muted">{me.user.timezone} · taken from this browser</div>
      {msg && <div className="muted small">{msg}</div>}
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

function ChangePin() {
  const [f, setF] = useState({ current: '', next: '', again: '' });
  const [msg, setMsg] = useState<{ text: string; ok?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const issue = f.next.length === 6 ? pinProblem(f.next) : null;
  const ready = f.current.length === 6 && f.next.length === 6 && !issue && f.again === f.next;
  const up = (k: keyof typeof f) => (v: string) => (setF({ ...f, [k]: v }), setMsg(null));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    try {
      const r = await api.post<{ otherSessionsSignedOut: number }>('/api/me/pin', { currentPin: f.current, newPin: f.next });
      const n = r.otherSessionsSignedOut;
      setMsg({ ok: true, text: `PIN changed.${n ? ` ${n} other device${n === 1 ? ' was' : 's were'} signed out.` : ''}` });
      setF({ current: '', next: '', again: '' });
    } catch (err) {
      setMsg({ text: err instanceof ApiError ? (err.problem.detail ?? err.problem.title) : 'Can’t reach the server.' });
    }
    setBusy(false);
  };
  return (
    <form className="form" onSubmit={submit}>
      <h3>Change PIN</h3>
      <label htmlFor="p-cur">Current PIN</label>
      <PinInput id="p-cur" value={f.current} onChange={up('current')} autoComplete="current-password" />
      <label htmlFor="p-new">New PIN</label>
      <PinInput id="p-new" value={f.next} onChange={up('next')} autoComplete="new-password" />
      {issue && <div className="field-error">{PIN_PROBLEM_TEXT[issue]}</div>}
      <label htmlFor="p-again">New PIN again</label>
      <PinInput id="p-again" value={f.again} onChange={up('again')} autoComplete="new-password" />
      {f.again.length === 6 && f.again !== f.next && <div className="field-error">The PINs don’t match.</div>}
      {msg && <div className={msg.ok ? 'muted small' : 'field-error'}>{msg.text}</div>}
      <button className="btn" disabled={!ready || busy}>
        Change PIN
      </button>
      <p className="muted small">Other devices are signed out. A wrong current PIN counts towards the sign-in lockout.</p>
    </form>
  );
}

function Devices() {
  const [rows, setRows] = useState<SessionRow[] | null>(null);
  const load = () =>
    api
      .get<SessionRow[]>('/api/me/sessions')
      .then(setRows)
      .catch(() => setRows([]));
  useEffect(() => void load(), []);
  const revoke = async (id: string) => {
    await api.del(`/api/me/sessions/${id}`).catch(() => {});
    void load();
  };
  return (
    <section className="form">
      <h3>Signed-in devices</h3>
      {!rows && <div className="muted small">Loading…</div>}
      {rows?.map((s) => (
        <div key={s.id} className="device">
          <Monitor size={16} className="muted" />
          <div className="device__text">
            <div>
              {s.deviceName} {s.current && <span className="badge">this device</span>}
            </div>
            <div className="muted small">Last used {formatDistanceToNowStrict(new Date(s.lastSeenAt))} ago</div>
          </div>
          {!s.current && (
            <button className="link" onClick={() => revoke(s.id)}>
              Sign out
            </button>
          )}
        </div>
      ))}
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
