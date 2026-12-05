import { FileText, Loader2, Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { NotionReportDialog } from '@/features/settings/NotionReportDialog';
import { ReimportOptions } from '@/features/settings/ReimportOptions';
import { describeError, useLocale, useT } from '@/i18n';
import {
  cancelCraftImport,
  craftDocuments,
  importFromCraft,
  sortDocuments,
  type CraftDocument,
  type CraftProgress,
} from '@/lib/craft';
import { craftFolderTitle, type NotionReport, type Reimport } from '@/lib/notionImport';
import { relativeTime } from '@/lib/time';
import { importIntoCurrentSpace } from '@/store/spaces';
import { toast } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import { SelectionButtons } from './SelectionButtons';
import './notion.css';
import { foldedIncludes, foldQuery } from '@/lib/fold';

type Phase =
  | { kind: 'loading' }
  | { kind: 'choose'; documents: CraftDocument[] }
  | { kind: 'running'; opId: string; progress: CraftProgress | null; cancelling: boolean }
  | { kind: 'done'; report: NotionReport };

const NONE: CraftDocument[] = [];

/**
 * Choix des documents Craft à importer (liste à cases), puis import au débit permis par Craft,
 * avec progression, annulation et rapport. Un document déjà importé n'est pas réécrit (il compte
 * parmi les pages ignorées du rapport), sauf si l'on demande sa mise à jour : les réglages du
 * réimport n'apparaissent que si l'espace a des documents déjà importés.
 */
export default function CraftImportDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const locale = useLocale();
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState('');
  // Documents déjà importés : les mettre à jour (rien par défaut).
  const [reimport, setReimport] = useState<Reimport | undefined>(undefined);
  const pages = useWorkspace((s) => s.pages);
  const imported = useMemo(() => new Set(pages.map((p) => p.id)), [pages]);
  const running = useRef<string | null>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  // Documents de l'espace, lus une fois à l'ouverture.
  useEffect(() => {
    let alive = true;
    craftDocuments()
      .then((documents) => alive && setPhase({ kind: 'choose', documents }))
      .catch((error: unknown) => {
        toast(describeError(error), 'error');
        if (alive) close.current();
      });
    return () => {
      alive = false;
    };
  }, []);

  const documents = phase.kind === 'choose' ? phase.documents : NONE;
  const someImported = useMemo(
    () => documents.some((d) => d.pageId !== null && imported.has(d.pageId)),
    [documents, imported],
  );
  const shown = useMemo(() => {
    const needle = foldQuery(filter);
    const sorted = sortDocuments(documents, locale);
    return needle ? sorted.filter((d) => foldedIncludes(d.title, needle)) : sorted;
  }, [documents, filter, locale]);

  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const start = async () => {
    const chosen = documents
      .filter((d) => selected.has(d.id))
      .map((d) => ({ id: d.id, title: d.title }));
    const opId = crypto.randomUUID();
    running.current = opId;
    setPhase({ kind: 'running', opId, progress: null, cancelling: false });
    try {
      const report = await importFromCraft(
        { opId, documents: chosen, folderTitle: craftFolderTitle(), reimport },
        (progress) =>
          setPhase((current) => (current.kind === 'running' ? { ...current, progress } : current)),
      );
      await importIntoCurrentSpace(report.folderId);
      // Pages mises à jour par un réimport : celles qui sont ouvertes se rechargent.
      await useWorkspace.getState().refresh(report.updatedIds ?? []);
      setPhase({ kind: 'done', report });
    } catch (error) {
      toast(describeError(error), 'error');
      setPhase({ kind: 'choose', documents });
    } finally {
      running.current = null;
    }
  };

  const cancel = () => {
    if (phase.kind !== 'running') return;
    setPhase({ ...phase, cancelling: true });
    void cancelCraftImport(phase.opId);
  };

  // Fermée pendant l'import : l'import est interrompu (rien n'est écrit).
  useEffect(() => {
    return () => {
      if (running.current) void cancelCraftImport(running.current);
    };
  }, []);

  if (phase.kind === 'done')
    return (
      <NotionReportDialog
        report={phase.report}
        title={t('craft.import.reportTitle')}
        reimportable
        onClose={onClose}
        onOpen={() => phase.report.folderId && useWorkspace.getState().open(phase.report.folderId)}
      />
    );

  return (
    <Modal
      open
      onClose={phase.kind === 'running' ? cancel : onClose}
      title={t('craft.import.title')}
      className="notion-import"
      resizable="craft-import"
      footer={
        phase.kind === 'running' ? (
          <button className="btn" onClick={cancel} disabled={phase.cancelling}>
            {phase.cancelling ? t('craft.import.cancelling') : t('craft.import.cancel')}
          </button>
        ) : (
          <>
            <span className="notion-import-count" aria-live="polite">
              {t('craft.import.selected', { count: selected.size })}
            </span>
            <button className="btn" onClick={onClose}>
              {t('common.close')}
            </button>
            <button
              className="btn primary"
              onClick={() => void start()}
              disabled={phase.kind !== 'choose' || selected.size === 0}
            >
              {t('craft.import.import')}
            </button>
          </>
        )
      }
    >
      <div className="modal-body">
        {phase.kind === 'loading' && (
          <p className="notion-import-status">
            <Loader2 size={16} className="spin" aria-hidden /> {t('craft.import.loading')}
          </p>
        )}
        {phase.kind === 'running' && (
          <div className="notion-import-status" role="status">
            <p>
              <Loader2 size={16} className="spin" aria-hidden />{' '}
              {phase.progress && phase.progress.pending > 0
                ? t('craft.import.progress', {
                    done: phase.progress.done,
                    total: phase.progress.done + phase.progress.pending,
                    title: phase.progress.title || t('craft.import.untitled'),
                  })
                : t('craft.import.preparing')}
            </p>
            <progress
              max={phase.progress ? phase.progress.done + phase.progress.pending : 1}
              value={phase.progress?.done ?? 0}
            />
            <p className="hint">{t('craft.import.rateHint')}</p>
          </div>
        )}
        {phase.kind === 'choose' && (
          <>
            <p className="hint">{t('craft.import.chooseHint')}</p>
            <div className="notion-import-toolbar">
              <label className="notion-import-filter">
                <Search size={15} aria-hidden />
                <input
                  className="input"
                  type="search"
                  placeholder={t('craft.import.filter')}
                  aria-label={t('craft.import.filter')}
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                />
              </label>
              <SelectionButtons
                onSelectAll={() =>
                  setSelected((current) => new Set([...current, ...shown.map((d) => d.id)]))
                }
                onClear={() => setSelected(new Set())}
                disabled={documents.length === 0}
                canClear={selected.size > 0}
              />
            </div>
            {documents.length === 0 ? (
              <p className="muted">{t('craft.import.empty')}</p>
            ) : (
              <ul className="notion-tree" aria-label={t('craft.import.listLabel')}>
                {shown.map((doc) => (
                  <li key={doc.id}>
                    <div className="notion-tree-row">
                      <label>
                        <input
                          type="checkbox"
                          checked={selected.has(doc.id)}
                          onChange={() => toggle(doc.id)}
                        />
                        <span className="notion-tree-icon" aria-hidden>
                          <FileText size={15} />
                        </span>
                        <span className="notion-tree-title">
                          {doc.title || t('craft.import.untitled')}
                        </span>
                        {doc.pageId && imported.has(doc.pageId) && (
                          <span className="connector-badge">
                            {t('craft.import.alreadyImported')}
                          </span>
                        )}
                        {doc.lastModified && (
                          <span className="faint craft-modified">
                            {relativeTime(doc.lastModified)}
                          </span>
                        )}
                      </label>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {someImported && <ReimportOptions value={reimport} onChange={setReimport} />}
          </>
        )}
      </div>
    </Modal>
  );
}
