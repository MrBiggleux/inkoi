import { readDecorations, type Decoration } from '@/features/decor/model';
import { pageSize } from '@/features/ink/pageSize';
import { PAGE_WIDTH } from '@/features/ink/strokes';
import { readNotebook } from '@/lib/notebook';
import type { Page } from '@/lib/types';
import { decodedSize, rasterPixels } from './decorRaster';
import { missingDecorations, type DecorImage, type DecorImages } from './decorations';
import { blobDataUrl, imageBlob } from './images';
import { printPixels, readPngHeader, splitAlpha } from './pdfImages';

/**
 * Images des décorations (#664), lues pour un export : pièce jointe → image en `data:` et sa
 * taille propre. Chaque pièce jointe est lue une fois, quel que soit le nombre de fois où elle
 * est posée ; une image absente ou illisible est omise et comptée (`missing`), jamais une erreur.
 */

/** Décorations de toutes les pages d'un carnet. */
export const notebookDecorations = (content: unknown): Decoration[] =>
  readNotebook(content).pages.flatMap((page) => readDecorations(page.decorations));

/** Décorations d'un document (attribut de son nœud racine, `decoratedDocument.ts`). */
export const documentDecorations = (content: unknown): Decoration[] =>
  readDecorations((content as { attrs?: { decorations?: unknown } } | null)?.attrs?.decorations);

/**
 * Nombre de décorations qu'un export autre que le HTML d'un document ne reprend pas (#664) :
 * celles d'un document, et celles du contenu des fiches d'une base. Leur place est libre sur la
 * colonne de texte de l'écran ; un PDF, un Word ou une feuille imprimée ont leur propre mise en
 * page. La fenêtre d'export le dit avant l'export (`ExportDialog`).
 */
export function unplacedDecorations(page: Page): number {
  if (page.kind === 'document') return documentDecorations(page.content).length;
  if (page.kind !== 'database') return 0;
  const rows = (page.content as { rows?: { content?: unknown }[] } | null)?.rows;
  return Array.isArray(rows)
    ? rows.reduce((n, row) => n + documentDecorations(row?.content).length, 0)
    : 0;
}

/** Taille d'un SVG : ses attributs `width` et `height`, sinon son `viewBox`. */
export function svgSize(source: string): { width: number; height: number } | null {
  const root = new DOMParser().parseFromString(source, 'image/svg+xml').documentElement;
  if (root.localName !== 'svg') return null;
  const length = (name: string) => {
    const value = /^\s*([\d.]+)(px)?\s*$/.exec(root.getAttribute(name) ?? '');
    return value ? Number(value[1]) : 0;
  };
  const box = (root.getAttribute('viewBox') ?? '')
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  const [width, height] = [length('width') || box[2], length('height') || box[3]];
  return width > 0 && height > 0 ? { width, height } : null;
}

/**
 * Taille propre d'une image : l'en-tête d'un PNG, sinon ce que le navigateur en décode (JPEG,
 * WebP, SVG), sinon les attributs d'un SVG (sans navigateur, ou s'il ne lui donne pas de taille).
 */
async function naturalSize(blob: Blob, href: string) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const png = readPngHeader(bytes);
  if (png) return { width: png.width, height: png.height };
  const decoded = await decodedSize(href);
  if (decoded) return decoded;
  return blob.type === 'image/svg+xml' ? svgSize(new TextDecoder().decode(bytes)) : null;
}

async function readDecorImage(ref: string): Promise<DecorImage | null> {
  try {
    const blob = await imageBlob(ref);
    if (!blob) return null;
    const href = await blobDataUrl(blob);
    const size = await naturalSize(blob, href);
    return size ? { href, ...size } : null;
  } catch {
    // Pièce jointe absente ou illisible : la page s'exporte sans elle.
    return null;
  }
}

export interface DecorRead {
  images: Map<string, DecorImage>;
  /** Décorations posées dont l'image n'a pas pu être lue. */
  missing: number;
}

/** Images des décorations données, lues une fois chacune. */
export async function decorImageData(decorations: readonly Decoration[]): Promise<DecorRead> {
  const images = await readDecorImages(
    decorations.filter((d) => d.type === 'image').map((d) => d.ref),
  );
  return { images, missing: missingDecorations(decorations, images) };
}

/** Images des pièces jointes données, lues une fois chacune ; une image illisible est omise. */
export async function readDecorImages(
  refs: Iterable<string>,
  signal?: AbortSignal,
): Promise<Map<string, DecorImage>> {
  const images = new Map<string, DecorImage>();
  // Une à la fois : une image tient en mémoire le temps d'être encodée.
  for (const ref of new Set(refs)) {
    signal?.throwIfAborted();
    const image = await readDecorImage(ref);
    if (image) images.set(ref, image);
  }
  return images;
}

/**
 * Largeur la plus grande, en points, à laquelle chaque image est posée dans le PDF d'un carnet :
 * une unité de page vaut la largeur de la page en points sur `PAGE_WIDTH`.
 */
export function decorPointWidths(content: unknown): Map<string, number> {
  const widths = new Map<string, number>();
  for (const page of readNotebook(content).pages) {
    const unit = pageSize(page).points.width / PAGE_WIDTH;
    for (const d of readDecorations(page.decorations))
      if (d.type === 'image') widths.set(d.ref, Math.max(widths.get(d.ref) ?? 0, d.size * unit));
  }
  return widths;
}

/**
 * Images des décorations prêtes pour pdfmake : chacune redessinée à la résolution d'impression
 * de sa plus grande pose (jamais agrandie, sauf un SVG, qui n'a pas de pixels à lui), puis écrite
 * en couleurs opaques et masque d'opacité (`splitAlpha`). pdfkit n'a alors aucun PNG transparent
 * à décompresser (ce qu'il ferait dans un Worker que la CSP refuse, `pdfImages.ts`). Une image
 * qu'on ne peut pas redessiner (pas de canevas) est omise.
 */
export async function pdfDecorImages(
  images: DecorImages,
  pointWidths: ReadonlyMap<string, number>,
): Promise<Map<string, DecorImage>> {
  const ready = new Map<string, DecorImage>();
  for (const [ref, image] of images) {
    const wanted = printPixels(pointWidths.get(ref) ?? 0);
    if (!wanted) continue;
    const vector = image.href.startsWith('data:image/svg+xml');
    const width = Math.max(1, Math.round(vector ? wanted : Math.min(wanted, image.width)));
    const height = Math.max(1, Math.round((width * image.height) / image.width));
    const pixels = await rasterPixels(image.href, width, height);
    if (!pixels) continue;
    const { color, alpha } = splitAlpha(pixels, width, height);
    ready.set(ref, { href: color, alpha, width, height });
  }
  return ready;
}
