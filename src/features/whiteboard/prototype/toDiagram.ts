import { DIAGRAM_SCHEMA, type DiagramContent, type DiagramNode } from '@/features/diagram/model';
import type { RefBox, ReferenceBoard } from './referenceBoard';
import type { View } from '../geometry';

/*
 * Le tableau de référence (#618) dans le mode `board` des diagrammes, pour mesurer React Flow à
 * contenu égal. Même repère (§ 3 : une unité vaut un pixel CSS au zoom 100 %) : aucune
 * coordonnée n'est recalculée. Rien n'est enregistré : le diagramme n'existe qu'en mémoire.
 */

const SHAPE: Record<RefBox['kind'], string> = {
  note: 'note',
  shape: 'rounded',
  text: 'text',
  // Pas de forme « image » dans un diagramme : un rectangle gris, comme l'aplat du canevas.
  image: 'rectangle',
  frame: 'container',
};

export function toDiagram(board: ReferenceBoard, viewport: View): DiagramContent {
  const nodes: DiagramNode[] = board.boxes.map((box) => ({
    id: box.id,
    shape: box.kind === 'shape' ? (box.shape ?? 'rounded') : SHAPE[box.kind],
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    text: box.text,
    style: { hue: box.hue, fontSize: box.fontSize },
  }));
  return {
    schema: DIAGRAM_SCHEMA,
    mode: 'board',
    nodes,
    edges: board.connectors.map((c) => ({
      id: c.id,
      source: c.from,
      target: c.to,
      path: 'straight',
      arrow: 'none',
    })),
    ink: board.strokes,
    viewport: { x: viewport.tx, y: viewport.ty, zoom: viewport.zoom },
  };
}
