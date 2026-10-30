import { CheckCircle2, FolderOpen, TriangleAlert } from 'lucide-react';
import { useMemo } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { ISSUE_LABELS, type ImportIssue, type NotionReport } from '@/lib/notionImport';

const count = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

/**
 * Rapport d'un import Notion : ce qui a été créé, puis ce qui n'a pas pu être converti tel quel,
 * regroupé par nature. Rien n'est perdu : chaque remarque dit où retrouver le contenu.
 */
export function NotionReportDialog({
  report,
  onClose,
  onOpen,
}: {
  report: NotionReport;
  onClose: () => void;
  /** Ouvre le dossier des pages importées. */
  onOpen?: () => void;
}) {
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

  const summary = [
    count(report.pages, 'page créée', 'pages créées'),
    report.databases &&
      `${count(report.databases, 'base', 'bases')} (${count(report.rows, 'ligne', 'lignes')})`,
    report.attachments && count(report.attachments, 'pièce jointe', 'pièces jointes'),
    report.skipped && count(report.skipped, 'page déjà importée', 'pages déjà importées'),
  ].filter(Boolean);

  return (
    <Modal
      open
      onClose={onClose}
      title="Import depuis Notion"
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
              <FolderOpen size={15} /> Ouvrir les pages importées
            </button>
          )}
          <button className="btn" onClick={onClose}>
            Fermer
          </button>
        </>
      }
    >
      <div className="modal-body">
        <p className="notion-report-summary">
          <CheckCircle2 size={18} aria-hidden /> {summary.join(' · ')}
        </p>
        {!report.pages && !report.skipped && <p className="muted">Rien à importer.</p>}
        {report.skipped > 0 && !report.pages && (
          <p className="muted">
            Ces pages sont déjà là : elles n'ont pas été remplacées. Supprimez-les d'abord pour les
            importer à nouveau.
          </p>
        )}
        {groups.length === 0 ? (
          report.pages > 0 && <p className="muted">Tout a été converti.</p>
        ) : (
          <section aria-labelledby="notion-report-issues">
            <h4 id="notion-report-issues" className="notion-report-title">
              <TriangleAlert size={16} aria-hidden /> À vérifier
            </h4>
            <p className="hint">
              Ces éléments n'ont pas pu être convertis tels quels. Leur contenu est gardé dans la
              page, en texte ou en pièce jointe.
            </p>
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
              {report.issuesOmitted > 0 && (
                <p className="muted">
                  … et {count(report.issuesOmitted, 'autre remarque', 'autres remarques')}.
                </p>
              )}
            </div>
          </section>
        )}
      </div>
    </Modal>
  );
}
