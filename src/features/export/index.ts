import type { Page, PageKind } from '@/lib/types';
import { tableToCsv } from './csv';
import { exportFilename, pageHeading } from './filename';
import { docToHtml, tablePageToHtml } from './html';
import { docToMarkdown, tablePageToMarkdown } from './markdown';
import { notebookToSvg } from './svg';
import { pageTable } from './table';

export { printPage } from './print';

export type ExportFormat = 'pdf' | 'docx' | 'markdown' | 'html' | 'csv' | 'svg';

export const FORMAT_LABELS: Record<
  ExportFormat,
  { label: string; extension: string; mime: string }
> = {
  pdf: { label: 'PDF', extension: 'pdf', mime: 'application/pdf' },
  docx: {
    label: 'Word (.docx)',
    extension: 'docx',
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  },
  markdown: { label: 'Markdown', extension: 'md', mime: 'text/markdown;charset=utf-8' },
  html: { label: 'Page web (HTML)', extension: 'html', mime: 'text/html;charset=utf-8' },
  csv: { label: 'CSV (tableur)', extension: 'csv', mime: 'text/csv;charset=utf-8' },
  svg: { label: 'Image vectorielle (SVG)', extension: 'svg', mime: 'image/svg+xml' },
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

async function render(page: Page, format: ExportFormat, mime: string): Promise<Blob> {
  const heading = pageHeading(page);
  const text = (value: string) => new Blob([value], { type: mime });
  const tabular = page.kind === 'database' || page.kind === 'spreadsheet';

  switch (format) {
    case 'markdown':
      return text(
        tabular
          ? tablePageToMarkdown(heading, pageTable(page))
          : docToMarkdown(heading, page.content),
      );
    case 'html':
      return text(
        tabular ? tablePageToHtml(heading, pageTable(page)) : docToHtml(heading, page.content),
      );
    case 'csv':
      return text(tableToCsv(pageTable(page)));
    case 'svg':
      return text(notebookToSvg(heading, page.content));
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
          ? pdf.notebookToPdfDefinition(heading, page.content)
          : tabular
            ? pdf.tableToPdfDefinition(heading, pageTable(page))
            : pdf.docToPdfDefinition(heading, page.content);
      return pdf.pdfBlob(definition);
    }
  }
}

/** Exporte une page dans un format compatible avec son type (voir `exportFormatsFor`). */
export async function exportPage(page: Page, format: ExportFormat): Promise<ExportResult> {
  if (!exportFormatsFor(page.kind).includes(format)) {
    throw new Error(
      `Export « ${FORMAT_LABELS[format]?.label ?? format} » indisponible pour ce type de page.`,
    );
  }
  const { extension, mime } = FORMAT_LABELS[format];
  const data = await render(page, format, mime);
  return { filename: exportFilename(page.title, extension), mime, data };
}
