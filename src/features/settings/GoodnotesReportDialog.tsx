import { CheckCircle2, CircleSlash, FolderOpen, TriangleAlert } from 'lucide-react';
import { useMemo } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { useT } from '@/i18n';
import { notTakenTotal, type GoodnotesIssue, type GoodnotesReport } from '@/lib/goodnotes';
import { lineText, notTakenText } from './goodnotesReport';
import './goodnotes.css';

/**
 * Bilan d'un import Goodnotes, au format des autres imports (`NotionReportDialog`) : ce qui a été
 * créé, puis chaque carnet et ce qu'il est devenu, ce qui n'est pas encore repris (tracés,
 * textes, images), ce qui est à vérifier et, si l'import a été interrompu, ce qui n'a pas été
 * traité. Rien ne se passe en silence.
 */
export function GoodnotesReportDialog({
  report,
  onClose,
  onOpen,
}: {
  report: GoodnotesReport;
  onClose: () => void;
  onOpen?: () => void;
}) {
  const t = useT();
  const summary = [
    t('goodnotes.report.notebooks', { count: report.notebooks }) +
      (report.notebookPages
        ? ` (${t('goodnotes.report.pages', { count: report.notebookPages })})`
        : ''),
    report.folders && t('goodnotes.report.folders', { count: report.folders }),
    report.attachments && t('goodnotes.report.attachments', { count: report.attachments }),
    report.attachmentsReused && t('goodnotes.report.reused', { count: report.attachmentsReused }),
    report.updated && t('goodnotes.report.updated', { count: report.updated }),
    report.kept && t('goodnotes.report.kept', { count: report.kept }),
    report.unchanged && t('goodnotes.report.unchanged', { count: report.unchanged }),
    report.skipped && t('goodnotes.report.skipped', { count: report.skipped }),
  ].filter(Boolean);
  // Astuce React : `useMemo` ne regroupe les remarques qu'à l'arrivée d'un nouveau bilan.
  const groups = useMemo(() => {
    const byCode = new Map<GoodnotesIssue['code'], GoodnotesIssue[]>();
    for (const issue of report.issues)
      byCode.set(issue.code, [...(byCode.get(issue.code) ?? []), issue]);
    return [...byCode];
  }, [report]);
  const notTaken = report.lines.filter((l) => notTakenTotal(l.notTaken) > 0);
  const interrupted = report.cancelled || report.stopped !== null;

  return (
    <Modal
      open
      onClose={onClose}
      title={t('goodnotes.report.title')}
      className="notion-report goodnotes-report"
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
              <FolderOpen size={15} /> {t('goodnotes.report.openPages')}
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
        {report.notebooks + report.updated + report.kept + report.unchanged + report.skipped ===
          0 && <p className="muted">{t('goodnotes.report.nothing')}</p>}
        {interrupted && (
          <p className="goodnotes-report-stopped" role="status">
            <TriangleAlert size={16} aria-hidden />{' '}
            {report.stopped
              ? t('goodnotes.report.diskFull')
              : t('goodnotes.report.cancelled', { count: report.remaining.length })}
          </p>
        )}
        {report.updated > 0 && <p className="muted">{t('goodnotes.report.versionsKept')}</p>}

        {report.lines.length > 0 && (
          <section aria-labelledby="goodnotes-report-lines">
            <h4 id="goodnotes-report-lines" className="notion-report-title">
              {t('goodnotes.report.linesTitle')}
            </h4>
            <ul className="goodnotes-report-list" tabIndex={0}>
              {report.lines.map((line, index) => (
                <li key={index} data-status={line.status}>
                  <span className="goodnotes-report-name" title={line.path}>
                    {line.title}
                  </span>
                  <span className="goodnotes-report-detail">{lineText(line, t)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {notTaken.length > 0 && (
          <section aria-labelledby="goodnotes-report-not-taken">
            <h4 id="goodnotes-report-not-taken" className="notion-report-title">
              <CircleSlash size={16} aria-hidden /> {t('goodnotes.report.notTakenTitle')}
            </h4>
            <p className="goodnotes-report-total">{notTakenText(report.notTaken, t)}</p>
            <p className="hint">{t('goodnotes.report.notTakenHint')}</p>
            <ul className="goodnotes-report-list" tabIndex={0}>
              {notTaken.map((line, index) => (
                <li key={index}>
                  <span className="goodnotes-report-name" title={line.path}>
                    {line.title}
                  </span>
                  <span className="goodnotes-report-detail">{notTakenText(line.notTaken, t)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {groups.length > 0 && (
          <section aria-labelledby="goodnotes-report-issues">
            <h4 id="goodnotes-report-issues" className="notion-report-title">
              <TriangleAlert size={16} aria-hidden /> {t('goodnotes.report.issuesTitle')}
            </h4>
            <div className="notion-report-issues" tabIndex={0}>
              {groups.map(([code, issues]) => (
                <div key={code} className="notion-report-group">
                  <strong>
                    {t(`goodnotes.report.issues.${code}`)} ({issues.length})
                  </strong>
                  <ul>
                    {issues.map((issue, index) => (
                      <li key={index}>
                        {issue.page && <span className="notion-report-page">{issue.page}</span>}
                        {issue.detail && <code>{issue.detail}</code>}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
              {report.issuesOmitted > 0 && (
                <p className="muted">
                  {t('settings.notionReport.more', { count: report.issuesOmitted })}
                </p>
              )}
            </div>
          </section>
        )}

        {report.remaining.length > 0 && (
          <section aria-labelledby="goodnotes-report-remaining">
            <h4 id="goodnotes-report-remaining" className="notion-report-title">
              {t('goodnotes.report.remainingTitle')}
            </h4>
            <ul className="goodnotes-report-list" tabIndex={0}>
              {report.remaining.map((path) => (
                <li key={path}>
                  <span className="goodnotes-report-name" title={path}>
                    {path}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </Modal>
  );
}
