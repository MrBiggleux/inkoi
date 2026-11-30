import { act } from 'react';
import { createRoot } from 'react-dom/client';

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * Monte un crochet seul, pour un test de magasin qui a besoin d'un composant monté (une saisie
 * déclarée en attente, par exemple). Rend la fonction qui le démonte.
 */
export function renderHook(useHook: () => void): () => void {
  function Probe() {
    useHook();
    return null;
  }
  const root = createRoot(document.createElement('div'));
  act(() => root.render(<Probe />));
  return () => act(() => root.unmount());
}
