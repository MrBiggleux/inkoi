import { useCallback, useEffect, useRef } from 'react';
import { useActiveEditor } from '@/features/editor/activeEditor';
import { pageViewStates, useTabs } from '@/store/tabs';

/** Sélection de texte enregistrée (`TextSelection.toJSON()`). */
interface SavedSelection {
  type?: string;
  anchor?: number;
  head?: number;
}

/**
 * Défilement et sélection d'une page ouverte en onglet (#292) : notés quand on la quitte,
 * rendus quand on y revient. Seule la page active est montée ; les autres ne coûtent rien.
 *
 * Astuce React : une ref de rappel (`ref={fn}`) est appelée au montage de l'élément ; avec
 * `useCallback` dépendant de l'identifiant, elle ne l'est qu'une fois par page affichée.
 */
export function usePageViewMemory(currentId: string | null, shownId: string | null) {
  const scroller = useRef<HTMLDivElement>(null);

  // Quitter une page (autre onglet, autre page) : sa place est notée si elle reste en onglet.
  useEffect(() => {
    if (!currentId) return;
    const el = scroller.current;
    return () => {
      if (!el || !useTabs.getState().tabs.some((t) => t.pageId === currentId)) {
        pageViewStates.delete(currentId);
        return;
      }
      const editor = useActiveEditor.getState().editor;
      pageViewStates.set(currentId, {
        scroll: el.scrollTop,
        selection: editor && !editor.isDestroyed ? editor.state.selection.toJSON() : undefined,
      });
    };
  }, [currentId]);

  // Revenir sur la page : défilement rendu à son article, sélection à son éditeur.
  const restore = useCallback(
    (article: HTMLElement | null) => {
      // Page réellement affichée (la suivante se charge encore pendant que l'ancienne sort).
      const saved = shownId ? pageViewStates.get(shownId) : undefined;
      if (!article || !saved || !shownId) return;
      // Une seule fois : un rechargement de la page (revision) ne la ramène pas en arrière.
      pageViewStates.delete(shownId);
      const scroll = () => {
        if (scroller.current) scroller.current.scrollTop = saved.scroll;
      };
      requestAnimationFrame(scroll);
      // Contenu chargé à la demande (éditeur, base) : la hauteur arrive un peu après.
      const late = window.setTimeout(scroll, 180);
      const selection = saved.selection as SavedSelection | undefined;
      if (selection?.type !== 'text' || selection.anchor === undefined) return;
      const apply = () => {
        const editor = useActiveEditor.getState().editor;
        if (!editor || editor.isDestroyed) return false;
        editor.commands.setTextSelection({ from: selection.anchor!, to: selection.head! });
        scroll();
        return true;
      };
      if (apply()) return;
      const stop = useActiveEditor.subscribe(() => apply() && stop());
      window.setTimeout(() => {
        stop();
        window.clearTimeout(late);
      }, 3000);
    },
    [shownId],
  );

  return { scroller, restore };
}
