import { paperSvg } from '@/features/ink/paper';
import {
  outlineToSvgPath,
  PAGE_HEIGHT,
  PAGE_WIDTH,
  paintOrder,
  strokeOutline,
} from '@/features/ink/strokes';
import {
  LINE_HEIGHT,
  notebookFont,
  readImages,
  readTexts,
  wrapLines,
  type Measure,
} from '@/features/ink/pageObjects';
import { paletteOf } from '@/features/ink/paper';
import { pageSize, type PageSize } from '@/features/ink/pageSize';
import { fontMeasure } from '@/features/ink/textMeasure';
import { FONT_STACKS } from '@/features/theme/tokens';
import { pagePaper, readNotebook } from '@/lib/notebook';
import type { NotebookContent, NotebookPage } from '@/lib/types';
import { escapeHtml as escapeXml } from './escape';
import {
  outsideFrame,
  pdfFrame,
  readPdfBackground,
  type PdfBackground,
} from '@/features/ink/pdfBackground';
import { PAPER_PALETTES } from '@/features/theme/contentColors';

/** Contenu (sans la balise racine) d'un `<svg>` complet. */
function svgInner(svg: string): string {
  const match = /<svg\b[^>]*>([\s\S]*)<\/svg>\s*$/i.exec(svg.trim());
  return match ? match[1] : '';
}

/** Images de données lues pour l'export (`notebookImageData`), par pièce jointe. */
export type ImageData = ReadonlyMap<string, string>;

/** Clé de l'image d'une page PDF dans `ImageData` (exports SVG et HTML, #108). */
export const pdfImageKey = (bg: Pick<PdfBackground, 'ref' | 'page'>) => `pdf:${bg.ref}#${bg.page}`;

export interface NotebookSvgOptions {
  /**
   * Export PDF annoté (#108) : la zone du PDF reste vide, la page d'origine y sera glissée en
   * dessous (`annotatedPdf`) ; le papier n'est dessiné qu'autour.
   */
  pdfUnder?: boolean;
}

const num = (n: number) => String(Math.round(n * 10) / 10);
const rotation = (deg: number, cx: number, cy: number) =>
  deg ? ` transform="rotate(${num(deg)} ${num(cx)} ${num(cy)})"` : '';

/** Images (#107) : sous les textes et l'encre ; une image sans données est omise. */
function imagesSvg(page: NotebookPage, data: ImageData): string {
  return readImages(page.images)
    .map((image) => {
      const href = data.get(image.ref);
      if (!href) return '';
      const width = image.width;
      const height = image.width * image.ratio;
      const attrs = `x="${num(image.x - width / 2)}" y="${num(image.y - height / 2)}" width="${num(width)}" height="${num(height)}"`;
      return (
        `<image xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href="${escapeXml(href)}" href="${escapeXml(href)}" ` +
        `${attrs} preserveAspectRatio="none"${rotation(image.rotate, image.x, image.y)}/>`
      );
    })
    .join('');
}

/** Zones de texte (#107) : une ligne par `<tspan>`, aux mêmes retours à la ligne qu'à l'écran. */
function textsSvg(page: NotebookPage, family: string, color: string, measure: Measure): string {
  return readTexts(page.texts, color)
    .map((box) => {
      const lines = wrapLines(box.text, box.width, box.size, measure);
      const step = box.size * LINE_HEIGHT;
      const cx = box.x + box.width / 2;
      const cy = box.y + (lines.length * step) / 2;
      // Ligne de base : la ligne est centrée dans sa hauteur, comme en CSS.
      const spans = lines
        .map(
          (line, i) =>
            `<tspan x="${num(box.x)}" y="${num(box.y + i * step + box.size * 0.95)}">${escapeXml(line) || ' '}</tspan>`,
        )
        .join('');
      return `<text font-family="${escapeXml(family)}" font-size="${num(box.size)}" fill="${escapeXml(box.color)}" xml:space="preserve"${rotation(box.rotate, cx, cy)}>${spans}</text>`;
    })
    .join('');
}

/**
 * Une page : fond de papier, images et textes (#107), puis tracés, en unités de page, **à la
 * taille de la page** (`pageSize`, ADR 0022 §1) : son papier et la place de son fond PDF en
 * viennent. C'est aussi le dessin des miniatures de la comparaison de versions. `images` :
 * données des images, lues par `notebookImageData` (sans elles, les images sont omises).
 *
 * Les exports posent encore ce dessin dans une feuille A4 (`notebookToSvg`, `html.ts`, `pdf.ts`) :
 * le lot 3 de l'ADR 0022 les met à la taille de chaque page.
 */
export function notebookPageSvgBody(
  notebook: NotebookContent,
  page: NotebookPage,
  images: ImageData = new Map(),
  options: NotebookSvgOptions = {},
): string {
  const { paper: style, paperColor } = pagePaper(notebook, page);
  const size = pageSize(page);
  const paper = svgInner(paperSvg(style, paperColor, { width: size.width, height: size.height }));
  const background = pdfBackgroundSvg(page, size, paper, images, options);
  const strokes = paintOrder(page.strokes ?? [])
    .map((stroke) => {
      const d = outlineToSvgPath(strokeOutline(stroke));
      if (!d) return '';
      const opacity = stroke.tool === 'highlighter' ? ' fill-opacity="0.35"' : '';
      return `<path d="${d}" fill="${escapeXml(stroke.color)}"${opacity}/>`;
    })
    .filter(Boolean)
    .join('');
  const font = notebookFont(notebook.font);
  const objects =
    imagesSvg(page, images) +
    textsSvg(page, FONT_STACKS[font], paletteOf(paperColor).defaultInk, fontMeasure(font));
  return (
    background +
    (objects ? `<g class="objects">${objects}</g>` : '') +
    `<g class="ink">${strokes}</g>`
  );
}

/**
 * Papier et page PDF (#108). Sans PDF : le papier. Export SVG : le papier, puis l'image de la
 * page PDF (une feuille blanche si elle manque). Export PDF annoté : le papier autour de la zone
 * du PDF seulement, la page d'origine venant dessous.
 */
function pdfBackgroundSvg(
  page: NotebookPage,
  size: PageSize,
  paper: string,
  images: ImageData,
  { pdfUnder }: NotebookSvgOptions,
): string {
  const bg = readPdfBackground(page.pdf);
  if (!bg) return `<g class="paper">${paper}</g>`;
  const f = pdfFrame(bg, size);
  if (pdfUnder) {
    const bands = outsideFrame(f, size);
    if (!bands.length) return '';
    const id = `outside-${escapeXml(page.id)}`;
    const rects = bands
      .map(
        (b) =>
          `<rect x="${num(b.x)}" y="${num(b.y)}" width="${num(b.width)}" height="${num(b.height)}"/>`,
      )
      .join('');
    return `<clipPath id="${id}">${rects}</clipPath><g class="paper" clip-path="url(#${id})">${paper}</g>`;
  }
  const at = `x="${num(f.x)}" y="${num(f.y)}" width="${num(f.width)}" height="${num(f.height)}"`;
  const data = images.get(pdfImageKey(bg));
  const sheet = `<rect ${at} fill="${PAPER_PALETTES.white.background}"/>`;
  return (
    `<g class="paper">${paper}</g>` +
    `<g class="pdf">${sheet}${data ? `<image xmlns:xlink="http://www.w3.org/1999/xlink" ${at} preserveAspectRatio="none" xlink:href="${escapeXml(data)}" href="${escapeXml(data)}"/>` : ''}</g>`
  );
}

/**
 * Corps SVG de chaque page d'un carnet (#2), dans l'ordre. La page doit être complète
 * (`fullPage`) : une page dont les tracés n'ont pas été lus sortirait vide.
 */
export function notebookSvgBodies(
  content: unknown,
  images?: ImageData,
  options?: NotebookSvgOptions,
): string[] {
  const notebook = readNotebook(content);
  return notebook.pages.map((page) => notebookPageSvgBody(notebook, page, images, options));
}

/** Espace entre deux pages d'un SVG de plusieurs pages, en unités de page. */
const PAGE_GAP = 40;

/**
 * SVG autonome au format A4 physique (210 × 297 mm par page). Plusieurs pages : l'une sous
 * l'autre, séparées d'un petit espace. Chaque page y occupe encore la hauteur d'un A4 : le lot 3
 * de l'ADR 0022 l'empile à sa hauteur.
 */
export function notebookToSvg(title: string, content: unknown, images?: ImageData): string {
  const bodies = notebookSvgBodies(content, images);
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
