import { t } from '@/i18n';
import type { Page, PageKind } from '@/lib/types';
import { withPageTrees } from './pageTrees';
import { withBlockRefs } from './blockRefs';
import { withDatabaseCharts } from './databaseCharts';
import { withSheetCharts } from './sheetCharts';
import { withWhiteboardViews } from './whiteboardViews';
import { tableToCsv } from './csv';
import { exportFilename, pageHeading } from './filename';
import { withAttachmentImages } from './images';
import type { PageLook } from '@/features/appearance/model';
import {
  decorImageData,
  decorPointWidths,
  documentDecorations,
  notebookDecorations,
  pdfDecorImages,
} from './decorImages';
import { missingDecorations, type DecorImages } from './decorations';
import { docToHtml, tablePageToHtml } from './html';
import { printLook, type PrintLook } from './printLook';
import { docToMarkdown, tablePageToMarkdown } from './markdown';
import { notebookImageData, notebookPdfImageData, notebookPdfPages } from './notebookImages';
import { notebookToSvg } from './svg';
import { databaseDocument, pageTable, pageTables } from './table';
import type { SceneScope } from '@/features/whiteboard/scene';
import type { PngPlan } from './canvasLimit';

export { printPage } from './print';
export { unplacedDecorations } from './decorImages';
export {
  reportMissing,
  reportMissingDecorations,
  reportPreparingPrint,
  reportPrinted,
} from './decorNotice';

export type ExportFormat = 'pdf' | 'docx' | 'markdown' | 'html' | 'csv' | 'xlsx' | 'svg' | 'png';

/** Format d'export ; son libellé est un accesseur, traduit dans la langue courante à chaque lecture. */
function formatInfo(id: ExportFormat, extension: string, mime: string) {
  return {
    extension,
    mime,
    get label() {
      return t(`exporting.formats.${id}.label`);
    },
  };
}

export const FORMAT_LABELS: Record<
  ExportFormat,
  { readonly label: string; extension: string; mime: string }
> = {
  pdf: formatInfo('pdf', 'pdf', 'application/pdf'),
  docx: formatInfo(
    'docx',
    'docx',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ),
  markdown: formatInfo('markdown', 'md', 'text/markdown;charset=utf-8'),
  html: formatInfo('html', 'html', 'text/html;charset=utf-8'),
  csv: formatInfo('csv', 'csv', 'text/csv;charset=utf-8'),
  xlsx: formatInfo(
    'xlsx',
    'xlsx',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ),
  svg: formatInfo('svg', 'svg', 'image/svg+xml'),
  png: formatInfo('png', 'png', 'image/png'),
};

const FORMATS: Record<PageKind, ExportFormat[]> = {
  document: ['pdf', 'docx', 'markdown', 'html'],
  notebook: ['pdf', 'svg'],
  database: ['pdf', 'docx', 'markdown', 'html', 'csv'],
  // Classeur Excel (#20) : feuilles, formules, formats, couleurs et règles conditionnelles.
  spreadsheet: ['xlsx', 'pdf', 'docx', 'markdown', 'html', 'csv'],
  folder: [],
  // Diagrammes (#124) : image vectorielle, image et PDF, aux couleurs d'impression.
  diagram: ['svg', 'png', 'pdf'],
  // Portfolio : ses fichiers partent avec l'export complet des données (pièces jointes).
  portfolio: [],
  // Projet (C2.1) : une vue d'ensemble, rien à exporter seul ; ses pages s'exportent.
  project: [],
  // Tableau de bord (C6.1) : des chiffres calculés à l'ouverture, rien à exporter seul.
  dashboard: [],
  // Livre : PDF et EPUB du livre assemblé (L1.5, L1.6).
  book: [],
  // Tableau blanc (ADR 0023 § 8, lot W1.5) : tableau entier, un cadre ou la sélection ; le PDF a
  // une page par cadre.
  whiteboard: ['png', 'svg', 'pdf'],
};

export function exportFormatsFor(kind: PageKind): ExportFormat[] {
  return [...(FORMATS[kind] ?? [])];
}

export interface ExportResult {
  filename: string;
  mime: string;
  data: Blob;
  /**
   * Décorations dont l'image n'a pas pu être lue (#664, pièce jointe absente) : elles manquent
   * au fichier, et l'appelant le dit.
   */
  missingDecorations: number;
  /**
   * Pages d'un carnet sorties sans leur fond PDF (#669, PDF absent ou page illisible) : elles
   * sont blanches à sa place, et l'appelant le dit.
   */
  missingPdfPages: number;
  /**
   * Images d'un tableau blanc dont la pièce jointe manque ou ne se lit pas (lot W1.5) : leur place
   * reste vide, et l'appelant le dit.
   */
  missingImages: number;
  /**
   * Blocs « Tableau blanc » d'un document sortis sans image (lot W1.7 : tableau supprimé, cadre
   * absent…) : une phrase les remplace dans le fichier, et l'appelant le dit.
   */
  missingBoardViews: number;
  /** PNG d'un tableau blanc : sa taille, et pourquoi elle est réduite s'il y a lieu. */
  png?: PngPlan;
}

/** Ce qu'un export n'a pas pu reprendre, relevé pendant le rendu. */
interface Report {
  missingDecorations: number;
  missingPdfPages: number;
  missingImages: number;
  missingBoardViews: number;
  png?: PngPlan;
  /** Tableau blanc : ce qui s'exporte, ajouté au nom du fichier (un cadre, la sélection). */
  name?: string;
}

/** Ce qu'un export peut préciser au-delà du format. */
export interface ExportOptions {
  /** Tableau blanc : ce qui s'exporte (tableau entier par défaut). */
  scope?: SceneScope;
  /** Fenêtre fermée pendant le rendu : l'export s'arrête, rien n'est rendu. */
  signal?: AbortSignal;
}

/**
 * Images des décorations d'un carnet prêtes pour son PDF (#664) : lues, puis ramenées à la
 * résolution d'impression de leur plus grande pose, en couleurs opaques et masque d'opacité.
 */
async function notebookPdfDecor(content: unknown, report: Report): Promise<DecorImages> {
  const decorations = notebookDecorations(content);
  const read = await decorImageData(decorations);
  const ready = await pdfDecorImages(read.images, decorPointWidths(content));
  report.missingDecorations = missingDecorations(decorations, ready);
  return ready;
}

async function render(
  page: Page,
  format: ExportFormat,
  mime: string,
  report: Report,
  look?: PrintLook,
  options: ExportOptions = {},
): Promise<Blob> {
  const heading = pageHeading(page);
  // Tableau blanc (lot W1.5) : une seule scène pour les trois formats, chargée à la demande.
  if (page.kind === 'whiteboard') {
    const { exportWhiteboard } = await import('./whiteboard');
    const result = await exportWhiteboard(
      page.content,
      format as 'png' | 'svg' | 'pdf',
      options.scope ?? { kind: 'board' },
      heading,
      options.signal,
    );
    report.missingImages = result.missingImages;
    report.png = result.png;
    report.name = result.name;
    return result.data;
  }
  const text = (value: string) => new Blob([value], { type: mime });
  // Sommaire des pages (E1.2) : la branche de l'arbre au moment de l'export, en liste.
  page = await withBlockRefs(await withDatabaseCharts(await withSheetCharts(withPageTrees(page))));
  // Base dont les fiches ont un contenu (#163) : exportée comme un document (tableau, puis fiches).
  const document = format === 'csv' ? null : databaseDocument(page);
  if (document) page = { ...page, content: document };
  const tabular = !document && (page.kind === 'database' || page.kind === 'spreadsheet');
  // Images en pièces jointes (ADR 0020) : lues et incorporées, après les blocs cités d'autres
  // pages et le contenu des fiches. Word n'intègre que le PNG et le JPEG : le reste est redessiné.
  const rich = format === 'markdown' || format === 'html' || format === 'docx' || format === 'pdf';
  if (rich && !tabular && (page.kind === 'document' || document)) {
    // Blocs « Tableau blanc » (ADR 0023, lot W1.7) : l'image de chaque cadre cité, rendue par la
    // chaîne des exports du tableau ; ce qui manque est compté, le fichier sort quand même.
    const views = await withWhiteboardViews(page.content, options.signal);
    report.missingImages += views.missingImages;
    report.missingBoardViews = views.missingViews;
    page = {
      ...page,
      content: await withAttachmentImages(views.content, { redraw: format === 'docx' }),
    };
  }

  switch (format) {
    case 'markdown':
      return text(
        tabular
          ? tablePageToMarkdown(heading, pageTables(page))
          : docToMarkdown(heading, page.content),
      );
    case 'html': {
      if (tabular) return text(tablePageToHtml(heading, pageTables(page)));
      // Décorations d'un document (#664) : reprises par ce seul format, sur la colonne de texte.
      const decor = await decorImageData(documentDecorations(page.content));
      report.missingDecorations = decor.missing;
      return text(docToHtml(heading, page.content, look, decor.images));
    }
    case 'csv':
      return text(tableToCsv(pageTable(page)));
    case 'xlsx': {
      // Chargé à la demande : seul l'export d'un tableur en a besoin.
      const [{ workbookToXlsx }, { readWorkbook }] = await Promise.all([
        import('@/features/spreadsheet/xlsx'),
        import('@/features/spreadsheet/workbook'),
      ]);
      const workbook = readWorkbook(page.content, (n) =>
        t('spreadsheet.sheets.defaultName', { n }),
      );
      return new Blob([workbookToXlsx(workbook) as Uint8Array<ArrayBuffer>], { type: mime });
    }
    case 'png': {
      const [{ pageDiagramSvg }, { svgToPng }, { DIAGRAM_PRINT }] = await Promise.all([
        import('@/features/diagram/svg'),
        import('./rasterize'),
        import('@/features/theme/contentColors'),
      ]);
      // Deux pixels par unité du canevas : net à l'écran comme à l'impression.
      const png = await svgToPng(pageDiagramSvg(page.content).svg, 2, DIAGRAM_PRINT.fill);
      if (!png) throw new Error(t('exporting.pngUnavailable'));
      return await (await fetch(png)).blob();
    }
    case 'svg': {
      if (page.kind === 'diagram') {
        const { pageDiagramSvg } = await import('@/features/diagram/svg');
        return text(pageDiagramSvg(page.content).svg);
      }
      // Pages PDF (#108) : en images dans le SVG.
      const [images, pdf, decor] = await Promise.all([
        notebookImageData(page.content),
        notebookPdfImageData(page.content),
        decorImageData(notebookDecorations(page.content)),
      ]);
      report.missingDecorations = decor.missing;
      report.missingPdfPages = pdf.missing;
      return text(
        notebookToSvg(heading, page.content, new Map([...images, ...pdf.images]), decor.images),
      );
    }
    case 'docx': {
      const { docToDocx, docxBlob, tableToDocx } = await import('./docx');
      if (tabular) return docxBlob(tableToDocx(heading, pageTables(page)));
      // Dessins (#10) : rendus en PNG, que Word sait afficher.
      const { rasterizeDrawings } = await import('./rasterize');
      return docxBlob(docToDocx(heading, await rasterizeDrawings(page.content)));
    }
    case 'pdf': {
      const pdf = await import('./pdf');
      if (page.kind === 'diagram') {
        const { pageDiagramSvg } = await import('@/features/diagram/svg');
        return pdf.pdfBlob(pdf.diagramToPdfDefinition(heading, pageDiagramSvg(page.content)));
      }
      if (page.kind === 'notebook' && notebookPdfPages(page.content).length)
        return annotatedNotebookPdf(heading, page, pdf, report);
      // Carnet : chaque page à sa taille en points (ADR 0022 §5).
      if (page.kind === 'notebook')
        return pdf.notebookPdf(
          pdf.notebookToPdfDefinition(
            heading,
            page.content,
            await pdf.notebookPdfImages(await notebookImageData(page.content), page.content),
            { decor: await notebookPdfDecor(page.content, report) },
          ),
          page.content,
        );
      const definition = tabular ? pdf.tableToPdfDefinition(heading, pageTables(page)) : null;
      // Document : notes de bas de page mises en place en plusieurs passes (L1.1).
      return definition ? pdf.pdfBlob(definition) : pdf.docToPdfBlob(heading, page.content, look);
    }
  }
}

/**
 * Carnet portant des pages PDF (#108) : l'export habituel (zone du PDF laissée vide ; l'encre puis
 * les décorations, #664), puis les pages d'origine glissées dessous par pdf-lib, chaque page à sa
 * taille (ADR 0022 §5).
 */
async function annotatedNotebookPdf(
  heading: string,
  page: Page,
  pdf: typeof import('./pdf'),
  report: Report,
): Promise<Blob> {
  const definition = pdf.notebookToPdfDefinition(
    heading,
    page.content,
    await pdf.notebookPdfImages(await notebookImageData(page.content), page.content),
    { pdfUnder: true, decor: await notebookPdfDecor(page.content, report) },
  );
  const overlay = new Uint8Array(await (await pdf.pdfBlob(definition)).arrayBuffer());
  const [{ annotatedPdf }, { attachmentBytes }] = await Promise.all([
    import('./annotatedPdf'),
    import('@/features/ink/pdfDocument'),
  ]);
  const sources = new Map<string, Uint8Array>();
  for (const ref of new Set(notebookPdfPages(page.content).map((bg) => bg.ref))) {
    try {
      sources.set(ref, await attachmentBytes(ref));
    } catch {
      // PDF d'origine absent : sa zone reste blanche, les annotations sont gardées.
    }
  }
  const bytes = await annotatedPdf(page.content, overlay, sources, heading, report);
  return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' });
}

/** Exporte une page dans un format compatible avec son type (voir `exportFormatsFor`). */
export async function exportPage(
  page: Page,
  format: ExportFormat,
  /** Apparence de la page (#315), reprise par les exports HTML et PDF d'un document. */
  look?: PageLook,
  options: ExportOptions = {},
): Promise<ExportResult> {
  if (!exportFormatsFor(page.kind).includes(format)) {
    throw new Error(t('exporting.unavailable', { format: FORMAT_LABELS[format]?.label ?? format }));
  }
  const { extension, mime } = FORMAT_LABELS[format];
  const report: Report = {
    missingDecorations: 0,
    missingPdfPages: 0,
    missingImages: 0,
    missingBoardViews: 0,
  };
  const data = await render(
    page,
    format,
    mime,
    report,
    page.kind === 'document' ? printLook(look) : undefined,
    options,
  );
  const { name, ...rest } = report;
  const title = name ? `${page.title.trim() || t('exporting.untitled')} ${name}` : page.title;
  return { filename: exportFilename(title, extension), mime, data, ...rest };
}
