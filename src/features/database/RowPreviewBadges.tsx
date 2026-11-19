import { memo } from 'react';
import { CheckSquare, Ticket } from 'lucide-react';
import { useT } from '@/i18n';
import type { RowPreview } from '@/lib/rowContent';

/**
 * Aperçu du contenu d'une carte (#163) : avancement des cases à cocher et tickets liés, lus dans
 * l'aperçu calculé par le moteur (le contenu lui-même n'est pas chargé).
 */
export const RowPreviewBadges = memo(function RowPreviewBadges({
  preview,
}: {
  preview: RowPreview | null | undefined;
}) {
  const t = useT();
  if (!preview || (!preview.tasks && !preview.tickets?.length)) return null;
  const [done, total] = preview.tasks ?? [0, 0];
  return (
    <div className="card-preview">
      {total > 0 && (
        <span
          className={`card-tasks${done === total ? ' complete' : ''}`}
          title={t('database.row.tasksProgress', { done, total })}
        >
          <CheckSquare size={12} aria-hidden />
          {done}/{total}
          <span className="card-tasks-bar" aria-hidden>
            <span style={{ width: `${Math.round((done / total) * 100)}%` }} />
          </span>
        </span>
      )}
      {preview.tickets?.map((ticket) => (
        <span
          key={`${ticket.kind}:${ticket.key}`}
          className="card-ticket"
          data-category={ticket.category ?? undefined}
          title={
            ticket.status
              ? t('database.row.ticketStatus', { key: ticket.key, status: ticket.status })
              : ticket.key
          }
        >
          <Ticket size={12} aria-hidden />
          {ticket.key}
          {ticket.status && <span className="card-ticket-status">{ticket.status}</span>}
        </span>
      ))}
    </div>
  );
});
