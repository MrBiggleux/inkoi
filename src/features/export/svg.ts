import { paperSvg } from '@/features/ink/paper';
import {
  outlineToSvgPath,
  PAGE_HEIGHT,
  PAGE_WIDTH,
  readNotebook,
  strokeOutline,
} from '@/features/ink/strokes';
import type { NotebookContent } from '@/lib/types';
import { escapeHtml as escapeXml } from './escape';

/** Contenu (sans la balise racine) d'un `<svg>` complet. */
function svgInner(svg: string): string {
  const match = /<svg\b[^>]*>([\s\S]*)<\/svg>\s*$/i.exec(svg.trim());
  return match ? match[1] : '';
}

/** Fond de papier + tracés, en unités de page (1000 × 1414). */
export function notebookSvgBody(content: unknown): string {
  const notebook = readNotebook(content);
  const paperColor =
    (content as Partial<NotebookContent> | null)?.paperColor ?? notebook.paperColor;
  const paper = svgInner(
    paperSvg(notebook.paper, paperColor, { width: PAGE_WIDTH, height: PAGE_HEIGHT }),
  );
  const strokes = notebook.strokes
    .map((stroke) => {
      const d = outlineToSvgPath(strokeOutline(stroke));
      if (!d) return '';
      const opacity = stroke.tool === 'highlighter' ? ' fill-opacity="0.35"' : '';
      return `<path d="${d}" fill="${escapeXml(stroke.color)}"${opacity}/>`;
    })
    .filter(Boolean)
    .join('');
  return `<g class="paper">${paper}</g><g class="ink">${strokes}</g>`;
}

/** SVG autonome, au format A4 physique (210 × 297 mm). */
export function notebookToSvg(title: string, content: unknown): string {
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}" width="210mm" height="297mm">` +
    `<title>${escapeXml(title)}</title>${notebookSvgBody(content)}</svg>\n`
  );
}
