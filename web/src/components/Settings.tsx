import { useEffect, useState } from 'react';
import { formatDistanceToNowStrict } from 'date-fns';
import { LogOut, Monitor, X } from 'lucide-react';
import { PIN_PROBLEM_TEXT, pinProblem } from '@listd/shared/pin';
import { api, ApiError, type Me } from '../api';
import { signOut, updateMe, useSession } from '../session';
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
        <ChangePin />
        <Devices />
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
