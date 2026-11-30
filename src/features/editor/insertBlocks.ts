import { Extension, type Editor } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import { insertTable } from './blocks';
import { slashItems } from './slashCommands';

/**
 * Insertion depuis le panneau « Insérer » (#316) : d'un clic ou avec Entrée au curseur, ou en
 * glissant un élément entre deux blocs. Chaque élément est une commande du menu « / », lancée dans
 * une ligne vide préparée pour lui (le bloc courant n'est jamais transformé).
 */

/** Type des données glissées depuis le panneau. */
export const INSERT_MIME = 'application/x-inkoi-insert';

/**
 * Ligne vide où insérer : à la position `at` (entre deux blocs de premier niveau), sinon la ligne
 * vide du curseur, sinon une nouvelle ligne après le bloc du curseur. Rend sa position.
 */
export function prepareSlot(editor: Editor, at?: number): number {
  const { state } = editor;
  if (at === undefined) {
    const { $from } = state.selection;
    const block = $from.parent;
    if (block.type.name === 'paragraph' && block.content.size === 0) return $from.pos;
    at = $from.depth > 0 ? $from.after(1) : state.selection.from;
  }
  editor
    .chain()
    .insertContentAt(at, { type: 'paragraph' })
    .setTextSelection(at + 1)
    .run();
  return at + 1;
}

/** Lance la commande `key` du menu « / » dans une ligne vide (`at` : position de dépôt). */
export function insertById(editor: Editor, key: string, at?: number) {
  const item = slashItems().find((i) => i.key === key);
  if (!item || !editor.isEditable) return;
  // Élément en ligne (note de bas de page) : au curseur, sauf s'il est déposé entre deux blocs.
  if (item.inline && at === undefined) {
    const { from, to } = editor.state.selection;
    return item.run(editor, { from, to }, 'panel');
  }
  const pos = prepareSlot(editor, at);
  item.run(editor, { from: pos, to: pos }, 'panel');
}

/** Tableau de la taille choisie dans la grille, dans une ligne vide. */
export function insertTableSized(editor: Editor, rows: number, cols: number) {
  if (!editor.isEditable) return;
  prepareSlot(editor);
  insertTable(editor, rows, cols);
}

/**
 * Position de dépôt entre deux blocs de premier niveau, d'après le pointeur : avant le bloc
 * survolé s'il est dans sa moitié haute, après sinon.
 */
function dropBoundary(editor: Editor, x: number, y: number): number | null {
  const { view } = editor;
  const hit = view.posAtCoords({ left: x, top: y });
  if (!hit) return null;
  const $pos = view.state.doc.resolve(hit.pos);
  if ($pos.depth === 0) return hit.pos;
  const before = $pos.before(1);
  const dom = view.nodeDOM(before);
  const rect = dom instanceof HTMLElement ? dom.getBoundingClientRect() : null;
  return rect && y < rect.top + rect.height / 2 ? before : $pos.after(1);
}

/** Dépôt d'un élément du panneau dans le document. */
export const InsertDrop = Extension.create({
  name: 'insertDrop',
  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin({
        props: {
          handleDrop: (_view, event) => {
            const key = event.dataTransfer?.getData(INSERT_MIME);
            if (!key) return false;
            event.preventDefault();
            const at = dropBoundary(editor, event.clientX, event.clientY);
            if (at === null) return true;
            editor.commands.focus();
            insertById(editor, key, at);
            return true;
          },
        },
      }),
    ];
  },
});
