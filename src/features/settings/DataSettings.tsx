import { Archive, Download, History, Upload } from 'lucide-react';
import { useEffect, useState } from 'react';
import { archiveFileName } from '@/lib/archive';
import { currentLocale, describeError, t as translate, useT } from '@/i18n';
import { backend } from '@/lib/backend';
import { exportLegacyWebData, hasLegacyWebData } from '@/lib/legacyWeb';
import { isDemo } from '@/lib/platform';
import { toast } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import { currentSpace } from '@/store/spaces';
import { useUiStore } from '@/store/ui';
import { AttachmentsSettings } from '@/features/attachments/AttachmentsSettings';
import { LightenSettings } from '@/features/lighten/LightenSettings';
import { importSummary } from './importSummary';
import { StorageSettings } from './StorageSettings';
import { VersionSettings } from './VersionSettings';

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
  const [busy, setBusy] = useState<'export' | 'import' | 'legacy' | null>(null);
  const [legacy, setLegacy] = useState(false);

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
      // Astuce React : le texte se compose dans une fonction pure, hors du composant
      // (`importSummary`). Elle se teste sans rien rendre, comme un service Angular sans TestBed.
      const summary = importSummary(report, t);
      toast(summary.text, summary.quiet ? 'success' : 'info');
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

      <VersionSettings />
      <LightenSettings />
      <StorageSettings />
      <AttachmentsSettings />

      <p className="hint">
        {t('settings.data.importsMoved')}{' '}
        <button
          type="button"
          className="link-button"
          onClick={() => useUiStore.getState().openSettings('imports')}
        >
          {t('settings.sections.imports')}
        </button>
      </p>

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
