import { useEffect } from 'react';
import App from './App';
import { Loading, ReauthOverlay, ServerProblem } from './screens/Auth';
import { boot, useSession } from './session';

/** Picks the screen: a server problem, the app, or nothing while Eltam's sign-in page loads. */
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
    case 'unreachable':
      return <ServerProblem />;
    case 'loading':
    case 'signin': // on the way to Eltam's sign-in page
      return <Loading />;
    default:
      return (
        <>
          <App />
          <ReauthOverlay />
        </>
      );
  }
}
