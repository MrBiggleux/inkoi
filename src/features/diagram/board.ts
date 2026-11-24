import { pointInPolygon, transformStrokes, IDENTITY, type Point } from '@/features/ink/lasso';
import type { InkStroke } from '@/lib/types';
import type { DiagramContent, DiagramNode } from './model';

/*
 * Tableau blanc (#122) : un diagramme en mode `board`, avec des formes libres (notes, cadres,
 * texte, toute la bibliothèque) et un calque d'encre (`ink`) aux tracés des carnets. Fonctions
 * pures, testées ; les tracés sont en coordonnées du canevas, comme les formes.
 */

/** Formes du tableau blanc proposées en premier : note repositionnable, cadre, texte libre. */
export const BOARD_SHAPES = ['note', 'container', 'text'] as const;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Tracé lisible : identifiant, couleur, taille et au moins un point fini. */
export function isStroke(value: unknown): value is InkStroke {
  if (!isObject(value) || typeof value.id !== 'string' || typeof value.color !== 'string')
    return false;
  if (typeof value.size !== 'number' || !Number.isFinite(value.size)) return false;
  if (!Array.isArray(value.points) || !value.points.length) return false;
  return value.points.every(
    (p) => isObject(p) && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.p),
  );
}

/** Tracés lisibles du calque d'encre (les autres entrées restent enregistrées, sans être tracées). */
export const readInk = (ink: readonly unknown[]): InkStroke[] => ink.filter(isStroke);

/**
 * Remplace les tracés du calque. Une entrée illisible (version plus récente, tracé abîmé) est
 * gardée telle quelle, en tête : rien n'est perdu.
 */
export function withInk(diagram: DiagramContent, strokes: InkStroke[]): DiagramContent {
  const kept = diagram.ink.filter((entry) => !isStroke(entry));
  return { ...diagram, ink: [...kept, ...strokes] };
}

const centre = (n: DiagramNode): Point => ({ x: n.x + n.width / 2, y: n.y + n.height / 2 });

/** Formes prises au lasso : celles dont le centre est dans la boucle. */
export function nodesInLasso(nodes: readonly DiagramNode[], lasso: readonly Point[]): string[] {
  if (lasso.length < 3) return [];
  return nodes.filter((n) => pointInPolygon(centre(n), lasso)).map((n) => n.id);
}

const inside = (p: Point, box: DiagramNode) =>
  p.x >= box.x && p.x <= box.x + box.width && p.y >= box.y && p.y <= box.y + box.height;

/** Ce que contient un cadre : formes dont la boîte y tient entière, tracés dont tous les points y sont. */
export function frameContents(
  diagram: DiagramContent,
  frameId: string,
): { nodes: string[]; strokes: string[] } {
  const frame = diagram.nodes.find((n) => n.id === frameId);
  if (!frame) return { nodes: [], strokes: [] };
  const nodes = diagram.nodes
    .filter(
      (n) =>
        n.id !== frameId &&
        n.x >= frame.x &&
        n.y >= frame.y &&
        n.x + n.width <= frame.x + frame.width &&
        n.y + n.height <= frame.y + frame.height,
    )
    .map((n) => n.id);
  const strokes = readInk(diagram.ink)
    .filter((s) => s.points.every((p) => inside(p, frame)))
    .map((s) => s.id);
  return { nodes, strokes };
}

/**
 * Déplace des formes et des tracés d'un même écart (un cadre et son contenu, une sélection au
 * lasso). Renvoie le diagramme tel quel s'il n'y a rien à déplacer.
 */
export function moveItems(
  diagram: DiagramContent,
  nodeIds: Iterable<string>,
  strokeIds: Iterable<string>,
  dx: number,
  dy: number,
): DiagramContent {
  const nodes = new Set(nodeIds);
  const strokes = new Set(strokeIds);
  if ((!nodes.size && !strokes.size) || (!dx && !dy)) return diagram;
  const moved = nodes.size
    ? {
        ...diagram,
        nodes: diagram.nodes.map((n) => (nodes.has(n.id) ? { ...n, x: n.x + dx, y: n.y + dy } : n)),
      }
    : diagram;
  if (!strokes.size) return moved;
  return withInk(moved, transformStrokes(readInk(diagram.ink), strokes, { ...IDENTITY, dx, dy }));
}
