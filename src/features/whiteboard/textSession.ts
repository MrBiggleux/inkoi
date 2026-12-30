import { create } from 'zustand';
import type { ListKind, RichLink } from './richText';

/*
 * Lien entre le texte riche en cours d'écriture (`RichEditor`) et ses commandes, dans la barre de
 * la sélection (`TextTools`) : l'éditeur dit ce qui est actif sous le curseur, la barre lui envoie
 * ses commandes. Un seul texte s'écrit à la fois. À part, pour que la vue du tableau ne soit pas
 * redessinée quand le curseur entre dans un mot en gras.
 */

export type TextMark = 'bold' | 'italic' | 'strike';

export interface TextState {
  bold: boolean;
  italic: boolean;
  strike: boolean;
  list: ListKind | null;
  link: RichLink | null;
}

export interface TextHandle {
  mark: (mark: TextMark) => void;
  list: (list: ListKind) => void;
  /** Pose un lien sur la sélection, le lien ou le mot au curseur ; `title` s'il n'y a rien. */
  link: (link: RichLink | null, title?: string) => void;
  focus: () => void;
}

interface TextTools {
  state: TextState;
  handle: TextHandle | null;
}

export const NO_STATE: TextState = {
  bold: false,
  italic: false,
  strike: false,
  list: null,
  link: null,
};

export const useTextTools = create<TextTools>(() => ({ state: NO_STATE, handle: null }));

/** Là où le focus peut aller sans finir l'écriture : la barre, et les fenêtres qu'elle ouvre. */
export const inTextTools = (target: EventTarget | null) =>
  target instanceof Element && !!target.closest('.wb-bar, .popover, .select-popover');
