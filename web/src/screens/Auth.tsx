import { useEffect, useState } from 'react';
import { Lock, RefreshCw, ServerCrash, Settings2 } from 'lucide-react';
import { PIN_PROBLEM_TEXT, pinProblem } from '@listd/shared/pin';
import type { Problem } from '../api';
import { PinInput } from '../components/PinInput';
import { outbox } from '../outbox';
import { boot, createFirstAccount, signIn, useSession } from '../session';

function Shell({ children, wide }: { children: React.ReactNode; wide?: boolean }) {
  return (
    <div className="auth">
      <div className={`auth__card ${wide ? 'wide' : ''}`}>
        <div className="auth__brand">
          <img src="/icon.svg" alt="" width={28} height={28} />
          listd
        </div>
        {children}
      </div>
    </div>
  );
}

function useCountdown(until?: string) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!until) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [until]);
  if (!until) return null;
  const s = Math.max(0, Math.ceil((Date.parse(until) - now) / 1000));
  return s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : null;
}

/* ------------------------------------------------------------------ sign in */

export function SignInForm({ intro }: { intro?: React.ReactNode }) {
  const [username, setUsername] = useState(() => localStorage.getItem('listd-last-user') ?? '');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const wait = useCountdown(problem?.retryAt as string | undefined);
  const locked = problem?.locked === true;

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (busy || !username.trim() || pin.length !== 6) return;
    setBusy(true);
    const p = await signIn(username.trim(), pin);
    setBusy(false);
    if (!p) {
      localStorage.setItem('listd-last-user', username.trim());
      return;
    }
    setProblem(p);
    setPin('');
  };

  // a 6th digit signs in straight away
  useEffect(() => {
    if (pin.length === 6 && username.trim() && !wait && !locked) void submit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin]);

  return (
    <form className="form auth__form" onSubmit={submit}>
      {intro}
      <label htmlFor="username">Username</label>
      <input
        id="username"
        autoComplete="username"
        autoCapitalize="off"
        spellCheck={false}
        autoFocus={!username}
        value={username}
        onChange={(e) => (setUsername(e.target.value), setProblem(null))}
      />
      <label htmlFor="pin">PIN</label>
      <PinInput id="pin" value={pin} onChange={setPin} autoComplete="current-password" autoFocus={!!username} />
      {problem && (
        <div className={`auth__problem ${locked ? 'locked' : ''}`} role="alert">
          {locked && <Lock size={15} />}
          <span>
            {problem.detail ?? problem.title}
            {wait && (
              <>
                {' '}
                <b>Try again in {wait}.</b>
              </>
            )}
          </span>
        </div>
      )}
      <button className="btn primary" disabled={busy || !!wait || pin.length !== 6 || !username.trim()}>
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
      <p className="muted small auth__note">
        Forgotten your PIN or locked out? On the server, run <code>listd reset-pin &lt;username&gt;</code> or{' '}
        <code>listd unlock &lt;username&gt;</code> in the api container’s console.
      </p>
    </form>
  );
}

export function SignInScreen() {
  return (
    <Shell>
      <SignInForm />
    </Shell>
  );
}

/** Shown over the app when the session ends while it's open; nothing typed is lost. */
export function ReauthOverlay() {
  const reauth = useSession((s) => s.reauth);
  const waiting = outbox.pending;
  if (!reauth) return null;
  return (
    <div className="overlay overlay--center auth-overlay">
      <div className="sheet auth__card">
        <SignInForm
          intro={
            <p className="muted">
              You’ve been signed out on this device.
              {waiting > 0 && ` ${waiting} change${waiting === 1 ? ' is' : 's are'} waiting and will be saved once you’re back in.`}
            </p>
          }
        />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ first-run setup */

export function SetupScreen() {
  const [f, setF] = useState({ code: '', username: '', email: '', displayName: '', pin: '', pin2: '' });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const up = (k: keyof typeof f) => (v: string) => (setF({ ...f, [k]: v }), setProblem(null));
  const pinIssue = f.pin.length === 6 ? pinProblem(f.pin) : null;
  const mismatch = f.pin2.length === 6 && f.pin2 !== f.pin;
  const ready = f.code.trim() && f.username.trim() && f.email.includes('@') && f.pin.length === 6 && !pinIssue && f.pin2 === f.pin;
  const fieldError = (path: string) => problem?.errors?.find((e) => e.path === path)?.message;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    const p = await createFirstAccount({ code: f.code, username: f.username.trim(), email: f.email.trim(), displayName: f.displayName.trim() || undefined, pin: f.pin });
    setBusy(false);
    if (p) setProblem(p);
    else localStorage.setItem('listd-last-user', f.username.trim());
  };

  return (
    <Shell wide>
      <form className="form auth__form" onSubmit={submit}>
        <h1 className="auth__title">Create your account</h1>
        <p className="muted">
          This is a new listd server. The <b>setup code</b> is in the api container’s log (in Portainer: the stack’s api
          container ▸ Logs), on a line that says <code>FIRST-RUN SETUP CODE</code>.
        </p>
        <label htmlFor="code">Setup code</label>
        <input id="code" autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="XXXX-XXXX" value={f.code} onChange={(e) => up('code')(e.target.value)} />
        <label htmlFor="su-username">Username</label>
        <input id="su-username" autoComplete="username" autoCapitalize="off" spellCheck={false} value={f.username} onChange={(e) => up('username')(e.target.value)} />
        {fieldError('username') && <div className="field-error">{fieldError('username')}</div>}
        <label htmlFor="email">Email</label>
        <input id="email" type="email" autoComplete="email" value={f.email} onChange={(e) => up('email')(e.target.value)} />
        <label htmlFor="name">Display name (optional)</label>
        <input id="name" autoComplete="name" placeholder={f.username} value={f.displayName} onChange={(e) => up('displayName')(e.target.value)} />
        <label htmlFor="su-pin">6-digit PIN</label>
        <PinInput id="su-pin" value={f.pin} onChange={up('pin')} autoComplete="new-password" />
        {pinIssue && <div className="field-error">{PIN_PROBLEM_TEXT[pinIssue]}</div>}
        <label htmlFor="su-pin2">PIN again</label>
        <PinInput id="su-pin2" value={f.pin2} onChange={up('pin2')} autoComplete="new-password" />
        {mismatch && <div className="field-error">The PINs don’t match.</div>}
        <p className="muted small">
          Signing in takes your username and this PIN. After 5 wrong tries there’s a 5-minute wait for one last try, then
          sign-in locks until it’s unlocked from the server console.
        </p>
        {problem && (
          <div className="auth__problem" role="alert">
            {problem.detail ?? problem.title}
          </div>
        )}
        <button className="btn primary" disabled={!ready || busy}>
          {busy ? 'Creating…' : 'Create account'}
        </button>
      </form>
    </Shell>
  );
}

/* ------------------------------------------------------------------ server problems */

export function ServerProblem({ kind }: { kind: 'unreachable' | 'needs-config' }) {
  const [busy, setBusy] = useState(false);
  const retry = async () => {
    setBusy(true);
    await boot().catch(() => {});
    setBusy(false);
  };
  return (
    <Shell wide>
      {kind === 'unreachable' ? (
        <>
          <h1 className="auth__title">
            <ServerCrash size={20} /> Can’t reach the server
          </h1>
          <p className="muted">The listd API isn’t answering. If the stack was just started or updated, give it a few seconds. Otherwise check the api container in Portainer.</p>
        </>
      ) : (
        <>
          <h1 className="auth__title">
            <Settings2 size={20} /> The server needs one more setting
          </h1>
          <p className="muted">
            <code>LISTD_SECRET</code> isn’t set. It protects the stored PINs. Generate one with <code>openssl rand -hex 32</code>, add it to the
            stack’s environment variables in Portainer, and redeploy. Keep a copy somewhere safe and never change it.
          </p>
        </>
      )}
      <button className="btn primary" onClick={retry} disabled={busy}>
        <RefreshCw size={15} className={busy ? 'spin' : ''} /> Try again
      </button>
    </Shell>
  );
}

export function Loading() {
  return (
    <div className="auth">
      <img className="auth__loading" src="/icon.svg" alt="Loading" width={40} height={40} />
    </div>
  );
}
