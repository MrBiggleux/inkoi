import type { InkStroke } from '@/lib/types';
import { outlineToSvgPath, paintOrder, strokeOutline } from './strokes';
import { PRINT_INK } from '@/features/theme/contentColors';

/** Largeur logique d'un dessin de document : les tracés suivent la largeur de la page. */
export const DRAWING_WIDTH = 1000;
/** Couleur « automatique » : celle du texte, lisible en thème clair comme sombre. */
export const AUTO_COLOR = 'currentColor';

/** Chemin SVG d'un tracé (partagé par l'éditeur et les exports). */
export const strokePath = (stroke: InkStroke) => outlineToSvgPath(strokeOutline(stroke));

/**
 * Dessin en SVG autonome ; `color` remplace la couleur automatique (exports sur fond blanc),
 * `background` est posé sous les tracés (motif du papier, #10).
 */
export function drawingSvg(
  strokes: InkStroke[],
  height: number,
  color = PRINT_INK,
  background = '',
): string {
  const paths = paintOrder(strokes)
    .map((s) => {
      const fill = s.color === AUTO_COLOR ? color : s.color;
      const opacity = s.tool === 'highlighter' ? ' fill-opacity="0.35"' : '';
      return `<path d="${strokePath(s)}" fill="${fill}"${opacity}/>`;
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${DRAWING_WIDTH} ${height}" width="${DRAWING_WIDTH}" height="${height}">${background}${paths}</svg>`;
}
