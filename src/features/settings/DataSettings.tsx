import { Archive, Download, FileInput, History, Upload } from 'lucide-react';
import { useEffect, useState } from 'react';
import { archiveFileName, importFolderTitle } from '@/lib/archive';
import { describeError } from '@/i18n';
import { backend } from '@/lib/backend';
import { exportLegacyWebData, hasLegacyWebData } from '@/lib/legacyWeb';
import { notionFolderTitle, type NotionReport } from '@/lib/notionImport';
import { isDemo } from '@/lib/platform';
import { toast } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import { NotionReportDialog } from './NotionReportDialog';

const count = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

/**
 * « Toutes mes données » : une archive ZIP avec toutes les pages, les réglages (sans aucun
 * secret) et les pièces jointes, et son import, qui n'écrase rien. Dans le navigateur, récupère
 * aussi les données de l'ancienne version web (IndexedDB, lue sans être modifiée).
 */
export function DataSettings() {
  const [busy, setBusy] = useState<'export' | 'import' | 'notion' | 'legacy' | null>(null);
  const [legacy, setLegacy] = useState(false);
  const [notionReport, setNotionReport] = useState<NotionReport | null>(null);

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
          `Archive enregistrée : ${count(manifest.pages, 'page', 'pages')}, ${count(manifest.attachments, 'pièce jointe', 'pièces jointes')}`,
          'success',
        );
    });

  const importArchive = () =>
    run('import', async () => {
      const report = await backend.dataImport(importFolderTitle());
      if (!report) return;
      await useWorkspace.getState().refresh([]);
      if (report.folderId) useWorkspace.getState().open(report.folderId);
      toast(
        report.pages
          ? count(report.pages, 'page importée', 'pages importées') +
              (report.skipped
                ? `, ${count(report.skipped, 'déjà présente', 'déjà présentes')}`
                : '')
          : 'Rien à importer : toutes ces pages sont déjà là',
        'success',
      );
    });

  const importNotion = () =>
    run('notion', async () => {
      const report = await backend.dataImportNotion(notionFolderTitle());
      if (!report) return;
      await useWorkspace.getState().refresh([]);
      setNotionReport(report);
    });

  const recoverLegacy = () =>
    run('legacy', async () => {
      const { blob, manifest } = await exportLegacyWebData();
      if (await backend.saveFile(archiveFileName().replace('notylus-', 'notylus-web-'), blob))
        toast(
          `Archive de la version web enregistrée : ${count(manifest.pages, 'page', 'pages')}`,
          'success',
        );
    });

  return (
    <div className="section data-settings">
      <h3>Toutes mes données</h3>
      <p className="hint">
        Une archive ZIP lisible sans Notylus : toutes vos pages, vos réglages et vos pièces jointes.
        Les clés et les jetons, rangés dans le trousseau du système, n'en font jamais partie.
        {isDemo && ' En démonstration, elle contient les pages simulées.'}
      </p>
      <div className="data-actions">
        <button className="btn primary" onClick={exportAll} disabled={busy !== null}>
          <Download size={15} />{' '}
          {busy === 'export' ? 'Export en cours…' : 'Exporter toutes mes données'}
        </button>
        <button className="btn" onClick={importArchive} disabled={busy !== null}>
          <Upload size={15} /> {busy === 'import' ? 'Import en cours…' : 'Importer une archive'}
        </button>
      </div>
      <p className="hint">
        L'import n'écrase rien : les pages arrivent dans un dossier « Données importées », une page
        déjà présente est gardée telle quelle, et vos réglages actuels restent en place. L'IA reste
        désactivée tant que vous ne l'avez pas choisie ici.
      </p>

      <h3>Importer depuis Notion</h3>
      <p className="hint">
        Dans Notion, ouvrez le menu ⋯ d'une page ou de l'espace, choisissez « Exporter », format «
        Markdown &amp; CSV » avec les sous-pages, puis choisissez ici le ZIP téléchargé (un gros
        export découpé en plusieurs parties est accepté tel quel). Aucun compte ni réseau : tout se
        passe sur cet appareil.
      </p>
      <div className="data-actions">
        <button className="btn" onClick={importNotion} disabled={busy !== null}>
          <FileInput size={15} />{' '}
          {busy === 'notion' ? 'Import en cours…' : 'Importer un export Notion'}
        </button>
      </div>
      <p className="hint">
        Même règle : rien n'est écrasé, les pages arrivent dans un dossier « Importé de Notion » et
        un second import ne crée pas de doublon. Ce qui ne se convertit pas tel quel est gardé en
        texte et listé dans le rapport.
      </p>
      {notionReport && (
        <NotionReportDialog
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
            <strong>Données de l'ancienne version web</strong>
          </div>
          <p className="muted">
            Ce navigateur garde des pages de la version web de Notylus, qui n'est plus maintenue.
            Récupérez-les dans une archive, puis importez-la dans l'application de bureau. Rien
            n'est effacé du navigateur.
          </p>
          <button className="btn" onClick={recoverLegacy} disabled={busy !== null}>
            <Archive size={15} />{' '}
            {busy === 'legacy' ? 'Récupération…' : 'Récupérer dans une archive'}
          </button>
        </div>
      )}
    </div>
  );
}
