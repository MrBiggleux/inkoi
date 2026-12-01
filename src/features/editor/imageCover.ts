import { Extension, type Editor } from '@tiptap/core';

/**
 * « Mettre en couverture » sur une image du document : l'éditeur ne sait pas ce qu'est une
 * couverture, celui qui l'héberge le lui dit. Une page (`DocumentEditor`) et le contenu d'une
 * ligne de base (`RowContentEditor`) ajoutent cette extension ; un éditeur qui ne l'a pas ne
 * propose pas l'entrée dans le menu de l'image (`imageMenu.tsx`).
 *
 * Le clavier d'une image sélectionnée (Tab vers son bouton, touche Menu) vaut pour tout éditeur :
 * il est dans `media.tsx` (`ImageKeys`).
 *
 * Les options sont lues à la création de l'éditeur : elles doivent rester les mêmes ensuite
 * (`useRowImageMove`, `usePageImageMove`, qui lisent le reste par des refs).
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
