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
  return (
    <>
      {/* the backdrop behind everything; on a desktop, the "room" the app window floats in */}
      <div className="backdrop glass-backdrop" />
      {/* an installed iPhone app blurs its top edge unless a solid bar sits there */}
      <div className="top-strip" />
      <Screen status={status} />
    </>
  );
}

function Screen({ status }: { status: ReturnType<typeof useSession.getState>['status'] }) {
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
