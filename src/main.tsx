import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { startAppearance } from './app/firstPaint';
import { isDemo } from './lib/platform';
import './styles/themes.css';
import './styles/base.css';
import './styles/shell.css';

// Avant le premier rendu : la première image porte déjà le thème du profil, dans la fenêtre
// principale comme dans celle de la note rapide.
startAppearance();

const root = createRoot(document.getElementById('root')!);

// Fenêtre de la note rapide (#298) : la même page, sans la coque, chargée à part.
if (window.location.hash === '#quick-note') {
  void import('./features/quicknote/QuickNoteWindow').then(({ default: QuickNoteWindow }) =>
    root.render(
      <StrictMode>
        <QuickNoteWindow />
      </StrictMode>,
    ),
  );
} else if (isDemo && window.location.hash.startsWith('#whiteboard-prototype')) {
  // Prototype mesuré du tableau blanc (#618, ADR 0023 § 2) : moteur de démonstration seulement,
  // jamais chargé par l'application de bureau.
  const PrototypeWindow = lazy(() => import('./features/whiteboard/prototype/PrototypeWindow'));
  root.render(
    <StrictMode>
      <Suspense>
        <PrototypeWindow />
      </Suspense>
    </StrictMode>,
  );
} else {
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
