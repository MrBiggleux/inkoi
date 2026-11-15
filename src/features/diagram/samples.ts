import type { DiagramContent, DiagramEdge, DiagramNode, ShapeKind } from './model';
import { shapeDef } from './library';
import { emptyDiagram } from './ops';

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
    nodes.push({
      id,
      shape,
      x,
      y,
      width: shapeDef(shape).width,
      height: shapeDef(shape).height,
      text,
      ...(hue && { style: hue }),
    });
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

/**
 * Exemple d'architecture pour la démo : pictogrammes réseau de la bibliothèque, conteneur et
 * connecteurs étiquetés, façon draw.io.
 */
export function architectureSample(): DiagramContent {
  const nodes: DiagramNode[] = [];
  const edges: DiagramEdge[] = [];
  const node = (
    id: string,
    shape: ShapeKind,
    x: number,
    y: number,
    text: string,
    size?: { width: number; height: number },
  ) =>
    nodes.push({
      id,
      shape,
      x,
      y,
      ...(size ?? { width: shapeDef(shape).width, height: shapeDef(shape).height }),
      text,
    });
  const edge = (id: string, source: string, target: string, extra: Partial<DiagramEdge> = {}) =>
    edges.push({
      id,
      source,
      target,
      sourceSide: 'right',
      targetSide: 'left',
      path: 'straight',
      ...extra,
    });

  node('zone', 'container', 560, 16, 'Zone applicative', { width: 208, height: 352 });
  node('users', 'netUsers', 0, 144, 'Utilisateurs');
  node('internet', 'netInternet', 144, 144, 'Internet');
  node('firewall', 'netFirewall', 288, 144, 'Pare-feu');
  node('lb', 'netLoadBalancer', 432, 144, 'Répartiteur');
  node('app1', 'netServer', 632, 64, 'Serveur A');
  node('app2', 'netServer', 632, 240, 'Serveur B');
  node('db', 'netDatabase', 864, 144, 'PostgreSQL');
  node('queue', 'netQueue', 864, 336, "File d'attente");
  node('watch', 'netMonitoring', 632, 448, 'Supervision');
  node('note', 'note', 864, -32, 'Sauvegarde chiffrée chaque nuit', { width: 160, height: 96 });

  edge('a1', 'users', 'internet');
  edge('a2', 'internet', 'firewall', { label: 'HTTPS' });
  edge('a3', 'firewall', 'lb');
  edge('a4', 'lb', 'app1', { path: 'step' });
  edge('a5', 'lb', 'app2', { path: 'step' });
  edge('a6', 'app1', 'db', { path: 'step' });
  edge('a7', 'app2', 'db', { path: 'step' });
  edge('a8', 'app2', 'queue', {
    path: 'step',
    sourceSide: 'bottom',
    targetSide: 'left',
    dashed: true,
  });
  edge('a9', 'watch', 'app2', {
    sourceSide: 'top',
    targetSide: 'bottom',
    dashed: true,
    label: 'métriques',
  });
  return { ...emptyDiagram(), nodes, edges, viewport: { x: 32, y: 64, zoom: 0.72 } };
}
