import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state';
import { ySyncPluginKey } from '@tiptap/y-tiptap';

/** Nombre de colonnes qu'une modification faite ici peut laisser (le schéma en accepte plus). */
export const MIN_COLUMNS = 2;
export const MAX_COLUMNS = 6;

/** Transaction venue du `Y.Doc` (un autre appareil) : jamais retouchée ici. */
const fromYjs = (tr: Transaction) =>
  (tr.getMeta(ySyncPluginKey) as { isChangeOrigin?: boolean } | undefined)?.isChangeOrigin === true;

interface Change {
  pos: number;
  node: PMNode;
  /** Nombre de colonnes du même bloc avant la modification. */
  before: number;
}

/**
 * Mises en colonnes dont une modification locale a changé le nombre de colonnes. Seules comptent
 * celles qui existaient avant à la même place (elles commencent avant le premier changement) :
 * un bloc inséré ou remplacé (collage, contenu chargé) garde ce qu'il apporte.
 */
function changedColumns(before: PMNode, after: PMNode): Change[] {
  const start = before.content.findDiffStart(after.content);
  if (start === null) return [];
  const end = before.content.findDiffEnd(after.content);
  const changes: Change[] = [];
  after.nodesBetween(start, Math.max(start, end?.b ?? start), (node, pos) => {
    if (node.type.name !== 'columns' || pos >= start) return true;
    const old = before.nodeAt(pos);
    if (old?.type === node.type && old.childCount !== node.childCount)
      changes.push({ pos, node, before: old.childCount });
    return true;
  });
  return changes;
}

/**
 * Le schéma accepte une mise en colonnes d'une seule colonne ou de plus de six : deux appareils
 * qui retirent ou ajoutent chacun une colonne de leur côté peuvent la laisser ainsi, et rien ne
 * doit alors se déplacer ni se perdre (`sharedContent.ts`). Une modification faite sur cet appareil
 * garde, elle, de deux à six colonnes, comme le faisait le schéma :
 *
 * - une suppression qui en laisserait moins de deux reçoit une colonne vide à la fin (sélection du
 *   milieu d'une colonne au milieu de l'autre, puis Suppr) ;
 * - un ajout au-delà de six est refusé.
 *
 * Ce qui vient du `Y.Doc` passe tel quel, et une mise en colonnes reçue à une ou sept colonnes n'est
 * retouchée que si l'on en change le nombre.
 */
export const columnCountPlugin = () =>
  new Plugin({
    key: new PluginKey('inkoiColumnCount'),
    filterTransaction: (tr, state) =>
      !tr.docChanged ||
      fromYjs(tr) ||
      !changedColumns(state.doc, tr.doc).some(
        // Un ajout seulement : retirer une colonne d'une mise en colonnes reçue à huit reste permis.
        ({ node, before }) => node.childCount > MAX_COLUMNS && node.childCount > before,
      ),
    appendTransaction: (transactions, oldState, newState) => {
      if (!transactions.some((tr) => tr.docChanged) || transactions.some(fromYjs)) return null;
      const short = changedColumns(oldState.doc, newState.doc).filter(
        // `changedColumns` ne garde que les blocs dont le nombre a changé : ici, il a baissé.
        ({ node }) => node.childCount < MIN_COLUMNS,
      );
      if (!short.length) return null;
      const tr = newState.tr;
      // De la fin vers le début : les positions des précédentes ne bougent pas.
      for (const { pos, node } of short.reverse()) {
        const column = newState.schema.nodes.column.createAndFill();
        if (!column) continue;
        for (let n = node.childCount; n < MIN_COLUMNS; n++)
          tr.insert(pos + node.nodeSize - 1, column);
      }
      return tr.docChanged ? tr : null;
    },
  });
