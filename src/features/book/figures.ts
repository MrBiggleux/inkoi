import { diagramSvg } from '@/features/diagram/svg';
import { readDiagram } from '@/features/diagram/ops';
import type { BlockRefIssue } from '@/features/editor/blockRefs';
import { calcParts, type PMNode } from '@/features/export/prosemirror';
import { svgToPng } from '@/features/export/rasterize';
import type { FrameIssue } from '@/features/export/whiteboardFrame';
import { withWhiteboardViews } from '@/features/export/whiteboardViews';
import { DRAWING_WIDTH } from '@/features/ink/drawingSvg';
import { drawingNodeSvg } from '@/features/ink/drawingTools';
import { PRINT } from '@/features/theme/contentColors';
import { t } from '@/i18n';
import type { BookFigure, RenderedFigure } from '@/lib/backend';
import { quoteIssueText } from './partHtml';

/*
 * Figures d'un livre (#700, #709) : le cœur compose le PDF et l'EPUB, mais seule l'interface sait
 * dessiner un tableau blanc, un diagramme ou un dessin. Il en donne la liste
 * (`backend.bookFigures`), avec ce qui se dit par une phrase (citation dont le bloc manque, vue de base,
 * portfolio) et les calculs, dont le cœur n'a pas le résultat (#718). Elles sont
 * rendues ici, une à une, par la chaîne des exports d'un document, et repartent avec la
 * demande d'export. Le cœur les place par leur clé : aucune règle d'ordre n'est refaite ici.
 */

/** Côté le plus long d'un diagramme ou d'un dessin en image, en pixels (300 points par pouce sur une page A4). */
const LONGEST_SIDE = 2400;

export interface BookFigures {
  /** Figures par clé, telles que le cœur les attend. */
  rendered: Record<string, RenderedFigure>;
  /** Blocs du livre remplacés par une phrase, et les parties où ils se trouvent. */
  missing: number;
  missingParts: string[];
  /** Images de tableau blanc dont la pièce jointe manque. */
  missingImages: number;
}

async function diagramFigure(attrs: Record<string, unknown>): Promise<RenderedFigure> {
  const read = readDiagram(attrs.diagram ?? null);
  const unavailable = { text: t('pages.book.export.diagramUnavailable') };
  if (!read.ok) return unavailable;
  const out = diagramSvg(read.diagram, 'print');
  // Un diagramme vide n'a rien à montrer, comme dans l'export d'un document.
  if (!out) return {};
  const scale = Math.min(3, LONGEST_SIDE / Math.max(out.width, out.height, 1));
  // Sur le papier de l'impression : une liseuse en mode nuit garde les traits sombres lisibles.
  const src = await svgToPng(out.svg, scale, PRINT.paper);
  if (!src) return unavailable;
  return {
    src,
    alt: t('exporting.diagram'),
    // Même règle que l'export d'un document (`docBlocks`).
    width: Math.min(100, Math.max(30, Math.round(out.width / 7))),
    ratio: out.height / out.width,
  };
}

async function drawingFigure(attrs: Record<string, unknown>): Promise<RenderedFigure> {
  const height = Number(attrs.height) || 360;
  let src: string | null = null;
  try {
    const svg = drawingNodeSvg(attrs);
    if (!svg) return {};
    const scale = LONGEST_SIDE / Math.max(DRAWING_WIDTH, height);
    src = await svgToPng(svg, scale, PRINT.paper);
  } catch {
    // Tracé abîmé : une phrase, plutôt qu'un livre qui ne s'exporte plus.
  }
  if (!src) return { text: t('pages.book.export.drawingUnavailable') };
  // Un dessin prend la largeur du texte, comme dans la page.
  return { src, alt: t('exporting.drawing'), width: 100, ratio: height / DRAWING_WIDTH };
}

/**
 * Ce que le livre dit d'un tableau qu'il ne peut pas montrer. Ces phrases sont imprimées : elles
 * s'adressent au lecteur, pas à l'auteur devant son écran (« pas encore arrivé sur cet
 * appareil »), et n'emploient que des signes présents dans les polices du livre.
 */
const BOARD_SENTENCES = {
  missing: 'missing',
  trashed: 'missing',
  notBoard: 'missing',
  frameGone: 'frameGone',
  empty: 'empty',
  newer: 'unreadable',
  unreadable: 'unreadable',
  awaiting: 'unreadable',
  tooLarge: 'unreadable',
} as const satisfies Record<FrameIssue, string>;

async function boardFigure(
  block: PMNode,
  signal: AbortSignal,
): Promise<{ figure: RenderedFigure; missingImages: number }> {
  const { content, missingImages } = await withWhiteboardViews(
    { type: 'doc', content: [block] },
    signal,
  );
  // Une image, ou le même bloc avec la raison de son absence (`withWhiteboardViews`).
  const { issue, src, alt, caption, width, ratio } = content.content[0].attrs as Record<
    string,
    never
  >;
  if (issue) {
    const sentence = BOARD_SENTENCES[issue as FrameIssue];
    return {
      figure: { text: t(`pages.book.export.boardUnavailable.${sentence}`) },
      missingImages: 0,
    };
  }
  return { figure: { src, alt, caption, width, ratio }, missingImages };
}

/** Rend les figures d'un livre, une à une (un seul canevas à la fois). Annulable. */
export async function renderBookFigures(
  figures: readonly BookFigure[],
  signal: AbortSignal,
  onProgress?: (done: number, total: number) => void,
): Promise<BookFigures> {
  const rendered: Record<string, RenderedFigure> = {};
  const parts = new Set<string>();
  let missing = 0;
  let missingImages = 0;
  for (const [done, { key, block, count, parts: where }] of figures.entries()) {
    signal.throwIfAborted();
    onProgress?.(done, figures.length);
    let figure: RenderedFigure;
    const attrs = block.attrs ?? {};
    if (block.type === 'diagram') figure = await diagramFigure(attrs);
    else if (block.type === 'drawing') figure = await drawingFigure(attrs);
    else if (block.type === 'calc') figure = { result: calcParts(block as PMNode).result };
    else if (block.type === 'databaseView' || block.type === 'portfolioView')
      // Leur contenu n'est pas dans la page (#718).
      figure = { text: t(`pages.book.export.viewUnavailable.${block.type}`) };
    else if (block.type === 'blockRef')
      figure = { text: quoteIssueText(attrs.issue as BlockRefIssue, String(attrs.title ?? '')) };
    else {
      const board = await boardFigure(block as PMNode, signal);
      figure = board.figure;
      missingImages += board.missingImages;
    }
    rendered[key] = figure;
    if (!figure.text) continue;
    missing += count;
    for (const part of where) parts.add(part);
  }
  signal.throwIfAborted();
  return { rendered, missing, missingParts: [...parts], missingImages };
}
