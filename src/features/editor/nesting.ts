import type { Node as PMNode, ResolvedPos } from '@tiptap/pm/model';
import { NodeSelection, type EditorState, type Transaction } from '@tiptap/pm/state';

/**
 * Imbrications : où est « le bloc du curseur » quand il n'est pas au premier niveau, et où poser un
 * bloc à côté de lui. Le schéma accepte tout bloc dans un encadré, le contenu d'un bloc dépliant,
 * une citation, une colonne, une cellule et, après son premier paragraphe, un élément de liste :
 * insérer, déposer ou déplacer se fait donc dans le conteneur du curseur, jamais « après le bloc de
 * premier niveau ».
 */

/** Éléments de liste : leur premier bloc est toujours un paragraphe (`paragraph block*`). */
export const ITEM_TYPES = new Set(['listItem', 'taskItem', 'bulletEntry']);

/**
 * Conteneur de blocs : la page, un encadré, le contenu d'un bloc dépliant, une citation, une
 * colonne, une cellule, un élément de liste. Pas un bloc dépliant (un titre et un contenu), une
 * liste (des éléments), un tableau (des lignes) ni des colonnes (des colonnes).
 */
export const holdsBlocks = (node: PMNode): boolean =>
  !node.isLeaf && !node.inlineContent && node.type.contentMatch.defaultType?.name === 'paragraph';

/**
 * Profondeur du bloc de `$pos` : le nœud le plus profond de sa lignée dont le parent est un
 * conteneur de blocs. Dans le titre d'un bloc dépliant, c'est le bloc dépliant. 0 : `$pos` est
 * entre deux blocs de la page.
 */
export function blockDepth($pos: ResolvedPos): number {
  for (let depth = $pos.depth; depth > 0; depth--)
    if (holdsBlocks($pos.node(depth - 1))) return depth;
  return 0;
}

/** Bloc dépliant dont `$pos` est dans le titre, avec sa position. */
function summaryOf($pos: ResolvedPos): { pos: number; node: PMNode } | null {
  if ($pos.parent.type.name !== 'detailsSummary' || $pos.depth < 2) return null;
  return { pos: $pos.before($pos.depth - 1), node: $pos.node($pos.depth - 1) };
}

/** Où poser un bloc, et le bloc dépliant à ouvrir pour le voir. */
export interface Slot {
  pos: number;
  /** Position d'un bloc dépliant fermé dans lequel le bloc arrive. */
  open: number | null;
}

/**
 * Où poser un bloc à côté de `$pos`, dans son conteneur : juste après son bloc. Depuis le titre
 * d'un bloc dépliant, au début de son contenu (c'est là qu'on s'attend à « mettre dans le bloc
 * dépliant »), qui s'ouvre s'il était fermé.
 */
export function slotAfter($pos: ResolvedPos): Slot {
  const details = summaryOf($pos);
  if (details)
    // Après le titre : l'entrée du contenu, puis son premier enfant.
    return { pos: $pos.after() + 1, open: details.node.attrs.open ? null : details.pos };
  const depth = blockDepth($pos);
  return { pos: depth ? $pos.after(depth) : $pos.pos, open: null };
}

/** Comme `slotAfter`, pour la sélection : après le bloc sélectionné, ou après celui du curseur. */
export function slotAfterSelection(state: EditorState): Slot {
  const { selection } = state;
  if (selection instanceof NodeSelection && selection.node.isBlock)
    return { pos: blockSlot(state.doc, selection.to), open: null };
  const slot = slotAfter(selection.$to);
  return { ...slot, pos: blockSlot(state.doc, slot.pos) };
}

/**
 * Emplacement le plus proche de `pos` où le schéma accepte un bloc ordinaire (un paragraphe) : `pos`,
 * sinon après son parent, et ainsi de suite (boîte à fichiers, liste, tableau : après eux).
 */
export function blockSlot(doc: PMNode, pos: number): number {
  const paragraph = doc.type.schema.nodes.paragraph;
  let $pos = doc.resolve(pos);
  while ($pos.depth > 0 && !$pos.parent.canReplaceWith($pos.index(), $pos.index(), paragraph))
    $pos = doc.resolve($pos.after());
  return $pos.pos;
}

/**
 * Après le bloc de `pos`, dans son conteneur : là où poser une suite (réponse de l'IA, diagramme)
 * sans couper le bloc ni sortir de l'encadré, du bloc dépliant ou de l'élément de liste. Depuis le
 * titre d'un bloc dépliant, après le bloc dépliant. Entre deux blocs d'un conteneur (la fin d'un
 * bloc sélectionné : carte, image…), c'est là même : remonter d'un niveau sortait du conteneur.
 */
export function afterBlock(doc: PMNode, pos: number): number {
  const $pos = doc.resolve(pos);
  if (holdsBlocks($pos.parent)) return blockSlot(doc, pos);
  const depth = blockDepth($pos);
  return blockSlot(doc, depth ? $pos.after(depth) : pos);
}

/** Ouvre le bloc dépliant d'un emplacement (`Slot.open`), dans la même transaction. */
export function openSlot(tr: Transaction, slot: Slot): Transaction {
  if (slot.open !== null && tr.doc.nodeAt(slot.open)?.type.name === 'details')
    tr.setNodeAttribute(slot.open, 'open', true);
  return tr;
}

/**
 * Bloc d'une lignée (du premier niveau au plus profond) qui porte la poignée : le plus profond
 * dont le parent est un conteneur de blocs. Le premier paragraphe d'un élément de liste est
 * l'élément lui-même, et la première ligne de texte d'un encadré ou d'une citation est ce
 * conteneur (comme dans Notion) ; les blocs suivants, et un premier bloc qui n'est pas du texte
 * (bloc dépliant, liste, carte…), ont chacun la leur.
 */
export function handledIndex(doc: PMNode, chain: readonly { node: PMNode }[]): number {
  for (let i = chain.length - 1; i >= 0; i--) {
    const { node } = chain[i];
    if (ITEM_TYPES.has(node.type.name)) return i;
    const parent = i === 0 ? doc : chain[i - 1].node;
    if (!holdsBlocks(parent)) continue;
    const first = parent.firstChild === node;
    if (first && ITEM_TYPES.has(parent.type.name)) continue;
    if (first && node.isTextblock && OWN_FIRST_LINE.has(parent.type.name)) continue;
    return i;
  }
  return -1;
}

/** Conteneurs dont la première ligne se confond avec eux (icône de l'encadré, trait de la citation). */
export const OWN_FIRST_LINE = new Set(['callout', 'blockquote']);
