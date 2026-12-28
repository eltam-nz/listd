import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import Root from './Root';
import '@fontsource-variable/nunito/wght.css';
import './styles.css';
import './lib/theme';

// iOS ignores the viewport's user-scalable=no in Safari and sometimes on the home screen
// too; blocking its pinch gesture keeps the app at its own size. (Text boxes are 16px on
// touch screens, so tapping one doesn't zoom either; see styles.css.)
for (const type of ['gesturestart', 'gesturechange']) {
  document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
