import { Extension, type Editor } from '@tiptap/core';
import { NodeSelection } from '@tiptap/pm/state';

/**
 * « Mettre en couverture » sur une image du document : l'éditeur ne sait pas ce qu'est une
 * couverture, celui qui l'héberge le lui dit. Le contenu d'une ligne de base ajoute cette
 * extension (`RowContentEditor`) ; un éditeur qui ne l'a pas ne propose pas l'action.
 *
 * Les options sont lues à la création de l'éditeur : elles doivent rester les mêmes ensuite
 * (`useRowImageMove`, qui lit le reste par des refs).
 */
export interface ImageCoverOptions {
  /** Met l'image du bloc en `pos` en couverture ; `null` : action absente. */
  toCover: ((editor: Editor, pos: number) => void) | null;
  /**
   * L'éditeur créé (`alive`), puis détruit : l'hôte le retrouve pour le geste inverse (« Déplacer
   * dans le contenu », depuis la couverture).
   */
  onEditor?: (editor: Editor, alive: boolean) => void;
}

export const ImageCover = Extension.create<ImageCoverOptions>({
  name: 'imageCover',

  addOptions() {
    return { toCover: null, onEditor: undefined };
  },

  // Avant les raccourcis des listes (Tab y décale l'élément) : une image sélectionnée garde Tab.
  priority: 1000,

  /*
   * Clavier : l'image sélectionnée (flèches), Tab donne le focus à **son** bouton « Mettre en
   * couverture », puis Entrée. Sans cela, Tab irait au premier élément du document qui prend le
   * focus (le bouton d'une autre image, une case à cocher), et Entrée déplacerait une autre image.
   */
  addKeyboardShortcuts() {
    return {
      Tab: ({ editor }) => {
        const { selection } = editor.state;
        if (!(selection instanceof NodeSelection) || selection.node.type.name !== 'image')
          return false;
        const dom = editor.view.nodeDOM(selection.from);
        const button =
          dom instanceof HTMLElement
            ? dom.querySelector<HTMLElement>('.image-actions button')
            : null;
        if (!button || !this.options.toCover || !editor.isEditable) return false;
        // Après l'évènement : dans un tableau, l'éditeur reprend le focus à la fin de son
        // traitement de la touche, et le bouton le perdrait aussitôt.
        setTimeout(() => button.isConnected && button.focus());
        return true;
      },
    };
  },

  onCreate() {
    this.options.onEditor?.(this.editor, true);
  },

  onDestroy() {
    this.options.onEditor?.(this.editor, false);
  },
});

/** L'action « Mettre en couverture » de cet éditeur, liée au bloc en `pos` ; `null` sans hôte. */
export function imageCoverAction(editor: Editor): ((pos: number) => void) | null {
  const extension = editor.extensionManager.extensions.find((e) => e.name === ImageCover.name);
  const toCover = (extension?.options as ImageCoverOptions | undefined)?.toCover;
  return toCover ? (pos) => toCover(editor, pos) : null;
}
