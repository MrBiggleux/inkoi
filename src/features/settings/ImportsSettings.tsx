import {
  FileSpreadsheet,
  FileText,
  FileUp,
  FolderOpen,
  Notebook,
  Package,
  Plug,
} from 'lucide-react';
import { lazy, Suspense, useRef, useState, type ReactNode } from 'react';
import notionLogo from '@/assets/connectors/notion.svg';
import { openManuscript } from '@/features/manuscript/open';
import { DictaphoneImport } from '@/features/voice/DictaphoneImport';
import { currentLocale, describeError, t as translate, useT, type MessageKey } from '@/i18n';
import { backend } from '@/lib/backend';
import {
  craftFolderTitle,
  notionFolderTitle,
  type NotionReport,
  type Reimport,
} from '@/lib/notionImport';
import { pickFiles } from '@/lib/files';
import type { GoodnotesBackup } from '@/lib/goodnotes';
import { isDemo } from '@/lib/platform';
import { importIntoCurrentSpace } from '@/store/spaces';
import { toast } from '@/store/toasts';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { NotionReportDialog } from './NotionReportDialog';
import { ReimportOptions } from './ReimportOptions';
import { GOODNOTES_TEXTS } from './reimportTexts';

// Fenêtre de l'import Goodnotes (#559) : chargée au premier choix d'une sauvegarde.
const GoodnotesImportDialog = lazy(() => import('./GoodnotesImportDialog'));

/**
 * Réglages › Imports : toutes les façons de faire entrer des notes dans Inkoi, réunies par
 * origine. Applications (Notion, Craft, Obsidian, Evernote, Google Keep, Google Docs, Apple Notes,
 * Goodnotes, OneNote, Word) puis fichiers (Markdown, texte,
 * classeurs Excel, notes vocales). Même règle partout : rien n'est écrasé, les pages arrivent dans un dossier daté
 * de l'espace affiché, un second import ne crée pas de doublon, et un rapport dit ce qui n'a pas
 * été converti tel quel. Tout se passe sur l'appareil, sans compte (sauf OneNote, connecteur).
 * Seule exception, à la demande : un second import depuis Craft ou depuis une sauvegarde Goodnotes
 * peut mettre à jour ce qui a déjà été importé, version d'avant gardée (`ReimportOptions`).
 */

/** Dossier daté qui reçoit un import (`{date}` dans la langue de l'interface). */
const datedTitle = (key: MessageKey) =>
  translate(key, {
    date: new Date().toLocaleDateString(currentLocale(), {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }),
  });

type Busy =
  | 'notion'
  | 'craft'
  | 'obsidian'
  | 'markdown'
  | 'evernote'
  | 'keep'
  | 'docs'
  | 'pdf'
  | 'xlsx'
  | 'goodnotes';

/**
 * Une origine d'import : nom, phrase d'accroche, boutons, réglages éventuels de l'import
 * (`options`) et marche à suivre repliable.
 */
function Source({
  icon,
  title,
  hint,
  howTo,
  options,
  children,
}: {
  icon: ReactNode;
  title: string;
  hint: string;
  howTo?: string;
  options?: ReactNode;
  children: ReactNode;
}) {
  const t = useT();
  return (
    <article className="import-source">
      <span className="import-source-icon" aria-hidden>
        {icon}
      </span>
      <div className="import-source-body">
        <h4>{title}</h4>
        <p className="hint">{hint}</p>
        <div className="data-actions">{children}</div>
        {options}
        {howTo && (
          <details className="import-howto">
            <summary>{t('settings.imports.howTo')}</summary>
            <p className="hint">{howTo}</p>
          </details>
        )}
      </div>
    </article>
  );
}

export function ImportsSettings() {
  const t = useT();
  const [busy, setBusy] = useState<Busy | null>(null);
  // Rapport du dernier import (même forme pour toutes les origines), avec le titre de sa fenêtre.
  const [report, setReport] = useState<{
    report: NotionReport;
    title?: string;
    reimportable?: boolean;
  } | null>(null);
  // Second import depuis Craft : mettre à jour les pages déjà importées (rien par défaut).
  const [reimport, setReimport] = useState<Reimport | undefined>(undefined);
  // Sauvegarde Goodnotes choisie (jeton et aperçu), et ce qu'un second import fait des carnets
  // déjà importés (rien par défaut).
  const [backup, setBackup] = useState<GoodnotesBackup | null>(null);
  const [goodnotesReimport, setGoodnotesReimport] = useState<Reimport | undefined>(undefined);
  // Le focus revient au bouton à la fermeture de la fenêtre (le bouton qui l'a ouverte n'est plus
  // là quand le bilan se ferme : sans cela, il tomberait sur la page).
  const backupButton = useRef<HTMLButtonElement>(null);

  const run = async (
    kind: Busy,
    task: () => Promise<NotionReport | null>,
    title?: string,
    reimportable?: boolean,
  ) => {
    setBusy(kind);
    try {
      const done = await task();
      if (!done) return;
      await importIntoCurrentSpace(done.folderId);
      // Pages mises à jour par un réimport : celles qui sont ouvertes se rechargent.
      await useWorkspace.getState().refresh(done.updatedIds ?? []);
      setReport({ report: done, title, reimportable });
    } catch (error) {
      toast(describeError(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const label = (kind: Busy, idle: string) => (busy === kind ? t('settings.data.importing') : idle);
  const markdown = (obsidian: boolean, folder: boolean) =>
    run(
      obsidian ? 'obsidian' : 'markdown',
      () =>
        backend.dataImportMarkdown(
          datedTitle(
            obsidian
              ? 'settings.imports.obsidianFolderTitle'
              : 'settings.imports.markdownFolderTitle',
          ),
          { obsidian, folder },
        ),
      t(obsidian ? 'settings.imports.obsidianReport' : 'settings.imports.markdownReport'),
    );

  // Sauvegarde Goodnotes (#559) : le dialogue natif rend un jeton et l'aperçu, puis la fenêtre
  // d'import suit l'avancement (`GoodnotesImportDialog`).
  const chooseBackup = async () => {
    setBusy('goodnotes');
    try {
      const chosen = await backend.goodnotesChoose();
      if (chosen) setBackup(chosen);
    } catch (error) {
      toast(describeError(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  // Apple Notes, et un cahier Goodnotes exporté seul : des PDF, un carnet chacun (`importPdfNotebooks`).
  const pdfs = () =>
    run(
      'pdf',
      async () => {
        const files = await pickFiles('application/pdf,.pdf');
        const { importPdfNotebooks } = await import('@/features/ink/pdfNotebooks');
        return importPdfNotebooks(files, datedTitle('settings.imports.pdfFolderTitle'), '📄');
      },
      t('settings.imports.pdfReport'),
    );
  const pdfButton = (
    <button className="btn" disabled={busy !== null} onClick={() => void pdfs()}>
      <FileUp size={15} aria-hidden /> {label('pdf', t('settings.imports.pdfImport'))}
    </button>
  );

  // Classeurs Excel (#20) : un tableur par fichier, lu dans l'interface (`xlsx.ts`).
  const workbooks = () =>
    run(
      'xlsx',
      async () => {
        const files = await pickFiles(
          '.xlsx,.xlsm,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        );
        const { importXlsxFiles } = await import('@/features/spreadsheet/importXlsx');
        return importXlsxFiles(files, datedTitle('settings.imports.xlsxFolderTitle'));
      },
      t('settings.imports.xlsxReport'),
    );

  const keep = (folder: boolean) =>
    run(
      'keep',
      () =>
        backend.dataImportKeep(datedTitle('settings.imports.keepFolderTitle'), {
          archiveTitle: t('settings.imports.keepArchive'),
          folder,
        }),
      t('settings.imports.keepReport'),
    );

  return (
    <div className="section imports-settings">
      <h3>{t('settings.imports.title')}</h3>
      <p className="hint">{t('settings.imports.hint')}</p>

      <h4 className="import-group">{t('settings.imports.appsTitle')}</h4>
      <Source
        icon={<img src={notionLogo} alt="" width={22} height={22} />}
        title="Notion"
        hint={t('settings.imports.notionHint')}
        howTo={t('settings.data.notionHint')}
      >
        <button
          className="btn"
          disabled={busy !== null}
          onClick={() => void run('notion', () => backend.dataImportNotion(notionFolderTitle()))}
        >
          <Package size={15} aria-hidden /> {label('notion', t('settings.data.notionImport'))}
        </button>
      </Source>
      <Source
        icon="✏️"
        title="Craft"
        hint={t('settings.imports.craftHint')}
        howTo={t('settings.data.craftHint')}
        options={
          <ReimportOptions value={reimport} onChange={setReimport} disabled={busy !== null} />
        }
      >
        {/* L'API d'abord : pour un espace entier, elle garde les sous-pages. */}
        <button className="btn" onClick={() => useUiStore.getState().openSettings('connectors')}>
          <Plug size={15} aria-hidden /> {t('settings.imports.craftApi')}
        </button>
        <button
          className="btn"
          disabled={busy !== null}
          onClick={() =>
            void run(
              'craft',
              () => backend.dataImportCraft(craftFolderTitle(), { reimport }),
              t('settings.data.craftReport'),
              true,
            )
          }
        >
          <Package size={15} aria-hidden /> {label('craft', t('settings.data.craftImport'))}
        </button>
      </Source>
      <Source
        icon="🔮"
        title="Obsidian"
        hint={t('settings.imports.obsidianHint')}
        howTo={t('settings.imports.obsidianHowTo')}
      >
        {!isDemo && (
          <button
            className="btn"
            disabled={busy !== null}
            onClick={() => void markdown(true, true)}
          >
            <FolderOpen size={15} aria-hidden />{' '}
            {label('obsidian', t('settings.imports.obsidianFolder'))}
          </button>
        )}
        <button className="btn" disabled={busy !== null} onClick={() => void markdown(true, false)}>
          <Package size={15} aria-hidden /> {t('settings.imports.obsidianZip')}
        </button>
      </Source>
      <Source
        icon="🐘"
        title="Evernote"
        hint={t('settings.imports.evernoteHint')}
        howTo={t('settings.imports.evernoteHowTo')}
      >
        <button
          className="btn"
          disabled={busy !== null}
          onClick={() =>
            void run(
              'evernote',
              () => backend.dataImportEvernote(datedTitle('settings.imports.evernoteFolderTitle')),
              t('settings.imports.evernoteReport'),
            )
          }
        >
          <FileUp size={15} aria-hidden /> {label('evernote', t('settings.imports.evernoteImport'))}
        </button>
      </Source>
      <Source
        icon="💡"
        title="Google Keep"
        hint={t('settings.imports.keepHint')}
        howTo={t('settings.imports.keepHowTo')}
      >
        <button className="btn" disabled={busy !== null} onClick={() => void keep(false)}>
          <Package size={15} aria-hidden /> {label('keep', t('settings.imports.keepZip'))}
        </button>
        {!isDemo && (
          <button className="btn" disabled={busy !== null} onClick={() => void keep(true)}>
            <FolderOpen size={15} aria-hidden /> {t('settings.imports.keepFolder')}
          </button>
        )}
      </Source>
      <Source
        icon="📄"
        title="Google Docs"
        hint={t('settings.imports.docsHint')}
        howTo={t('settings.imports.docsHowTo')}
      >
        <button
          className="btn"
          disabled={busy !== null}
          onClick={() =>
            void run(
              'docs',
              () => backend.dataImportDocs(datedTitle('settings.imports.docsFolderTitle')),
              t('settings.imports.docsReport'),
            )
          }
        >
          <FileUp size={15} aria-hidden /> {label('docs', t('settings.imports.docsImport'))}
        </button>
      </Source>
      <Source
        icon="🗒️"
        title="Apple Notes"
        hint={t('settings.imports.appleNotesHint')}
        howTo={t('settings.imports.appleNotesHowTo')}
      >
        {pdfButton}
      </Source>
      <Source
        icon="✍️"
        title="Goodnotes"
        hint={t('goodnotes.hint')}
        howTo={t('goodnotes.howTo')}
        options={
          <ReimportOptions
            value={goodnotesReimport}
            onChange={setGoodnotesReimport}
            disabled={busy !== null}
            texts={GOODNOTES_TEXTS}
          />
        }
      >
        <button
          ref={backupButton}
          className="btn"
          disabled={busy !== null}
          onClick={() => void chooseBackup()}
        >
          <Package size={15} aria-hidden /> {label('goodnotes', t('goodnotes.chooseBackup'))}
        </button>
        <button className="btn" disabled={busy !== null} onClick={() => void pdfs()}>
          <FileUp size={15} aria-hidden /> {label('pdf', t('goodnotes.choosePdf'))}
        </button>
      </Source>
      <Source
        icon={<Notebook size={20} />}
        title="OneNote"
        hint={t('settings.imports.onenoteHint')}
      >
        <button className="btn" onClick={() => useUiStore.getState().openSettings('connectors')}>
          <Plug size={15} aria-hidden /> {t('settings.imports.onenoteOpen')}
        </button>
      </Source>
      <Source icon={<FileText size={20} />} title="Word" hint={t('manuscript.menuHint')}>
        <button className="btn" disabled={busy !== null} onClick={() => void openManuscript()}>
          <FileUp size={15} aria-hidden /> {t('manuscript.menu')}
        </button>
      </Source>

      <h4 className="import-group">{t('settings.imports.filesTitle')}</h4>
      <Source
        icon="📝"
        title={t('settings.imports.markdownTitle')}
        hint={t('settings.imports.markdownHint')}
      >
        <button
          className="btn"
          disabled={busy !== null}
          onClick={() => void markdown(false, false)}
        >
          <FileUp size={15} aria-hidden /> {label('markdown', t('settings.imports.markdownFiles'))}
        </button>
        {!isDemo && (
          <button
            className="btn"
            disabled={busy !== null}
            onClick={() => void markdown(false, true)}
          >
            <FolderOpen size={15} aria-hidden /> {t('settings.imports.markdownFolderPick')}
          </button>
        )}
      </Source>
      <Source
        icon={<FileSpreadsheet size={20} />}
        title={t('settings.imports.xlsxTitle')}
        hint={t('settings.imports.xlsxHint')}
      >
        <button className="btn" disabled={busy !== null} onClick={() => void workbooks()}>
          <FileUp size={15} aria-hidden /> {label('xlsx', t('settings.imports.xlsxFiles'))}
        </button>
      </Source>
      <DictaphoneImport />
      <p className="hint">{t('settings.imports.rule')}</p>

      {backup && (
        <Suspense fallback={null}>
          <GoodnotesImportDialog
            backup={backup}
            folderTitle={datedTitle('goodnotes.folderTitle')}
            reimport={goodnotesReimport}
            onClose={() => {
              setBackup(null);
              requestAnimationFrame(() => backupButton.current?.focus());
            }}
          />
        </Suspense>
      )}
      {report && (
        <NotionReportDialog
          title={report.title}
          report={report.report}
          reimportable={report.reimportable}
          onClose={() => setReport(null)}
          onOpen={() =>
            report.report.folderId && useWorkspace.getState().open(report.report.folderId)
          }
        />
      )}
    </div>
  );
}
