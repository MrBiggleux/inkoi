import { Extension, type Editor } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import { dropTarget } from './blockDrag';
import { insertTable } from './blocks';
import { openSlot, slotAfterSelection, type Slot } from './nesting';
import { slashItems } from './slashCommands';

/**
 * Insertion depuis le panneau « Insérer » (#316) : d'un clic ou avec Entrée au curseur, ou en
 * glissant un élément entre deux blocs. Chaque élément est une commande du menu « / », lancée dans
 * une ligne vide préparée pour lui (le bloc courant n'est jamais transformé), dans le conteneur du
 * curseur : encadré, bloc dépliant, citation, élément de liste, colonne, cellule (`nesting.ts`).
 */

/** Type des données glissées depuis le panneau. */
export const INSERT_MIME = 'application/x-inkoi-insert';

/**
 * Ligne vide où insérer : à la position `at` (entre deux blocs, à toute profondeur), sinon la
 * ligne vide du curseur, sinon une nouvelle ligne juste après le bloc du curseur, dans son
 * conteneur. Depuis le titre d'un bloc dépliant : au début de son contenu, qui s'ouvre. Rend sa
 * position.
 */
export function prepareSlot(editor: Editor, at?: number): number {
  const { state } = editor;
  let slot: Slot = { pos: at ?? 0, open: null };
  if (at === undefined) {
    const { $from } = state.selection;
    const block = $from.parent;
    if (block.type.name === 'paragraph' && block.content.size === 0) return $from.pos;
    slot = slotAfterSelection(state);
  }
  editor
    .chain()
    .insertContentAt(slot.pos, { type: 'paragraph' })
    .command(({ tr }) => (openSlot(tr, slot), true))
    .setTextSelection(slot.pos + 1)
    .run();
  return slot.pos + 1;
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
 * Position de dépôt entre deux blocs, d'après le pointeur : avant le bloc survolé s'il est dans sa
 * moitié haute, après sinon, dans le conteneur de ce bloc (`dropTarget`, comme un bloc déplacé par
 * sa poignée). Sur un élément de liste : dans l'élément du dessus, ou avant la liste.
 */
function dropBoundary(editor: Editor, x: number, y: number): number | null {
  const { view } = editor;
  // Un bloc qui ne peut pas devenir un élément de liste : la ligne vide ira dans l'élément.
  const probe = view.state.schema.nodes.horizontalRule?.create();
  const target = probe && dropTarget(view, x, y, probe, null);
  if (target) return target.pos;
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
