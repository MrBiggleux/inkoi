import type { Editor } from '@tiptap/core';
import { Fragment, type Node as PMNode, type Schema } from '@tiptap/pm/model';
import type { EditorState, Transaction } from '@tiptap/pm/state';

/**
 * « Transformer en… › Bloc dépliant » sur une liste : chaque élément qui a des sous-éléments
 * devient un bloc dépliant (son texte en résumé, ses sous-éléments dedans), comme les blocs
 * dépliants de Craft importés en listes. Les autres éléments restent une liste, coupée autour des
 * blocs dépliants. Curseur dans un seul élément : celui-là seulement.
 */

const LISTS = new Set(['bulletList', 'orderedList', 'taskList']);

/** Liste la plus proche qui contient la sélection, et sa position. */
function listAt(state: EditorState): { node: PMNode; pos: number; depth: number } | null {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    const node = $from.node(depth);
    if (LISTS.has(node.type.name)) return { node, pos: $from.before(depth), depth };
  }
  return null;
}

/** Élément de liste en bloc dépliant : premier paragraphe en résumé, le reste dedans. */
function itemToToggle(schema: Schema, item: PMNode): PMNode {
  const first = item.firstChild;
  const summary = first?.isTextblock ? first.content : Fragment.empty;
  const rest: PMNode[] = [];
  item.forEach((child, _offset, index) => {
    if (index > 0 || !first?.isTextblock) rest.push(child);
  });
  return schema.nodes.details.create({ open: true }, [
    schema.nodes.detailsSummary.create(null, summary),
    schema.nodes.detailsContent.create(
      null,
      rest.length ? rest : [schema.nodes.paragraph.create()],
    ),
  ]);
}

/**
 * Transaction qui transforme les éléments choisis de la liste du curseur, ou `null` sans liste.
 * Tout le bloc sélectionné (menu du bloc) : les éléments à sous-éléments, ou tous s'il n'y en a
 * aucun ; sinon l'élément du curseur.
 */
export function listToTogglesTr(state: EditorState): Transaction | null {
  const list = listAt(state);
  if (!list) return null;
  const { schema, selection } = state;
  const items: { node: PMNode; from: number; to: number }[] = [];
  list.node.forEach((node, offset) => {
    const from = list.pos + 1 + offset;
    items.push({ node, from, to: from + node.nodeSize });
  });
  const touched = items.filter((i) => i.to > selection.from && i.from < selection.to);
  const chosen = new Set<PMNode>();
  if (touched.length > 1 || (touched.length === 1 && items.length === 1)) {
    const nested = touched.filter((i) => i.node.childCount > 1);
    for (const i of nested.length ? nested : touched) chosen.add(i.node);
  } else {
    const at = touched[0] ?? items.find((i) => selection.from >= i.from && selection.from < i.to);
    if (at) chosen.add(at.node);
  }
  if (!chosen.size) return null;

  // Nouvelle suite de blocs : listes (même type et attributs) coupées autour des blocs dépliants.
  const out: PMNode[] = [];
  let run: PMNode[] = [];
  const flush = () => {
    if (run.length) out.push(list.node.type.create(list.node.attrs, run));
    run = [];
  };
  for (const { node } of items) {
    if (chosen.has(node)) {
      flush();
      out.push(itemToToggle(schema, node));
    } else run.push(node);
  }
  flush();
  return state.tr.replaceWith(list.pos, list.pos + list.node.nodeSize, out);
}

/** Applique la transformation ; `false` si le curseur n'est pas dans une liste. */
export function listToToggles(editor: Editor): boolean {
  const tr = listToTogglesTr(editor.state);
  if (!tr) return false;
  editor.view.dispatch(tr.scrollIntoView());
  editor.commands.focus();
  return true;
}
