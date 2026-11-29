import { CheckCircle2, FolderOpen, ShieldCheck, TriangleAlert } from 'lucide-react';
import { useMemo, type ReactNode } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { useT } from '@/i18n';
import {
  ISSUE_LABELS,
  type ImportIssue,
  type ImportIssueCode,
  type NotionReport,
} from '@/lib/notionImport';

/** Remarques d'un réimport : ce qui a été gardé tel quel, pas un défaut de conversion. */
const KEPT_CODES: ReadonlySet<ImportIssueCode> = new Set([
  'keptModified',
  'missingInSource',
  'attachmentDropped',
]);

/**
 * Rapport d'un import Notion : ce qui a été créé, puis ce qui n'a pas pu être converti tel quel,
 * regroupé par nature. Rien n'est perdu : chaque remarque dit où retrouver le contenu.
 *
 * Réimport (Craft) : s'y ajoutent les pages mises à jour, gardées parce que modifiées dans Inkoi
 * et inchangées, et la liste de ce qui a été gardé tel quel.
 */
export function NotionReportDialog({
  report,
  onClose,
  onOpen,
  title,
  reimportable,
}: {
  report: NotionReport;
  onClose: () => void;
  /** Ouvre le dossier des pages importées. */
  onOpen?: () => void;
  /** Titre de la fenêtre (même rapport pour l'import OneNote, #299). */
  title?: string;
  /** L'origine sait mettre à jour les pages déjà importées (Craft) : le rapport le rappelle. */
  reimportable?: boolean;
}) {
  const t = useT();
  // Astuce React : `useMemo` recalcule le regroupement seulement si le rapport change (comme un
  // `computed` Angular), pas à chaque rendu de la fenêtre.
  const groups = useMemo(() => {
    const byCode = new Map<ImportIssue['code'], ImportIssue[]>();
    for (const issue of report.issues) {
      const list = byCode.get(issue.code) ?? [];
      list.push(issue);
      byCode.set(issue.code, list);
    }
    return [...byCode];
  }, [report]);
  const toCheck = groups.filter(([code]) => !KEPT_CODES.has(code));
  const keptAsIs = groups.filter(([code]) => KEPT_CODES.has(code));
  const [updated, kept, unchanged] = [report.updated ?? 0, report.kept ?? 0, report.unchanged ?? 0];
  const reimported = updated + kept + unchanged > 0;

  const summary = [
    t('settings.notionReport.pagesCreated', { count: report.pages }),
    updated && t('settings.notionReport.updated', { count: updated }),
    kept && t('settings.notionReport.kept', { count: kept }),
    unchanged && t('settings.notionReport.unchanged', { count: unchanged }),
    report.databases &&
      t('settings.notionReport.databases', {
        count: report.databases,
        rows: t('settings.notionReport.rows', { count: report.rows }),
      }),
    report.attachments && t('common.attachments', { count: report.attachments }),
    report.skipped && t('settings.notionReport.skipped', { count: report.skipped }),
  ].filter(Boolean);

  return (
    <Modal
      open
      onClose={onClose}
      title={title ?? t('settings.notionReport.title')}
      className="notion-report"
      footer={
        <>
          {onOpen && report.folderId && (
            <button
              className="btn primary"
              onClick={() => {
                onOpen();
                onClose();
              }}
            >
              <FolderOpen size={15} /> {t('settings.notionReport.openPages')}
            </button>
          )}
          <button className="btn" onClick={onClose}>
            {t('common.close')}
          </button>
        </>
      }
    >
      <div className="modal-body">
        <p className="notion-report-summary">
          <CheckCircle2 size={18} aria-hidden /> {summary.join(' · ')}
        </p>
        {!report.pages && !report.skipped && !reimported && (
          <p className="muted">{t('settings.notionReport.nothing')}</p>
        )}
        {report.skipped > 0 && !report.pages && (
          <p className="muted">
            {t(
              reimportable
                ? 'settings.notionReport.alreadyThereUpdate'
                : 'settings.notionReport.alreadyThere',
            )}
          </p>
        )}
        {reimported && !report.pages && !updated && !kept && (
          <p className="muted">{t('settings.notionReport.upToDate')}</p>
        )}
        {updated > 0 && <p className="muted">{t('settings.notionReport.versionsKept')}</p>}
        {keptAsIs.length > 0 && (
          <section aria-labelledby="notion-report-kept">
            <h4 id="notion-report-kept" className="notion-report-title">
              <ShieldCheck size={16} aria-hidden /> {t('settings.notionReport.keptTitle')}
            </h4>
            <p className="hint">{t('settings.notionReport.keptHint')}</p>
            <IssueGroups groups={keptAsIs} />
          </section>
        )}
        {toCheck.length === 0 ? (
          report.pages + updated > 0 && (
            <p className="muted">{t('settings.notionReport.allConverted')}</p>
          )
        ) : (
          <section aria-labelledby="notion-report-issues">
            <h4 id="notion-report-issues" className="notion-report-title">
              <TriangleAlert size={16} aria-hidden /> {t('settings.notionReport.toCheck')}
            </h4>
            <p className="hint">{t('settings.notionReport.toCheckHint')}</p>
            <IssueGroups groups={toCheck}>
              {report.issuesOmitted > 0 && (
                <p className="muted">
                  {t('settings.notionReport.more', { count: report.issuesOmitted })}
                </p>
              )}
            </IssueGroups>
          </section>
        )}
      </div>
    </Modal>
  );
}

/** Remarques regroupées par nature : la page, puis le détail (lien, fichier, sous-page). */
function IssueGroups({
  groups,
  children,
}: {
  groups: [ImportIssueCode, ImportIssue[]][];
  children?: ReactNode;
}) {
  return (
    <div className="notion-report-issues" tabIndex={0}>
      {groups.map(([code, issues]) => (
        <div key={code} className="notion-report-group">
          <strong>
            {ISSUE_LABELS[code]} ({issues.length})
          </strong>
          <ul>
            {issues.map((issue, index) => (
              <li key={index}>
                <span className="notion-report-page">{issue.page}</span>
                {issue.detail && <code>{issue.detail}</code>}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {children}
    </div>
  );
}
