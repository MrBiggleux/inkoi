import { memo } from 'react';
import { CheckSquare, CircleCheck, CircleDot, CircleSlash, Ticket } from 'lucide-react';
import { useT } from '@/i18n';
import type { RowPreview, RowTicket } from '@/lib/rowContent';

type T = ReturnType<typeof useT>;

/** Statut lisible d'un ticket : celui de Jira tel quel, l'état d'une issue GitHub traduit. */
function statusText(ticket: RowTicket, t: T): string | null {
  if (ticket.kind !== 'github' || !ticket.status) return ticket.status;
  return ticket.status === 'open'
    ? t('github.issues.state.open')
    : ticket.status === 'not-planned'
      ? t('github.issues.state.notPlanned')
      : t('github.issues.state.closed');
}

/** Icône d'un ticket : Jira, ou l'état d'une issue GitHub. */
function TicketIcon({ ticket }: { ticket: RowTicket }) {
  if (ticket.kind !== 'github') return <Ticket size={12} aria-hidden />;
  const Icon =
    ticket.status === 'closed'
      ? CircleCheck
      : ticket.status === 'not-planned'
        ? CircleSlash
        : CircleDot;
  return <Icon size={12} aria-hidden />;
}

/**
 * Tickets d'une ligne (Jira, issues GitHub), avec leur statut : sur les cartes et sur les
 * éléments de la chronologie (roadmap, C3.6). Lu dans l'aperçu gardé : visible hors ligne.
 */
export const RowTickets = memo(function RowTickets({
  tickets,
  compact = false,
}: {
  tickets: readonly RowTicket[] | undefined;
  /** Icône seule (le détail en infobulle et pour les lecteurs d'écran) : ligne de chronologie. */
  compact?: boolean;
}) {
  const t = useT();
  if (!tickets?.length) return null;
  return (
    <>
      {tickets.map((ticket) => {
        const status = statusText(ticket, t);
        return (
          <span
            key={`${ticket.kind}:${ticket.key}`}
            className="card-ticket"
            data-kind={ticket.kind}
            data-category={ticket.category ?? undefined}
            title={
              status ? t('database.row.ticketStatus', { key: ticket.key, status }) : ticket.key
            }
          >
            <TicketIcon ticket={ticket} />
            {compact ? (
              <span className="sr-only">
                {status ? t('database.row.ticketStatus', { key: ticket.key, status }) : ticket.key}
              </span>
            ) : (
              <>
                {ticket.key}
                {status && <span className="card-ticket-status">{status}</span>}
              </>
            )}
          </span>
        );
      })}
    </>
  );
});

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
      <RowTickets tickets={preview.tickets} />
    </div>
  );
});
