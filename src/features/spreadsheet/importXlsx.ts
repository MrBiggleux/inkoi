import { currentLocale, t } from '@/i18n';
import { backend } from '@/lib/backend';
import type { NotionReport } from '@/lib/notionImport';
import { toast } from '@/store/toasts';
import { readXlsx, XLSX_LIMITS, XlsxError } from './xlsx';

/**
 * Import de classeurs Excel (`.xlsx`, aussi produits par LibreOffice, Numbers ou Google Sheets) :
 * chaque fichier devient un tableur de plusieurs feuilles, dans un dossier daté. Les formules sont
 * écrites dans la langue de l'interface. Rend le même bilan que les autres imports ; `null` si
 * aucun fichier n'a pu être lu.
 */
export async function importXlsxFiles(
  files: readonly File[],
  folderTitle: string,
): Promise<NotionReport | null> {
  if (!files.length) return null;
  const english = !currentLocale().startsWith('fr');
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
      const { content, truncated } = readXlsx(new Uint8Array(await file.arrayBuffer()), english);
      report.folderId ??= (
        await backend.createPage({ parentId: null, title: folderTitle, icon: '📊', kind: 'folder' })
      ).id;
      const page = await backend.createPage({
        parentId: report.folderId,
        title: file.name.replace(/\.xls[xm]$/i, ''),
        icon: null,
        kind: 'spreadsheet',
      });
      await backend.updatePage(page.id, { content });
      report.pages++;
      if (truncated.length)
        toast(
          t('spreadsheet.xlsx.truncated', {
            file: file.name,
            sheets: truncated.join(', '),
            rows: XLSX_LIMITS.rows,
            cols: XLSX_LIMITS.cols,
          }),
        );
    } catch (error) {
      const code = error instanceof XlsxError ? error.code : 'invalid';
      toast(`${file.name} — ${t(`spreadsheet.xlsx.errors.${code}`)}`, 'error');
    }
  }
  return report.pages ? report : null;
}
