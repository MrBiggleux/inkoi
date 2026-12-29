import type { Node as PMNode } from '@tiptap/pm/model';
import type { BlockTarget } from '@/store/searchTarget';

/**
 * Étendue du bloc visé : rang au premier niveau, identifiant de bloc (n'importe où), ou bloc
 * tableau blanc d'où l'on est parti (ADR 0023, lot W1.7).
 */
export function blockRange(doc: PMNode, target: BlockTarget): { from: number; to: number } | null {
  if ('board' in target) {
    // Le bloc qui cite ce cadre, au plus près de l'endroit d'où l'on est parti.
    let best: { from: number; to: number } | null = null;
    doc.descendants((node, pos) => {
      if (
        node.type.name === 'whiteboardView' &&
        node.attrs.pageId === target.board.pageId &&
        (node.attrs.frameId ?? null) === target.board.frameId &&
        (!best || Math.abs(pos - target.near) < Math.abs(best.from - target.near))
      )
        best = { from: pos, to: pos + node.nodeSize };
    });
    return best;
  }
  if ('index' in target) {
    if (target.index >= doc.childCount) return null;
    let pos = 0;
    for (let i = 0; i < target.index; i++) pos += doc.child(i).nodeSize;
    return { from: pos, to: pos + doc.child(target.index).nodeSize };
  }
  let range: { from: number; to: number } | null = null;
  doc.descendants((node, pos) => {
    if (range) return false;
    if (node.attrs.blockId === target.blockId) range = { from: pos, to: pos + node.nodeSize };
    return !range;
  });
  return range;
}
