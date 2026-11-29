import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { startAppearance } from './app/firstPaint';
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
} else {
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
