import { t } from '@/i18n';
import type { Page, PageKind } from '@/lib/types';
import { tableToCsv } from './csv';
import { exportFilename, pageHeading } from './filename';
import type { PageLook } from '@/features/appearance/model';
import { docToHtml, tablePageToHtml } from './html';
import { printLook, type PrintLook } from './printLook';
import { docToMarkdown, tablePageToMarkdown } from './markdown';
import { notebookImageData } from './notebookImages';
import { notebookToSvg } from './svg';
import { databaseDocument, pageTable } from './table';

export { printPage } from './print';

export type ExportFormat = 'pdf' | 'docx' | 'markdown' | 'html' | 'csv' | 'svg';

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
  svg: formatInfo('svg', 'svg', 'image/svg+xml'),
};

const FORMATS: Record<PageKind, ExportFormat[]> = {
  document: ['pdf', 'docx', 'markdown', 'html'],
  notebook: ['pdf', 'svg'],
  database: ['pdf', 'docx', 'markdown', 'html', 'csv'],
  spreadsheet: ['pdf', 'docx', 'markdown', 'html', 'csv'],
  folder: [],
  // Exports SVG, PNG et PDF des diagrammes : #124.
  diagram: [],
  // Portfolio : ses fichiers partent avec l'export complet des données (pièces jointes).
  portfolio: [],
};

export function exportFormatsFor(kind: PageKind): ExportFormat[] {
  return [...(FORMATS[kind] ?? [])];
}

export interface ExportResult {
  filename: string;
  mime: string;
  data: Blob;
}

async function render(
  page: Page,
  format: ExportFormat,
  mime: string,
  look?: PrintLook,
): Promise<Blob> {
  const heading = pageHeading(page);
  const text = (value: string) => new Blob([value], { type: mime });
  // Base dont les fiches ont un contenu (#163) : exportée comme un document (tableau, puis fiches).
  const document = format === 'csv' ? null : databaseDocument(page);
  if (document) page = { ...page, content: document };
  const tabular = !document && (page.kind === 'database' || page.kind === 'spreadsheet');

  switch (format) {
    case 'markdown':
      return text(
        tabular
          ? tablePageToMarkdown(heading, pageTable(page))
          : docToMarkdown(heading, page.content),
      );
    case 'html':
      return text(
        tabular
          ? tablePageToHtml(heading, pageTable(page))
          : docToHtml(heading, page.content, look),
      );
    case 'csv':
      return text(tableToCsv(pageTable(page)));
    case 'svg':
      return text(notebookToSvg(heading, page.content, await notebookImageData(page.content)));
    case 'docx': {
      const { docToDocx, docxBlob, tableToDocx } = await import('./docx');
      return docxBlob(
        tabular ? tableToDocx(heading, pageTable(page)) : docToDocx(heading, page.content),
      );
    }
    case 'pdf': {
      const pdf = await import('./pdf');
      const definition =
        page.kind === 'notebook'
          ? pdf.notebookToPdfDefinition(
              heading,
              page.content,
              await notebookImageData(page.content),
            )
          : tabular
            ? pdf.tableToPdfDefinition(heading, pageTable(page))
            : pdf.docToPdfDefinition(heading, page.content, look);
      return pdf.pdfBlob(definition);
    }
  }
}

/** Exporte une page dans un format compatible avec son type (voir `exportFormatsFor`). */
export async function exportPage(
  page: Page,
  format: ExportFormat,
  /** Apparence de la page (#315), reprise par les exports HTML et PDF d'un document. */
  look?: PageLook,
): Promise<ExportResult> {
  if (!exportFormatsFor(page.kind).includes(format)) {
    throw new Error(t('exporting.unavailable', { format: FORMAT_LABELS[format]?.label ?? format }));
  }
  const { extension, mime } = FORMAT_LABELS[format];
  const data = await render(
    page,
    format,
    mime,
    page.kind === 'document' ? printLook(look) : undefined,
  );
  return { filename: exportFilename(page.title, extension), mime, data };
}
