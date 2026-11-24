import { t, type Messages } from '@/i18n';
import type { DiagramContent, DiagramEdge, DiagramNode, ShapeKind } from './model';
import { shapeDef } from './library';
import { addChild, estimateMeasure, layoutMindmap, startMindmap, toggleFold } from './mindmap';
import { emptyDiagram } from './ops';

/**
 * Exemple de flux pour la démo : une demande de congés, avec une décision, une base de
 * données et des connecteurs étiquetés. Les textes sont écrits dans la langue de l'interface
 * au moment de la création, comme les autres pages d'exemple.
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

  node('debut', 'ellipse', 293, 0, t('samples.leaveFlow.start'), { hue: 'green' });
  node('saisie', 'rounded', 288, 144, t('samples.leaveFlow.submit'));
  node('base', 'cylinder', 576, 136, t('samples.leaveFlow.hris'));
  node('decision', 'diamond', 298, 288, t('samples.leaveFlow.balance'), { hue: 'orange' });
  node('manager', 'rounded', 288, 464, t('samples.leaveFlow.manager'));
  node('refus', 'rounded', 32, 304, t('samples.leaveFlow.refused'), { hue: 'red' });
  node('accord', 'document', 293, 608, t('samples.leaveFlow.confirmed'), { hue: 'blue' });
  node('note', 'note', 576, 448, t('samples.leaveFlow.note'));

  edge('e1', 'debut', 'saisie');
  edge('e2', 'saisie', 'base', {
    sourceSide: 'right',
    targetSide: 'left',
    label: t('samples.leaveFlow.records'),
    dashed: true,
    arrow: 'both',
  });
  edge('e3', 'saisie', 'decision');
  edge('e4', 'decision', 'manager', { label: t('samples.leaveFlow.yes') });
  edge('e5', 'decision', 'refus', {
    sourceSide: 'left',
    targetSide: 'right',
    label: t('samples.leaveFlow.no'),
  });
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

  node('zone', 'container', 560, 16, t('samples.architecture.zone'), { width: 208, height: 352 });
  node('users', 'netUsers', 0, 144, t('samples.architecture.users'));
  node('internet', 'netInternet', 144, 144, t('samples.architecture.internet'));
  node('firewall', 'netFirewall', 288, 144, t('samples.architecture.firewall'));
  node('lb', 'netLoadBalancer', 432, 144, t('samples.architecture.loadBalancer'));
  node('app1', 'netServer', 632, 64, t('samples.architecture.serverA'));
  node('app2', 'netServer', 632, 240, t('samples.architecture.serverB'));
  node('db', 'netDatabase', 864, 144, 'PostgreSQL');
  node('queue', 'netQueue', 864, 336, t('samples.architecture.queue'));
  node('watch', 'netMonitoring', 632, 448, t('samples.architecture.monitoring'));
  node('note', 'note', 864, -32, t('samples.architecture.note'), { width: 160, height: 96 });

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
    label: t('samples.architecture.metrics'),
  });
  return { ...emptyDiagram(), nodes, edges, viewport: { x: 32, y: 64, zoom: 0.72 } };
}

/**
 * Carte mentale d'exemple (#120) : préparer un lancement, avec une branche repliée. Construite
 * par les mêmes opérations que le clavier ; l'éditeur recalcule la mise en page à l'ouverture.
 */
export function launchMindmap(): DiagramContent {
  const text = (key: keyof Messages['samples']['mindmap']) => t(`samples.mindmap.${key}`);
  let [d, root] = startMindmap(emptyDiagram(), text('central'), 480, 260);
  const add = (parent: string, key: keyof Messages['samples']['mindmap']) => {
    let id: string;
    [d, id] = addChild(d, parent, text(key));
    return id;
  };
  const goals = add(root, 'goals');
  add(goals, 'audience');
  add(goals, 'signups');
  const content = add(root, 'content');
  add(content, 'pages');
  add(content, 'photos');
  add(content, 'faq');
  const team = add(root, 'team');
  add(team, 'design');
  add(team, 'dev');
  const comms = add(root, 'comms');
  add(comms, 'newsletter');
  add(comms, 'social');
  const budget = add(root, 'budget');
  add(budget, 'hosting');
  add(budget, 'ads');
  d = toggleFold(d, budget);
  return { ...layoutMindmap(d, estimateMeasure), viewport: { x: 150, y: 20, zoom: 0.9 } };
}
