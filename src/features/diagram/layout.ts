import { uid } from '@/lib/id';
import type { DiagramContent, DiagramEdge, DiagramNode, Side } from './model';
import { GRID } from './ops';

/*
 * Mise en forme d'un diagramme, façon Visio / draw.io : guides d'alignement, alignement et
 * répartition d'une sélection, duplication, côtés d'accroche automatiques, historique. Fonctions
 * pures, testées.
 */

/** Distance (pixels du canevas) en deçà de laquelle une forme s'aligne sur une autre. */
export const GUIDE_THRESHOLD = 6;

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Repères d'une boîte : bords et centre, sur chaque axe. */
const xs = (b: Box) => [b.x, b.x + b.width / 2, b.x + b.width];
const ys = (b: Box) => [b.y, b.y + b.height / 2, b.y + b.height];

export interface Guides {
  /** Position corrigée de la forme déplacée (alignée sur la plus proche). */
  x: number;
  y: number;
  /** Lignes à afficher : verticales (`x`) et horizontales (`y`), en coordonnées du canevas. */
  vertical: { x: number; from: number; to: number }[];
  horizontal: { y: number; from: number; to: number }[];
}

/**
 * Guides d'alignement pendant un déplacement : bords et centres de la forme alignés sur ceux des
 * autres formes, à `GUIDE_THRESHOLD` près. La forme est recalée sur l'alignement le plus proche.
 */
export function alignmentGuides(moving: Box, others: Box[], threshold = GUIDE_THRESHOLD): Guides {
  let dx: number | null = null;
  let dy: number | null = null;
  for (const other of others) {
    for (const mine of xs(moving))
      for (const theirs of xs(other)) {
        const delta = theirs - mine;
        if (Math.abs(delta) <= threshold && (dx === null || Math.abs(delta) < Math.abs(dx)))
          dx = delta;
      }
    for (const mine of ys(moving))
      for (const theirs of ys(other)) {
        const delta = theirs - mine;
        if (Math.abs(delta) <= threshold && (dy === null || Math.abs(delta) < Math.abs(dy)))
          dy = delta;
      }
  }
  const placed = { ...moving, x: moving.x + (dx ?? 0), y: moving.y + (dy ?? 0) };
  const vertical: Guides['vertical'] = [];
  const horizontal: Guides['horizontal'] = [];
  for (const other of others) {
    for (const x of xs(placed))
      if (dx !== null && xs(other).some((o) => Math.abs(o - x) < 0.5))
        vertical.push({
          x,
          from: Math.min(placed.y, other.y),
          to: Math.max(placed.y + placed.height, other.y + other.height),
        });
    for (const y of ys(placed))
      if (dy !== null && ys(other).some((o) => Math.abs(o - y) < 0.5))
        horizontal.push({
          y,
          from: Math.min(placed.x, other.x),
          to: Math.max(placed.x + placed.width, other.x + other.width),
        });
  }
  return { x: placed.x, y: placed.y, vertical, horizontal };
}

export type Alignment = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';

/** Aligne les formes choisies sur la première d'entre elles… ou sur l'ensemble (bords extrêmes). */
export function alignNodes(
  diagram: DiagramContent,
  ids: Iterable<string>,
  how: Alignment,
): DiagramContent {
  const set = new Set(ids);
  const chosen = diagram.nodes.filter((n) => set.has(n.id));
  if (chosen.length < 2) return diagram;
  const left = Math.min(...chosen.map((n) => n.x));
  const right = Math.max(...chosen.map((n) => n.x + n.width));
  const top = Math.min(...chosen.map((n) => n.y));
  const bottom = Math.max(...chosen.map((n) => n.y + n.height));
  const place = (n: DiagramNode): Partial<DiagramNode> => {
    switch (how) {
      case 'left':
        return { x: left };
      case 'right':
        return { x: right - n.width };
      case 'center':
        return { x: Math.round((left + right) / 2 - n.width / 2) };
      case 'top':
        return { y: top };
      case 'bottom':
        return { y: bottom - n.height };
      case 'middle':
        return { y: Math.round((top + bottom) / 2 - n.height / 2) };
    }
  };
  return {
    ...diagram,
    nodes: diagram.nodes.map((n) => (set.has(n.id) ? { ...n, ...place(n) } : n)),
  };
}

/** Répartit les formes choisies à intervalles égaux entre les deux extrêmes. */
export function distributeNodes(
  diagram: DiagramContent,
  ids: Iterable<string>,
  axis: 'horizontal' | 'vertical',
): DiagramContent {
  const set = new Set(ids);
  const key = axis === 'horizontal' ? 'x' : 'y';
  const size = axis === 'horizontal' ? 'width' : 'height';
  const chosen = diagram.nodes.filter((n) => set.has(n.id)).sort((a, b) => a[key] - b[key]);
  if (chosen.length < 3) return diagram;
  const first = chosen[0];
  const last = chosen[chosen.length - 1];
  const used = chosen.reduce((sum, n) => sum + n[size], 0);
  const gap = (last[key] + last[size] - first[key] - used) / (chosen.length - 1);
  const placed = new Map<string, number>();
  let cursor = first[key];
  for (const node of chosen) {
    placed.set(node.id, Math.round(cursor));
    cursor += node[size] + gap;
  }
  return {
    ...diagram,
    nodes: diagram.nodes.map((n) => (placed.has(n.id) ? { ...n, [key]: placed.get(n.id)! } : n)),
  };
}

/**
 * Copie de formes (et des connecteurs entre elles), décalée d'un pas de grille par copie déjà
 * faite. Renvoie le diagramme et les identifiants des nouvelles formes.
 */
export function duplicateNodes(
  diagram: DiagramContent,
  source: { nodes: DiagramNode[]; edges: DiagramEdge[] },
  offset = GRID * 2,
): [DiagramContent, string[]] {
  const ids = new Map(source.nodes.map((n) => [n.id, uid()]));
  const nodes = source.nodes.map((n) => ({
    ...n,
    id: ids.get(n.id)!,
    x: n.x + offset,
    y: n.y + offset,
  }));
  const edges = source.edges
    .filter((e) => ids.has(e.source) && ids.has(e.target))
    .map((e) => ({ ...e, id: uid(), source: ids.get(e.source)!, target: ids.get(e.target)! }));
  return [
    { ...diagram, nodes: [...diagram.nodes, ...nodes], edges: [...diagram.edges, ...edges] },
    nodes.map((n) => n.id),
  ];
}

/** Ce qu'il faut copier pour une sélection : ses formes et les connecteurs qui les relient. */
export function selectionOf(diagram: DiagramContent, ids: Iterable<string>) {
  const set = new Set(ids);
  return {
    nodes: diagram.nodes.filter((n) => set.has(n.id)),
    edges: diagram.edges.filter((e) => set.has(e.source) && set.has(e.target)),
  };
}

/** Côtés d'accroche naturels entre deux formes (liaison au clavier) : face à face. */
export function facingSides(from: Box, to: Box): { sourceSide: Side; targetSide: Side } {
  const dx = to.x + to.width / 2 - (from.x + from.width / 2);
  const dy = to.y + to.height / 2 - (from.y + from.height / 2);
  if (Math.abs(dx) > Math.abs(dy))
    return dx > 0
      ? { sourceSide: 'right', targetSide: 'left' }
      : { sourceSide: 'left', targetSide: 'right' };
  return dy > 0
    ? { sourceSide: 'bottom', targetSide: 'top' }
    : { sourceSide: 'top', targetSide: 'bottom' };
}

/** Forme suivante (ou précédente) dans l'ordre de lecture : de haut en bas, puis de gauche à droite. */
export function nextNode(
  diagram: DiagramContent,
  current: string | null,
  backwards = false,
): string | null {
  const order = [...diagram.nodes].sort((a, b) => a.y - b.y || a.x - b.x).map((n) => n.id);
  if (!order.length) return null;
  const index = current ? order.indexOf(current) : -1;
  if (index < 0) return backwards ? order[order.length - 1] : order[0];
  return order[(index + (backwards ? order.length - 1 : 1)) % order.length];
}

/** Historique d'annulation : états précédents et suivants, 100 au plus. */
export interface History {
  past: DiagramContent[];
  future: DiagramContent[];
}

export const HISTORY_LIMIT = 100;

export const record = (history: History, before: DiagramContent): History => ({
  past: [...history.past, before].slice(-HISTORY_LIMIT),
  future: [],
});

export function undo(history: History, present: DiagramContent): [History, DiagramContent] | null {
  const previous = history.past.at(-1);
  if (!previous) return null;
  // La vue du canevas n'est pas annulée : on garde celle du moment.
  return [
    { past: history.past.slice(0, -1), future: [present, ...history.future] },
    { ...previous, viewport: present.viewport },
  ];
}

export function redo(history: History, present: DiagramContent): [History, DiagramContent] | null {
  const next = history.future[0];
  if (!next) return null;
  return [
    { past: [...history.past, present], future: history.future.slice(1) },
    { ...next, viewport: present.viewport },
  ];
}
