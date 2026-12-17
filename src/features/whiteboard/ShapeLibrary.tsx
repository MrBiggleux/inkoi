import { ShapePalette } from '@/features/diagram/ShapePalette';
import { useActiveBoard } from './activeBoard';

/**
 * Bibliothèque de formes des diagrammes dans l'onglet Insérer d'un tableau blanc (ADR 0023 § 7 et
 * § 8, lot W1.4). Un clic pose la forme au milieu de ce que l'on voit ; un glisser, là où on la
 * lâche (`SHAPE_DRAG_TYPE`, lu par le dépôt de `WhiteboardView`).
 *
 * Dans un fichier à part, chargé à la demande par l'onglet : la bibliothèque (plus de cent
 * formes, leurs pictogrammes) n'entre pas dans le morceau de la coque.
 */
export default function ShapeLibrary() {
  const insert = useActiveBoard((s) => s.insert);
  return <ShapePalette embedded onAdd={(shape) => insert({ shape })} />;
}
