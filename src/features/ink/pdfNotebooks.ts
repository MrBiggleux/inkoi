import { t } from '@/i18n';
import { backend } from '@/lib/backend';
import { readNotebook } from '@/lib/notebook';
import type { NotionReport } from '@/lib/notionImport';
import { toast } from '@/store/toasts';
import { insertPdfPages } from './notebookPages';

/**
 * Import de PDF en carnets (Apple Notes, Goodnotes, Notability…) : ces applications n'exportent
 * leurs notes qu'en PDF. Chaque PDF devient un carnet, une page de carnet par page du PDF (#108),
 * prête à annoter, dans un dossier daté. Rend le même bilan que les autres imports ; `null` si
 * aucun PDF n'a pu être lu.
 */
export async function importPdfNotebooks(
  files: readonly File[],
  folderTitle: string,
  icon: string,
): Promise<NotionReport | null> {
  if (!files.length) return null;
  // pdf.js n'est chargé qu'ici, au premier PDF.
  const { importPdf, PdfTooLarge } = await import('./pdfDocument');
  const report: NotionReport = {
    pages: 0,
    databases: 0,
    rows: 0,
    attachments: 0,
    skipped: 0,
    folderId: null,
    issues: [],
    issuesOmitted: 0,
  };
  for (const file of files) {
    try {
      const backgrounds = await importPdf(file);
      report.folderId ??= (
        await backend.createPage({ parentId: null, title: folderTitle, icon, kind: 'folder' })
      ).id;
      const page = await backend.createPage({
        parentId: report.folderId,
        title: file.name.replace(/\.pdf$/i, ''),
        icon: null,
        kind: 'notebook',
      });
      const [content] = insertPdfPages(readNotebook(page.content), backgrounds);
      await backend.updatePage(page.id, { content });
      report.pages++;
      report.attachments++;
    } catch (error) {
      toast(
        `${file.name} — ${t(error instanceof PdfTooLarge ? 'ink.pdf.tooLarge' : 'ink.pdf.unreadable')}`,
        'error',
      );
    }
  }
  return report.pages ? report : null;
}
