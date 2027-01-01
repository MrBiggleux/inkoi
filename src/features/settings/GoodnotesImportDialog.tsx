import { FolderTree, Loader2, NotebookPen } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { formatSize } from '@/lib/attachments';
import { backend } from '@/lib/backend';
import type { GoodnotesBackup, GoodnotesProgress, GoodnotesReport } from '@/lib/goodnotes';
import type { Reimport } from '@/lib/notionImport';
import { describeError, useT } from '@/i18n';
import { importIntoCurrentSpace } from '@/store/spaces';
import { toast } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import { GoodnotesReportDialog } from './GoodnotesReportDialog';
import '@/features/connectors/notion.css';
import './goodnotes.css';

type Phase =
  | { kind: 'confirm' }
  | { kind: 'running'; opId: string; progress: GoodnotesProgress | null; cancelling: boolean }
  | { kind: 'done'; report: GoodnotesReport };

/**
 * Import d'une sauvegarde Goodnotes (#559), après son choix dans la boîte de dialogue : aperçu de
 * ce qu'elle contient et de ce qui sera repris, puis import carnet par carnet avec l'avancement
 * (carnet en cours, pages lues) et l'annulation, puis le bilan. Toute la règle est dans le cœur
 * (`inkoi_core::goodnotes`) : l'interface ne fait que montrer.
 *
 * Astuce React : `useRef` garde l'import en cours d'un rendu à l'autre sans en provoquer un (comme
 * un champ privé d'un composant Angular) ; l'effet de nettoyage l'interrompt si la fenêtre se ferme.
 */
export default function GoodnotesImportDialog({
  backup,
  folderTitle,
  reimport,
  onClose,
}: {
  backup: GoodnotesBackup;
  folderTitle: string;
  reimport?: Reimport;
  onClose: () => void;
}) {
  const t = useT();
  const [phase, setPhase] = useState<Phase>({ kind: 'confirm' });
  const running = useRef<string | null>(null);

  const start = async () => {
    const opId = crypto.randomUUID();
    running.current = opId;
    setPhase({ kind: 'running', opId, progress: null, cancelling: false });
    try {
      const report = await backend.goodnotesImport(
        {
          opId,
          token: backup.token,
          folderTitle,
          untitled: t('goodnotes.untitled'),
          reimport,
        },
        (progress) =>
          setPhase((current) => (current.kind === 'running' ? { ...current, progress } : current)),
      );
      await importIntoCurrentSpace(report.folderId);
      // Carnets mis à jour par un réimport : ceux qui sont ouverts se rechargent.
      await useWorkspace.getState().refresh(report.updatedIds);
      setPhase({ kind: 'done', report });
    } catch (error) {
      toast(describeError(error), 'error');
      onClose();
    } finally {
      running.current = null;
    }
  };

  const cancel = () => {
    if (phase.kind !== 'running') return;
    setPhase({ ...phase, cancelling: true });
    void backend.goodnotesCancel(phase.opId);
  };

  // Fenêtre fermée pendant l'import : il est interrompu (les carnets arrivés restent, complets).
  useEffect(() => {
    return () => {
      if (running.current) void backend.goodnotesCancel(running.current);
    };
  }, []);

  if (phase.kind === 'done')
    return (
      <GoodnotesReportDialog
        report={phase.report}
        onClose={onClose}
        onOpen={() => phase.report.folderId && useWorkspace.getState().open(phase.report.folderId)}
      />
    );

  const progress = phase.kind === 'running' ? phase.progress : null;
  return (
    <Modal
      open
      onClose={phase.kind === 'running' ? cancel : onClose}
      title={t('goodnotes.dialog.title')}
      className="goodnotes-import"
      footer={
        phase.kind === 'running' ? (
          <button className="btn" onClick={cancel} disabled={phase.cancelling}>
            {phase.cancelling ? t('goodnotes.dialog.cancelling') : t('goodnotes.dialog.cancel')}
          </button>
        ) : (
          <>
            <button className="btn" onClick={onClose}>
              {t('common.close')}
            </button>
            <button className="btn primary" onClick={() => void start()} autoFocus>
              {t('goodnotes.dialog.import')}
            </button>
          </>
        )
      }
    >
      <div className="modal-body">
        <div className="goodnotes-backup">
          <span className="goodnotes-backup-name" title={backup.name}>
            {backup.name}
          </span>
          <span className="goodnotes-backup-facts">
            <span>
              <NotebookPen size={15} aria-hidden />{' '}
              {t('goodnotes.dialog.notebooks', { count: backup.notebooks })}
            </span>
            <span>
              <FolderTree size={15} aria-hidden />{' '}
              {t('goodnotes.dialog.folders', { count: backup.folders })}
            </span>
            <span>{formatSize(backup.bytes)}</span>
          </span>
        </div>
        {phase.kind === 'confirm' && (
          <>
            <p>{t('goodnotes.dialog.taken')}</p>
            <p className="hint">{t('goodnotes.dialog.notYet')}</p>
          </>
        )}
        {phase.kind === 'running' && (
          <div className="notion-import-status" role="status">
            <p>
              <Loader2 size={16} className="spin" aria-hidden />
              <span className="goodnotes-progress-title">
                {progress
                  ? t('goodnotes.dialog.progress', {
                      notebook: progress.notebook,
                      notebooks: progress.notebooks,
                      title: progress.title || t('goodnotes.untitled'),
                    })
                  : t('goodnotes.dialog.preparing')}
              </span>
            </p>
            <progress
              aria-label={t('goodnotes.dialog.title')}
              max={progress ? progress.notebooks : 1}
              value={
                progress
                  ? progress.notebook -
                    1 +
                    (progress.pages ? progress.pagesDone / progress.pages : 0)
                  : 0
              }
            />
            {progress && progress.pages > 0 && (
              <p className="faint">
                {t('goodnotes.dialog.pages', { done: progress.pagesDone, total: progress.pages })}
              </p>
            )}
            <p className="hint">{t('goodnotes.dialog.runningHint')}</p>
          </div>
        )}
      </div>
    </Modal>
  );
}
