import {
  Circle,
  Cloud,
  Diamond,
  Frame,
  Hexagon,
  RectangleHorizontal,
  Square,
  Star,
  Triangle,
  type LucideIcon,
} from 'lucide-react';

/*
 * Formes de base du tableau blanc (ADR 0023 § 8 : « formes de base d'abord, bibliothèque des
 * diagrammes ensuite ») : des identifiants de la bibliothèque des diagrammes
 * (`diagram/library.ts`), et leur icône, que propose l'outil Forme de la palette. Toute la
 * bibliothèque est dans l'onglet Insérer depuis le lot W1.4 (`ShapeLibrary.tsx`).
 */

export const BASIC_SHAPES = [
  'rectangle',
  'rounded',
  'ellipse',
  'diamond',
  'triangle',
  'hexagon',
  'star',
  'cloud',
] as const;
export type BasicShape = (typeof BASIC_SHAPES)[number];

/** Ce que l'outil Forme propose : les formes de base, puis le cadre. */
export const SHAPE_CHOICES = [...BASIC_SHAPES, 'frame'] as const;
export type ShapeChoice = (typeof SHAPE_CHOICES)[number];

export const SHAPE_ICONS: Record<ShapeChoice, LucideIcon> = {
  rectangle: Square,
  rounded: RectangleHorizontal,
  ellipse: Circle,
  diamond: Diamond,
  triangle: Triangle,
  hexagon: Hexagon,
  star: Star,
  cloud: Cloud,
  frame: Frame,
};
