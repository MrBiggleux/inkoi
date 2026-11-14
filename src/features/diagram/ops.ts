import { uid } from '@/lib/id';
import {
  DIAGRAM_SCHEMA,
  type DiagramContent,
  type DiagramEdge,
  type DiagramHue,
  type DiagramMode,
  type DiagramNode,
  type DiagramRead,
  type ShapeKind,
} from './model';

export const SHAPES: readonly ShapeKind[] = [
  'rectangle',
  'rounded',
  'ellipse',
  'diamond',
  'parallelogram',
  'hexagon',
  'cylinder',
  'document',
  'note',
  'text',
];

export const HUES: readonly DiagramHue[] = [
  'gray',
  'brown',
  'orange',
  'yellow',
  'green',
  'blue',
  'purple',
  'pink',
  'red',
];

/** Taille d'une forme à sa création. */
export const DEFAULT_SIZE: Record<ShapeKind, { width: number; height: number }> = {
  rectangle: { width: 160, height: 72 },
  rounded: { width: 160, height: 72 },
  ellipse: { width: 150, height: 80 },
  diamond: { width: 140, height: 100 },
  parallelogram: { width: 170, height: 72 },
  hexagon: { width: 160, height: 80 },
  cylinder: { width: 120, height: 96 },
  document: { width: 150, height: 90 },
  note: { width: 160, height: 120 },
  text: { width: 160, height: 40 },
};

/** Pas de la grille d'aimantation, en pixels du canevas. */
export const GRID = 16;

export const snap = (value: number) => Math.round(value / GRID) * GRID;

export function emptyDiagram(mode: DiagramMode = 'flow'): DiagramContent {
  return {
    schema: DIAGRAM_SCHEMA,
    mode,
    nodes: [],
    edges: [],
    ink: [],
    viewport: { x: 0, y: 0, zoom: 1 },
  };
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * Lit le contenu d'une page Diagramme. Une page vierge donne un diagramme vide ; un contenu
 * d'une version plus récente ou illisible n'est jamais remplacé (l'éditeur s'ouvre en lecture
 * seule ou affiche une erreur). Les champs inconnus d'un nœud sont gardés.
 */
export function readDiagram(content: unknown): DiagramRead {
  if (content === null || content === undefined) return { ok: true, diagram: emptyDiagram() };
  if (!isObject(content) || !finite(content.schema)) return { ok: false, reason: 'invalid' };
  if (content.schema > DIAGRAM_SCHEMA) return { ok: false, reason: 'newer' };
  if (!Array.isArray(content.nodes) || !Array.isArray(content.edges))
    return { ok: false, reason: 'invalid' };
  const nodes = content.nodes.filter(
    (n): n is DiagramNode =>
      isObject(n) &&
      typeof n.id === 'string' &&
      finite(n.x) &&
      finite(n.y) &&
      finite(n.width) &&
      finite(n.height),
  );
  // Un nœud abîmé rend tout le contenu suspect : on ne l'ouvre pas en écriture.
  if (nodes.length !== content.nodes.length) return { ok: false, reason: 'invalid' };
  const edges = content.edges.filter(
    (e): e is DiagramEdge =>
      isObject(e) &&
      typeof e.id === 'string' &&
      typeof e.source === 'string' &&
      typeof e.target === 'string',
  );
  if (edges.length !== content.edges.length) return { ok: false, reason: 'invalid' };
  const viewport = isObject(content.viewport) ? content.viewport : {};
  return {
    ok: true,
    diagram: {
      schema: DIAGRAM_SCHEMA,
      mode: (['flow', 'org', 'mindmap', 'board'] as const).includes(content.mode as DiagramMode)
        ? (content.mode as DiagramMode)
        : 'flow',
      nodes: nodes.map((n) => ({
        ...n,
        shape: SHAPES.includes(n.shape) ? n.shape : 'rectangle',
        text: typeof n.text === 'string' ? n.text : '',
      })),
      // Un connecteur vers un nœud disparu est ignoré à l'affichage (`visibleEdges`), mais gardé.
      edges,
      ink: Array.isArray(content.ink) ? content.ink : [],
      viewport: {
        x: finite(viewport.x) ? viewport.x : 0,
        y: finite(viewport.y) ? viewport.y : 0,
        zoom: finite(viewport.zoom) && viewport.zoom > 0 ? viewport.zoom : 1,
      },
    },
  };
}

/** Ajoute une forme centrée sur `(cx, cy)`, aimantée à la grille ; renvoie le diagramme et le nœud. */
export function addNode(
  diagram: DiagramContent,
  shape: ShapeKind,
  cx: number,
  cy: number,
  text = '',
): [DiagramContent, DiagramNode] {
  const { width, height } = DEFAULT_SIZE[shape];
  const node: DiagramNode = {
    id: uid(),
    shape,
    x: snap(cx - width / 2),
    y: snap(cy - height / 2),
    width,
    height,
    text,
  };
  return [{ ...diagram, nodes: [...diagram.nodes, node] }, node];
}

export function updateNodes(
  diagram: DiagramContent,
  ids: Iterable<string>,
  patch: Partial<DiagramNode> | ((node: DiagramNode) => Partial<DiagramNode>),
): DiagramContent {
  const set = new Set(ids);
  return {
    ...diagram,
    nodes: diagram.nodes.map((n) =>
      set.has(n.id) ? { ...n, ...(typeof patch === 'function' ? patch(n) : patch) } : n,
    ),
  };
}

/** Supprime des nœuds et des connecteurs ; les connecteurs d'un nœud supprimé partent avec lui. */
export function removeItems(
  diagram: DiagramContent,
  nodeIds: Iterable<string>,
  edgeIds: Iterable<string> = [],
): DiagramContent {
  const nodes = new Set(nodeIds);
  const edges = new Set(edgeIds);
  return {
    ...diagram,
    nodes: diagram.nodes.filter((n) => !nodes.has(n.id)),
    edges: diagram.edges.filter(
      (e) => !edges.has(e.id) && !nodes.has(e.source) && !nodes.has(e.target),
    ),
  };
}

/** Relie deux nœuds ; un connecteur identique (mêmes bouts, mêmes côtés) n'est pas doublé. */
export function connect(
  diagram: DiagramContent,
  edge: Omit<DiagramEdge, 'id'>,
): [DiagramContent, DiagramEdge | null] {
  if (edge.source === edge.target) return [diagram, null];
  const known = new Set(diagram.nodes.map((n) => n.id));
  if (!known.has(edge.source) || !known.has(edge.target)) return [diagram, null];
  const duplicate = diagram.edges.some(
    (e) =>
      e.source === edge.source &&
      e.target === edge.target &&
      (e.sourceSide ?? null) === (edge.sourceSide ?? null) &&
      (e.targetSide ?? null) === (edge.targetSide ?? null),
  );
  if (duplicate) return [diagram, null];
  const created: DiagramEdge = { id: uid(), ...edge };
  return [{ ...diagram, edges: [...diagram.edges, created] }, created];
}

export function updateEdges(
  diagram: DiagramContent,
  ids: Iterable<string>,
  patch: Partial<DiagramEdge>,
): DiagramContent {
  const set = new Set(ids);
  return {
    ...diagram,
    edges: diagram.edges.map((e) => (set.has(e.id) ? { ...e, ...patch } : e)),
  };
}

/** Connecteurs dont les deux bouts existent (les autres restent enregistrés, sans être tracés). */
export function visibleEdges(diagram: DiagramContent): DiagramEdge[] {
  const ids = new Set(diagram.nodes.map((n) => n.id));
  return diagram.edges.filter((e) => ids.has(e.source) && ids.has(e.target));
}
