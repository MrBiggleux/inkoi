import type { DiagramContent, DiagramEdge, DiagramNode, ShapeKind } from './model';
import { DEFAULT_SIZE, emptyDiagram } from './ops';

/**
 * Exemple de flux pour la démo : une demande de congés, avec une décision, une base de
 * données et des connecteurs étiquetés. Le contenu d'exemple est en français, comme les
 * autres pages d'exemple (traduites par #64).
 */
export function leaveRequestFlow(): DiagramContent {
  const nodes: DiagramNode[] = [];
  const edges: DiagramEdge[] = [];
  const node = (
    id: string,
    shape: ShapeKind,
    x: number,
    y: number,
    text: string,
    hue?: DiagramNode['style'],
  ) => {
    nodes.push({ id, shape, x, y, ...DEFAULT_SIZE[shape], text, ...(hue && { style: hue }) });
  };
  const edge = (id: string, source: string, target: string, extra: Partial<DiagramEdge> = {}) =>
    edges.push({ id, source, target, sourceSide: 'bottom', targetSide: 'top', ...extra });

  node('debut', 'ellipse', 293, 0, 'Besoin de congés', { hue: 'green' });
  node('saisie', 'rounded', 288, 144, 'Saisir la demande');
  node('base', 'cylinder', 576, 136, 'SIRH');
  node('decision', 'diamond', 298, 288, 'Solde suffisant ?', { hue: 'orange' });
  node('manager', 'rounded', 288, 464, 'Validation du manager');
  node('refus', 'rounded', 32, 304, 'Demande refusée', { hue: 'red' });
  node('accord', 'document', 293, 608, 'Confirmation envoyée', { hue: 'blue' });
  node('note', 'note', 576, 448, 'Délai de réponse : 48 h ouvrées');

  edge('e1', 'debut', 'saisie');
  edge('e2', 'saisie', 'base', {
    sourceSide: 'right',
    targetSide: 'left',
    label: 'enregistre',
    dashed: true,
    arrow: 'both',
  });
  edge('e3', 'saisie', 'decision');
  edge('e4', 'decision', 'manager', { label: 'oui' });
  edge('e5', 'decision', 'refus', { sourceSide: 'left', targetSide: 'right', label: 'non' });
  edge('e6', 'manager', 'accord');
  edge('e7', 'manager', 'note', {
    sourceSide: 'right',
    targetSide: 'left',
    arrow: 'none',
    dashed: true,
  });

  return { ...emptyDiagram('flow'), nodes, edges, viewport: { x: 80, y: 40, zoom: 0.85 } };
}
