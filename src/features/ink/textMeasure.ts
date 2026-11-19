import { FONT_STACKS } from '@/features/theme/tokens';
import { estimateWidth, type Measure, type NotebookFont } from './pageObjects';

const measures = new Map<NotebookFont, Measure>();

/**
 * Mesure des textes dans la police du carnet (#107), par un canevas hors de l'écran : les mêmes
 * retours à la ligne pour le cadre du lasso et pour l'export que ceux de l'écran. Sans canevas
 * (tests), une estimation.
 */
export function fontMeasure(font: NotebookFont): Measure {
  const known = measures.get(font);
  if (known) return known;
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx =
      typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  } catch {
    ctx = null;
  }
  const measure: Measure = ctx
    ? (text, size) => {
        ctx.font = `${size}px ${FONT_STACKS[font]}`;
        return ctx.measureText(text).width;
      }
    : estimateWidth;
  measures.set(font, measure);
  return measure;
}
