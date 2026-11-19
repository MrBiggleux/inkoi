import { paperSvg } from '@/features/ink/paper';
import {
  outlineToSvgPath,
  PAGE_HEIGHT,
  PAGE_WIDTH,
  paintOrder,
  strokeOutline,
} from '@/features/ink/strokes';
import { pagePaper, readNotebook } from '@/lib/notebook';
import type { NotebookContent, NotebookPage } from '@/lib/types';
import { escapeHtml as escapeXml } from './escape';

/** Contenu (sans la balise racine) d'un `<svg>` complet. */
function svgInner(svg: string): string {
  const match = /<svg\b[^>]*>([\s\S]*)<\/svg>\s*$/i.exec(svg.trim());
  return match ? match[1] : '';
}

/** Une page : fond de papier + tracés, en unités de page (1000 × 1414). */
export function notebookPageSvgBody(notebook: NotebookContent, page: NotebookPage): string {
  const { paper: style, paperColor } = pagePaper(notebook, page);
  const paper = svgInner(paperSvg(style, paperColor, { width: PAGE_WIDTH, height: PAGE_HEIGHT }));
  const strokes = paintOrder(page.strokes ?? [])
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

/**
 * Corps SVG de chaque page d'un carnet (#2), dans l'ordre. La page doit être complète
 * (`fullPage`) : une page dont les tracés n'ont pas été lus sortirait vide.
 */
export function notebookSvgBodies(content: unknown): string[] {
  const notebook = readNotebook(content);
  return notebook.pages.map((page) => notebookPageSvgBody(notebook, page));
}

/** Espace entre deux pages d'un SVG de plusieurs pages, en unités de page. */
const PAGE_GAP = 40;

/**
 * SVG autonome au format A4 physique (210 × 297 mm par page). Plusieurs pages : l'une sous
 * l'autre, séparées d'un petit espace.
 */
export function notebookToSvg(title: string, content: unknown): string {
  const bodies = notebookSvgBodies(content);
  const height = bodies.length * PAGE_HEIGHT + (bodies.length - 1) * PAGE_GAP;
  const pages =
    bodies.length === 1
      ? bodies[0]
      : bodies
          .map(
            (body, i) => `<g transform="translate(0 ${i * (PAGE_HEIGHT + PAGE_GAP)})">${body}</g>`,
          )
          .join('');
  const mm = Math.round((297 * height) / PAGE_HEIGHT);
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PAGE_WIDTH} ${height}" width="210mm" height="${mm}mm">` +
    `<title>${escapeXml(title)}</title>${pages}</svg>\n`
  );
}
