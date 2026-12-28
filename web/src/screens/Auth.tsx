import { useEffect, useState } from 'react';
import { ListChecks, RefreshCw, ServerCrash } from 'lucide-react';
import { PinInput } from '../components/PinInput';
import { outbox } from '../outbox';
import { boot, signIn, useSession, type SignInResult } from '../session';

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="auth">
      <div className="auth__card wide">
        <div className="auth__brand">
          <ListChecks size={28} aria-hidden />
          listd
        </div>
        {children}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ sign in again, over the app */

/**
 * Signing in starts on Eltam's own page (/eltam/sign-in). This box is only for a session that
 * ends while the app is open: leaving the page would lose the changes still waiting to be sent,
 * so it signs in here, through the same address, and carries on.
 *
 * Eltam's message is shown exactly as it comes (it reads the same for real and made-up
 * usernames), and the PIN is cleared after every try.
 */
function SignInAgain({ intro }: { intro: React.ReactNode }) {
  const known = useSession((s) => s.me?.user.username) ?? '';
  const [username, setUsername] = useState(known);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SignInResult | null>(null);

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    setBusy(true);
    const r = await signIn(username.trim(), pin);
    setBusy(false);
    setPin('');
    setResult(r);
  };

  // a 6th digit signs in straight away
  useEffect(() => {
    if (pin.length === 6 && username.trim()) void submit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin]);

  if (result?.ok && result.others) {
    return (
      <div className="form auth__form">
        <p className="auth__problem locked" role="status">
          {result.others === 1 ? '1 wrong PIN was' : `${result.others} wrong PINs were`} entered from somewhere else before you signed in. If that
          wasn’t you, change your username or PIN in Eltam.
        </p>
        <button className="btn primary" onClick={() => void result.carryOn()}>
          Continue
        </button>
      </div>
    );
  }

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
        onChange={(e) => setUsername(e.target.value)}
      />
      <label htmlFor="pin">PIN</label>
      <PinInput id="pin" value={pin} onChange={setPin} autoComplete="current-password" autoFocus={!!username} />
      {result && !result.ok && (
        <div className="auth__problem" role="alert">
          {result.message}
        </div>
      )}
      <button className="btn primary">{busy ? 'Signing in…' : 'Sign in'}</button>
    </form>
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
        <SignInAgain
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

/* ------------------------------------------------------------------ server problems */

export function ServerProblem() {
  const [busy, setBusy] = useState(false);
  const retry = async () => {
    setBusy(true);
    await boot().catch(() => {});
    setBusy(false);
  };
  return (
    <Shell>
      <h1 className="auth__title">
        <ServerCrash size={20} /> Can’t reach the server
      </h1>
      <p className="muted">
        listd or Eltam isn’t answering. If the stack was just started or updated, give it a few seconds. Otherwise check the listd and Eltam
        containers in Portainer.
      </p>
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
