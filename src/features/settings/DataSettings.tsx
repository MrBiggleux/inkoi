import { Archive, Download, FileInput, FileUp, History, Upload } from 'lucide-react';
import { useEffect, useState } from 'react';
import { archiveFileName } from '@/lib/archive';
import { currentLocale, describeError, t as translate, useT } from '@/i18n';
import { backend } from '@/lib/backend';
import { exportLegacyWebData, hasLegacyWebData } from '@/lib/legacyWeb';
import { openManuscript } from '@/features/manuscript/open';
import { craftFolderTitle, notionFolderTitle, type NotionReport } from '@/lib/notionImport';
import { isDemo } from '@/lib/platform';
import { toast } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import { currentSpace, importIntoCurrentSpace } from '@/store/spaces';
import { DictaphoneImport } from '@/features/voice/DictaphoneImport';
import { NotionReportDialog } from './NotionReportDialog';

/**
 * « Toutes mes données » : une archive ZIP avec toutes les pages, les réglages (sans aucun
 * secret) et les pièces jointes, et son import, qui n'écrase rien. Dans le navigateur, récupère
 * aussi les données de l'ancienne version web (IndexedDB, lue sans être modifiée).
 */
/** Dossier qui reçoit les pages d'une archive importée, daté dans la langue courante. */
const importFolderTitle = (date = new Date()) =>
  translate('notices.importFolder', {
    date: date.toLocaleDateString(currentLocale(), {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }),
  });

export function DataSettings() {
  const t = useT();
  const [busy, setBusy] = useState<'export' | 'import' | 'notion' | 'craft' | 'legacy' | null>(
    null,
  );
  const [legacy, setLegacy] = useState(false);
  // Rapport du dernier import Notion ou Craft (même forme), avec le titre de sa fenêtre.
  const [notionReport, setNotionReport] = useState<NotionReport | null>(null);
  const [reportTitle, setReportTitle] = useState<string | undefined>();

  useEffect(() => {
    if (isDemo) void hasLegacyWebData().then(setLegacy);
  }, []);

  const run = async (kind: NonNullable<typeof busy>, task: () => Promise<void>) => {
    setBusy(kind);
    try {
      await task();
    } catch (error) {
      toast(describeError(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const exportAll = () =>
    run('export', async () => {
      const manifest = await backend.dataExport(archiveFileName());
      if (manifest)
        toast(
          t('settings.data.exported', {
            pages: t('common.pages', { count: manifest.pages }),
            attachments: t('common.attachments', { count: manifest.attachments }),
          }),
          'success',
        );
    });

  const importArchive = () =>
    run('import', async () => {
      // Archive d'avant les espaces : dans l'espace affiché (E1.4) ; sinon, ses propres espaces.
      const report = await backend.dataImport(importFolderTitle(), currentSpace());
      if (!report) return;
      await useWorkspace.getState().refresh([]);
      if (report.folderId) useWorkspace.getState().open(report.folderId);
      toast(
        report.pages
          ? t('settings.data.imported', { count: report.pages }) +
              (report.skipped
                ? `, ${t('settings.data.alreadyThere', { count: report.skipped })}`
                : '')
          : t('settings.data.nothingToImport'),
        'success',
      );
    });

  const importNotion = () =>
    run('notion', async () => {
      const report = await backend.dataImportNotion(notionFolderTitle());
      if (!report) return;
      await importIntoCurrentSpace(report.folderId);
      await useWorkspace.getState().refresh([]);
      setReportTitle(undefined);
      setNotionReport(report);
    });

  const importCraft = () =>
    run('craft', async () => {
      const report = await backend.dataImportCraft(craftFolderTitle());
      if (!report) return;
      await importIntoCurrentSpace(report.folderId);
      await useWorkspace.getState().refresh([]);
      setReportTitle(t('settings.data.craftReport'));
      setNotionReport(report);
    });

  const recoverLegacy = () =>
    run('legacy', async () => {
      const { blob, manifest } = await exportLegacyWebData();
      if (await backend.saveFile(archiveFileName().replace('inkoi-', 'inkoi-web-'), blob))
        toast(
          t('settings.data.legacySaved', { pages: t('common.pages', { count: manifest.pages }) }),
          'success',
        );
    });

  return (
    <div className="section data-settings">
      <h3>{t('settings.data.title')}</h3>
      <p className="hint">
        {t('settings.data.hint')}
        {isDemo && ` ${t('settings.data.demoNote')}`}
      </p>
      <div className="data-actions">
        <button className="btn primary" onClick={exportAll} disabled={busy !== null}>
          <Download size={15} />{' '}
          {busy === 'export' ? t('settings.data.exporting') : t('settings.data.export')}
        </button>
        <button className="btn" onClick={importArchive} disabled={busy !== null}>
          <Upload size={15} />{' '}
          {busy === 'import' ? t('settings.data.importing') : t('settings.data.import')}
        </button>
      </div>
      <p className="hint">{t('settings.data.importHint')}</p>

      <h3>{t('settings.data.notionTitle')}</h3>
      <p className="hint">{t('settings.data.notionHint')}</p>
      <div className="data-actions">
        <button className="btn" onClick={importNotion} disabled={busy !== null}>
          <FileInput size={15} />{' '}
          {busy === 'notion' ? t('settings.data.importing') : t('settings.data.notionImport')}
        </button>
      </div>
      <p className="hint">{t('settings.data.notionRule')}</p>

      <h3>{t('settings.data.craftTitle')}</h3>
      <p className="hint">{t('settings.data.craftHint')}</p>
      <div className="data-actions">
        <button className="btn" onClick={importCraft} disabled={busy !== null}>
          <FileInput size={15} />{' '}
          {busy === 'craft' ? t('settings.data.importing') : t('settings.data.craftImport')}
        </button>
      </div>
      <p className="hint">{t('settings.data.craftRule')}</p>

      <h3>{t('manuscript.title')}</h3>
      <p className="hint">{t('manuscript.menuHint')}</p>
      <div className="data-actions">
        <button className="btn" onClick={() => void openManuscript()} disabled={busy !== null}>
          <FileUp size={15} /> {t('manuscript.menu')}
        </button>
      </div>

      <DictaphoneImport />
      {notionReport && (
        <NotionReportDialog
          title={reportTitle}
          report={notionReport}
          onClose={() => setNotionReport(null)}
          onOpen={() =>
            notionReport.folderId && useWorkspace.getState().open(notionReport.folderId)
          }
        />
      )}

      {legacy && (
        <div className="card data-legacy">
          <div className="data-legacy-head">
            <History size={16} aria-hidden />
            <strong>{t('settings.data.legacyTitle')}</strong>
          </div>
          <p className="muted">{t('settings.data.legacyHint')}</p>
          <button className="btn" onClick={recoverLegacy} disabled={busy !== null}>
            <Archive size={15} />{' '}
            {busy === 'legacy'
              ? t('settings.data.legacyRecovering')
              : t('settings.data.legacyRecover')}
          </button>
        </div>
      )}
    </div>
  );
}
