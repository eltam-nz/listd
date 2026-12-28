import { useEffect } from 'react';
import App from './App';
import { Loading, ReauthOverlay, ServerProblem, SetupScreen, SignInScreen } from './screens/Auth';
import { boot, useSession } from './session';

/** Picks the screen: a server problem, first-run setup, sign in, or the app. */
export default function Root() {
  const status = useSession((s) => s.status);
  useEffect(() => {
    boot().catch((e) => {
      console.error(e);
      useSession.setState({ status: 'unreachable' });
    });
  }, []);
  switch (status) {
    case 'loading':
      return <Loading />;
    case 'unreachable':
    case 'needs-config':
      return <ServerProblem kind={status} />;
    case 'setup':
      return <SetupScreen />;
    case 'signin':
      return <SignInScreen />;
    default:
      return (
        <>
          <App />
          <ReauthOverlay />
        </>
      );
  }
}
