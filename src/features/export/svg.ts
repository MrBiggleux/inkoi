import { paperSvg } from '@/features/ink/paper';
import { outlineToSvgPath, PAGE_WIDTH, paintOrder, strokeOutline } from '@/features/ink/strokes';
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
import { decorPrint, PAPER_PALETTES } from '@/features/theme/contentColors';
import { decorationsSvg, type DecorImages } from './decorations';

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
  /**
   * Images des décorations (#664), lues par `decorImageData` (ou `pdfDecorImages` pour un PDF).
   * Sans elles, seuls les motifs intégrés sont dessinés.
   */
  decor?: DecorImages;
  /** Dessin remis à pdfmake : texte des tampons dans une police standard du PDF. */
  pdf?: boolean;
  /**
   * Pages réunies dans un seul fichier (SVG, HTML) : une image de décoration posée sur plusieurs
   * pages n'y est définie qu'une fois, par la première. Sans cela, chaque page se suffit.
   */
  oneFile?: boolean;
  /** Définitions déjà écrites dans le fichier (tenu par `notebookSheets`). */
  defined?: Set<string>;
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
 * Une page : fond de papier, images et textes (#107), tracés, puis décorations (#664, au-dessus
 * de l'encre), en unités de page, **à la taille de la page** (`pageSize`, ADR 0022 §1) : son papier et la place de son fond PDF en
 * viennent. C'est aussi le dessin des miniatures de la comparaison de versions. `images` :
 * données des images, lues par `notebookImageData` (sans elles, les images sont omises).
 *
 * Les exports posent ce dessin sur une feuille à la taille de la page (`notebookSheets`, ADR 0022
 * §5, lot 3).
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
  // Décorations (#664) : dessinées en dernier, donc au-dessus de l'encre, comme à l'écran.
  const decor = decorationsSvg(page.decorations, {
    images: options.decor,
    palette: decorPrint(paperColor),
    pdf: options.pdf,
    defined: options.defined,
  });
  return (
    background +
    (objects ? `<g class="objects">${objects}</g>` : '') +
    `<g class="ink">${strokes}</g>` +
    decor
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

/** Une page d'un carnet prête pour un export : son dessin, et sa taille (`pageSize`). */
export interface NotebookSheet {
  readonly body: string;
  readonly size: PageSize;
}

/**
 * Pages d'un carnet (#2), dans l'ordre, chacune avec sa taille (ADR 0022 §5) : les exports SVG,
 * HTML et PDF posent chaque dessin sur une feuille à cette taille. La page doit être complète
 * (`fullPage`) : une page dont les tracés n'ont pas été lus sortirait vide.
 */
export function notebookSheets(
  content: unknown,
  images?: ImageData,
  options?: NotebookSvgOptions,
): NotebookSheet[] {
  const notebook = readNotebook(content);
  const shared = options?.oneFile ? new Set<string>() : null;
  return notebook.pages.map((page) => ({
    body: notebookPageSvgBody(notebook, page, images, {
      ...options,
      defined: shared ?? new Set<string>(),
    }),
    size: pageSize(page),
  }));
}

/** Corps SVG de chaque page d'un carnet, dans l'ordre (comparaison de versions, essais). */
export function notebookSvgBodies(
  content: unknown,
  images?: ImageData,
  options?: NotebookSvgOptions,
): string[] {
  return notebookSheets(content, images, options).map((sheet) => sheet.body);
}

/** Espace entre deux pages d'un SVG de plusieurs pages, en unités de page. */
const PAGE_GAP = 40;

/** Millimètres d'une longueur en points (1/72 de pouce). */
const toMm = (points: number) => (points * 25.4) / 72;

/**
 * Dimensions physiques d'un SVG de carnet, en millimètres entiers : la largeur de sa page la plus
 * large, et la hauteur `height` (en unités) à la même échelle. L'échelle est celle d'avant le
 * lot 3, tirée d'un A4 en portrait (210 mm de large, 297 mm pour sa hauteur en unités), puis
 * portée à la largeur du SVG : un carnet sans page à taille propre garde ses dimensions d'avant,
 * au millimètre près.
 */
function physicalSize(sizes: readonly PageSize[], height: number) {
  const a4 = pageSize(null);
  const a4Width = Math.round(toMm(a4.points.width));
  const a4Height = Math.round(toMm(a4.points.height));
  const width = Math.round(toMm(Math.max(...sizes.map((size) => size.points.width))));
  return { width, height: Math.round(((a4Height * height) / a4.height) * (width / a4Width)) };
}

/**
 * SVG autonome d'un carnet (ADR 0022 §5) : les pages l'une sous l'autre, à la même largeur,
 * chacune à sa hauteur, séparées d'un petit espace. Dimensions physiques : `physicalSize`.
 */
export function notebookToSvg(
  title: string,
  content: unknown,
  images?: ImageData,
  /** Images des décorations (#664), lues par `decorImageData`. */
  decor?: DecorImages,
): string {
  const sheets = notebookSheets(content, images, { decor, oneFile: true });
  let height = 0;
  const tops = sheets.map(({ size }, i) => {
    const top = i ? height + PAGE_GAP : 0;
    height = top + size.height;
    return top;
  });
  const pages =
    sheets.length === 1
      ? sheets[0].body
      : sheets
          .map(({ body }, i) => `<g transform="translate(0 ${num(tops[i])})">${body}</g>`)
          .join('');
  const mm = physicalSize(
    sheets.map((sheet) => sheet.size),
    height,
  );
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PAGE_WIDTH} ${num(height)}" width="${mm.width}mm" height="${mm.height}mm">` +
    `<title>${escapeXml(title)}</title>${pages}</svg>\n`
  );
}
