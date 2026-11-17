import { useState, type KeyboardEvent } from 'react';
import { gridMove } from './model';

/**
 * Livre à atteindre au clavier dans une grille : flèches, Origine, Fin, Page précédente et
 * suivante ; un seul livre est dans l'ordre de tabulation (« roving tabindex »).
 */
export function useGridKeys(count: number, columns: number, scrollTo: (index: number) => void) {
  const [focus, setFocus] = useState(0);
  const current = Math.min(focus, Math.max(0, count - 1));
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const root = e.currentTarget;
    // Part du livre qui a le focus : après un tri (épinglé remonté), l'index gardé peut dater.
    const from = Number((e.target as HTMLElement).dataset?.index);
    const index = Number.isInteger(from) ? from : current;
    const next = gridMove(index, e.key, count, columns, { ctrl: e.ctrlKey || e.metaKey });
    if (next === null) return;
    e.preventDefault();
    setFocus(next);
    scrollTo(next);
    // Le livre visé n'existe peut-être pas encore (virtualisation) : focus après le rendu.
    requestAnimationFrame(() => root.querySelector<HTMLElement>(`[data-index="${next}"]`)?.focus());
  };
  return { current, onKeyDown, setFocus };
}
