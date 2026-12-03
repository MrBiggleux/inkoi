import { Extension } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Selection, TextSelection, type EditorState } from '@tiptap/pm/state';
import { removeBlock } from './blockDrag';
import { blockDepth, ITEM_TYPES, openSlot } from './nesting';

/**
 * Entrer dans un conteneur et en sortir au clavier, comme dans Notion :
 *
 * - **Tab** : le bloc du curseur entre à la fin du conteneur qui le précède (bloc dépliant, qui
 *   s'ouvre ; encadré ; citation ; dernier élément d'une liste) ;
 * - **Maj + Tab** : il sort de son encadré, de son bloc dépliant ou de sa citation, et se pose
 *   juste après.
 *
 * Seul le bloc de texte où se trouve le curseur se déplace, sélection vide. Tout le reste rend la
 * main :
 *
 * - un menu ouvert au curseur (« / », « @ », « [[ », « : ») : Tab y choisit l'entrée ;
 * - du texte sélectionné : Tab passe au contrôle suivant, comme partout (une case, une carte, la
 *   barre de la sélection) ;
 * - un bloc sélectionné (image, carte…) : Tab mène à ses boutons, puis à la suite de la page ;
 * - les listes, qui gardent leurs Tab et Maj + Tab (un élément descend ou remonte d'un niveau), un
 *   tableau les siens (cellule suivante ou précédente), et un bloc de code, qui n'est pas déplacé.
 *
 * Sans conteneur avant le bloc, Tab n'est pas pris non plus.
 */

/** Conteneurs dont un bloc sort par Maj + Tab (par leur nœud de contenu). */
const LEAVABLE = new Set(['callout', 'blockquote', 'detailsContent']);
const LISTS = new Set(['bulletList', 'orderedList', 'taskList', 'bulletLog']);

interface Held {
  pos: number;
  node: PMNode;
  /** Décalage du curseur dans le bloc, pour le reposer au même endroit. */
  offset: number;
}

/** Un menu de suggestion (« / », « @ », « [[ », « : »…) est ouvert au curseur. */
function suggesting(state: EditorState): boolean {
  return state.plugins.some((plugin) => {
    const own: unknown = plugin.getState(state);
    return (
      !!own && typeof own === 'object' && 'query' in own && 'active' in own && own.active === true
    );
  });
}

/** Bloc de texte du curseur, s'il se déplace : sélection vide, pas dans un tableau, pas du code. */
function heldBlock(state: EditorState): Held | null {
  const { selection } = state;
  if (!(selection instanceof TextSelection) || !selection.empty) return null;
  if (suggesting(state)) return null;
  const { $from } = selection;
  if ($from.parent.type.spec.code) return null;
  for (let depth = $from.depth; depth > 0; depth--)
    if ($from.node(depth).type.spec.tableRole) return null;
  const depth = blockDepth($from);
  if (!depth) return null;
  return {
    pos: $from.before(depth),
    node: $from.node(depth),
    offset: $from.pos - $from.before(depth),
  };
}

/** Fin du contenu d'un conteneur placé à `pos`, là où un bloc peut entrer ; `null` s'il n'en reçoit pas. */
function innerEnd(node: PMNode, pos: number): number | null {
  const end = pos + node.nodeSize;
  if (node.type.name === 'callout' || node.type.name === 'blockquote') return end - 1;
  // Bloc dépliant : la fin de son contenu ; liste : la fin de son dernier élément.
  if (node.type.name === 'details' || LISTS.has(node.type.name)) return end - 2;
  return null;
}

/** Déplace le bloc tenu vers `target` (position d'avant le déplacement), le curseur à sa place. */
function carry(state: EditorState, held: Held, target: number, open: number | null) {
  const { tr } = state;
  removeBlock(tr, held.pos, held.pos + held.node.nodeSize);
  const at = tr.mapping.map(target, target <= held.pos ? -1 : 1);
  tr.insert(at, held.node);
  openSlot(tr, { pos: at, open });
  tr.setSelection(Selection.near(tr.doc.resolve(at + held.offset)));
  return tr.scrollIntoView();
}

export const NestingKeys = Extension.create({
  name: 'nestingKeys',
  // Avant les listes et le tableau : ce qui les concerne leur est rendu (`false`), comme ce qui
  // revient à un menu ouvert, à la barre de la sélection ou aux boutons d'un bloc sélectionné.
  priority: 1100,
  addKeyboardShortcuts() {
    return {
      Tab: ({ editor }) => {
        const { state } = editor;
        const held = heldBlock(state);
        if (!held) return false;
        const $pos = state.doc.resolve(held.pos);
        // La première ligne d'un élément de liste est l'élément : Tab est celui de la liste.
        if (ITEM_TYPES.has($pos.parent.type.name) && $pos.index() === 0) return false;
        const before = $pos.nodeBefore;
        if (!before) return false;
        const beforePos = held.pos - before.nodeSize;
        const target = innerEnd(before, beforePos);
        if (target === null) return false;
        const $target = state.doc.resolve(target);
        if (!$target.parent.canReplaceWith($target.index(), $target.index(), held.node.type))
          return false;
        const closed = before.type.name === 'details' && !before.attrs.open;
        editor.view.dispatch(carry(state, held, target, closed ? beforePos : null));
        return true;
      },
      'Shift-Tab': ({ editor }) => {
        const { state } = editor;
        const held = heldBlock(state);
        if (!held) return false;
        const $pos = state.doc.resolve(held.pos);
        if (!LEAVABLE.has($pos.parent.type.name)) return false;
        // Après le conteneur entier (le bloc dépliant, pas son contenu).
        const depth = blockDepth($pos);
        if (!depth) return false;
        const target = $pos.after(depth);
        const $target = state.doc.resolve(target);
        if (!$target.parent.canReplaceWith($target.index(), $target.index(), held.node.type))
          return false;
        editor.view.dispatch(carry(state, held, target, null));
        return true;
      },
    };
  },
});
