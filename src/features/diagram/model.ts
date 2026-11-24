/**
 * Format d'une page Diagramme (ADR 0008, `docs/formats/diagram.md`) : JSON versionné par
 * `schema`, indépendant de la bibliothèque d'affichage (React Flow). Toutes les opérations sont
 * des fonctions pures, testées (`ops.ts`).
 */

import type { ShapeId } from './library';

/** Version du format écrite par cette version d’Inkoi. */
export const DIAGRAM_SCHEMA = 1;

/** Type de diagramme : flux et organigrammes, carte mentale (#120) ; tableau blanc ensuite. */
export type DiagramMode = 'flow' | 'org' | 'mindmap' | 'board';

/** Formes de la bibliothèque (`library.ts`), façon Visio / draw.io. */
export type ShapeKind = ShapeId;

/**
 * Teinte du thème (`--hue-*`) : les couleurs d'un diagramme suivent la palette, et le contraste
 * élevé les efface. `null` : couleurs par défaut du thème.
 */
export type DiagramHue =
  'gray' | 'brown' | 'orange' | 'yellow' | 'green' | 'blue' | 'purple' | 'pink' | 'red';

export interface NodeStyle {
  /** Teinte du fond et du bord. */
  hue?: DiagramHue | null;
  /** Taille du texte, en pixels du canevas. */
  fontSize?: number;
  /** Texte en gras. */
  bold?: boolean;
}

export interface DiagramNode {
  id: string;
  /**
   * Identifiant de la bibliothèque (`ShapeKind`). Un identifiant inconnu (version plus récente)
   * est gardé tel quel et affiché comme un rectangle.
   */
  shape: string;
  /** Coin supérieur gauche, en coordonnées du canevas. */
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  style?: NodeStyle;
  /** Carte mentale : nœud replié (ses descendants sont cachés). */
  collapsed?: boolean;
  /** Carte mentale : côté de la racine d'une branche du premier niveau. */
  side?: MindmapSide;
}

/** Côté d'une branche de carte mentale. */
export type MindmapSide = 'left' | 'right';

/** Tracé d'un connecteur : droit, à angles droits ou courbe. */
export type EdgePath = 'straight' | 'step' | 'curve';

/** Côté d'un nœud où s'accroche un connecteur. */
export type Side = 'top' | 'right' | 'bottom' | 'left';

export interface DiagramEdge {
  id: string;
  source: string;
  target: string;
  sourceSide?: Side;
  targetSide?: Side;
  label?: string;
  path?: EdgePath;
  /** Flèches : à l'arrivée (par défaut), aux deux bouts ou aucune. */
  arrow?: 'end' | 'both' | 'none';
  dashed?: boolean;
  hue?: DiagramHue | null;
}

export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

export interface DiagramContent {
  schema: number;
  mode: DiagramMode;
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  /** Calque d'encre du tableau blanc (#122) : gardé tel quel en attendant. */
  ink: unknown[];
  viewport: Viewport;
}

/** Lecture d'un contenu de page : diagramme utilisable, ou raison de ne pas l'ouvrir en écriture. */
export type DiagramRead =
  | { ok: true; diagram: DiagramContent }
  /** `newer` : écrit par une version plus récente ; `invalid` : illisible. Jamais remplacé. */
  | { ok: false; reason: 'newer' | 'invalid' };
