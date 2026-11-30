import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { pageEditor, useActiveEditor } from '@/features/editor/activeEditor';
import { tabKey, targetOf } from '@/features/tabs/model';
import { currentTabKey, pageViewStates, useTabs, type PageViewState } from '@/store/tabs';

/** Sélection de texte enregistrée (`TextSelection.toJSON()`). */
interface SavedSelection {
  type?: string;
  anchor?: number;
  head?: number;
}

const pageOf = (key: string) => targetOf(key).pageId;

/**
 * Défilement et sélection de ce que montre un onglet (#292) : notés quand on le quitte, rendus
 * quand on y revient. Seul l'onglet actif est monté ; les autres ne coûtent rien. `currentKey` et
 * `shownKey` sont des clés d'onglet (`tabKey`) : une page, ou une ligne de base ouverte en pleine
 * page (ADR 0021 §4), qui a ainsi sa place à elle, distincte de celle de sa base.
 *
 * Deux chemins, selon que la page se recharge ou non :
 * - d'une page à une autre, l'article est remonté : sa ref de rappel (`restore`) rend la place ;
 * - de la base à l'une de ses lignes, et retour, rien n'est rechargé et l'article reste : un
 *   effet note la place quittée et rend celle de la vue affichée. Le fil d'Ariane ramène ainsi
 *   à la base là où on l'avait laissée, même dans le même onglet.
 *
 * Astuce React : une ref de rappel (`ref={fn}`) est appelée au montage de l'élément. Sur un
 * composant de Motion, elle ne l'est pas de nouveau quand la fonction change : d'où l'effet.
 */
export function usePageViewMemory(currentKey: string | null, shownKey: string | null) {
  const scroller = useRef<HTMLDivElement>(null);
  /*
   * Défilement noté au fil de l'eau. De la base à l'une de ses lignes, le contenu change sous le
   * même conteneur : au moment de noter la place quittée, le navigateur a déjà ramené le
   * défilement dans les limites du nouveau contenu, et `scrollTop` ne dit plus où l'on était.
   */
  const top = useRef(0);
  const onScroll = useCallback(() => {
    if (scroller.current) top.current = scroller.current.scrollTop;
  }, []);
  // Vue affichée en dernier.
  const shown = useRef<string | null>(null);

  /** Note la place de la vue `key` : son défilement, et la sélection de l'éditeur de la page. */
  const note = useCallback((key: string) => {
    // L'éditeur de la page, pas celui d'une fiche ouverte par-dessus.
    const editor = pageEditor();
    pageViewStates.set(key, {
      scroll: top.current,
      selection: editor && !editor.isDestroyed ? editor.state.selection.toJSON() : undefined,
    });
  }, []);

  /**
   * Rend la place notée pour la vue `key`. `now` : son contenu est déjà là (une ligne et sa base),
   * le défilement se pose tout de suite, et l'éditeur encore déclaré est celui que l'on quitte.
   */
  const give = useCallback((key: string, saved: PageViewState, now: boolean) => {
    // Une seule fois : un rechargement de la page (revision) ne la ramène pas en arrière.
    pageViewStates.delete(key);
    top.current = saved.scroll;
    const scroll = () => {
      // Seulement tant que cette vue est affichée : l'utilisateur a pu repartir entre-temps.
      if (scroller.current && shown.current === key) scroller.current.scrollTop = saved.scroll;
    };
    if (now) scroll();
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
    if (!now && apply()) return;
    const stop = useActiveEditor.subscribe(() => apply() && stop());
    window.setTimeout(() => {
      stop();
      window.clearTimeout(late);
    }, 3000);
  }, []);

  // Quitter une page (autre onglet, autre page) : sa place est notée si elle reste en onglet.
  useEffect(() => {
    if (!currentKey) return;
    const el = scroller.current;
    return () => {
      // La vue suivante est déjà l'adresse courante. De la base à l'une de ses lignes, ou
      // l'inverse : la place a été notée au changement de vue (effet plus bas), rien à faire.
      const next = currentTabKey();
      if (next && pageOf(next) === pageOf(currentKey)) return;
      const tabs = useTabs.getState().tabs;
      const inTabs = (key: string) => tabs.some((t) => tabKey(t) === key);
      // La base est quittée : ce qui était gardé pour elle et ses lignes, sans onglet, s'efface.
      for (const key of [...pageViewStates.keys()])
        if (pageOf(key) === pageOf(currentKey) && !inTabs(key)) pageViewStates.delete(key);
      if (el && inTabs(currentKey)) note(currentKey);
    };
  }, [currentKey, note]);

  // De la base à l'une de ses lignes, et retour, sous le même article.
  useLayoutEffect(() => {
    const previous = shown.current;
    if (!shownKey || !previous || previous === shownKey) return;
    // Une autre page : son article est remonté, `restore` s'en charge.
    if (pageOf(previous) !== pageOf(shownKey)) return;
    // La place de la vue quittée, notée tant que le défilement et l'éditeur sont encore les
    // siens : celle de la base toujours (on y revient par le fil d'Ariane), celle d'une ligne
    // si un onglet la garde, comme pour une page.
    const tabs = useTabs.getState().tabs;
    if (!targetOf(previous).rowId || tabs.some((t) => tabKey(t) === previous)) note(previous);
    else pageViewStates.delete(previous);
    shown.current = shownKey;
    const saved = pageViewStates.get(shownKey);
    if (saved) give(shownKey, saved, true);
    else if (scroller.current) {
      // Le conteneur a gardé le défilement de la vue quittée : la nouvelle commence en haut.
      scroller.current.scrollTop = 0;
      top.current = 0;
    }
  }, [shownKey, note, give]);

  // Revenir sur une page : défilement rendu à son article, sélection à son éditeur.
  const restore = useCallback(
    (article: HTMLElement | null) => {
      if (!article || !shownKey) return;
      shown.current = shownKey;
      // Page réellement affichée (la suivante se charge encore pendant que l'ancienne sort).
      const saved = pageViewStates.get(shownKey);
      if (saved) give(shownKey, saved, false);
    },
    [shownKey, give],
  );

  return { scroller, restore, onScroll };
}
