import type { Editor } from '@tiptap/core';

/** Affichage d'un bloc page : lien (une ligne) ou carte, en grille de 1 à 3 colonnes. */
export const PAGE_DISPLAYS = ['link', 'card'] as const;
export type PageDisplay = (typeof PAGE_DISPLAYS)[number];
export const CARD_COLUMNS = [1, 2, 3] as const;
export const columnsOf = (value: unknown) =>
  Math.max(1, Math.min(3, Math.round(Number(value) || 1)));

/**
 * Affichage des blocs page de la sélection, ou de celui au curseur avec ses voisins : des cartes
 * côte à côte forment un groupe qui partage son nombre de colonnes.
 */
export function pageLinksAround(editor: Editor): { pos: number; attrs: Record<string, unknown> }[] {
  const { doc, selection } = editor.state;
  const found: { pos: number; attrs: Record<string, unknown> }[] = [];
  doc.nodesBetween(selection.from, Math.max(selection.to, selection.from + 1), (node, pos) => {
    if (node.type.name === 'pageLink') found.push({ pos, attrs: node.attrs });
    return node.isBlock && node.type.name !== 'pageLink';
  });
  if (found.length !== 1) return found;
  // Un seul bloc : on étend aux blocs page voisins de même parent.
  const $pos = doc.resolve(found[0].pos);
  const parent = $pos.parent;
  const index = $pos.index();
  let start = index;
  let end = index;
  while (start > 0 && parent.child(start - 1).type.name === 'pageLink') start--;
  while (end < parent.childCount - 1 && parent.child(end + 1).type.name === 'pageLink') end++;
  const result: { pos: number; attrs: Record<string, unknown> }[] = [];
  let pos = $pos.start();
  for (let i = 0; i < parent.childCount; i++) {
    const child = parent.child(i);
    if (i >= start && i <= end) result.push({ pos, attrs: child.attrs });
    pos += child.nodeSize;
  }
  return result;
}

/** Change l'affichage (lien ou carte) et les colonnes des blocs page autour de la sélection. */
export function setPageDisplay(
  editor: Editor,
  patch: { display?: PageDisplay; columns?: number },
): boolean {
  const links = pageLinksAround(editor);
  if (!links.length || !editor.isEditable) return false;
  const tr = editor.state.tr;
  for (const { pos, attrs } of links) {
    tr.setNodeMarkup(pos, undefined, {
      ...attrs,
      ...patch,
      ...(patch.columns ? { columns: columnsOf(patch.columns) } : {}),
    });
  }
  editor.view.dispatch(tr);
  return true;
}
