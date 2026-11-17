import { AlertCircle, Bell, BellRing, CheckCircle2, Info, Trash2, X } from 'lucide-react';
import { useT } from '@/i18n';
import { relativeTime } from '@/lib/time';
import { useNow } from '@/lib/useNow';
import { useNotifications, type NotificationKind } from '@/store/notifications';
import { Popover, useAnchor } from './Popover';
import { EmptyState } from './Illustration';

const ICONS: Record<NotificationKind, typeof Info> = {
  info: Info,
  success: CheckCircle2,
  error: AlertCircle,
  reminder: BellRing,
};

/**
 * Cloche de la barre de titre (#73, reprise de Gitsune) : pastille du nombre de notifications
 * non lues, et l'historique de la session à relire à son rythme (toasts passés, notifications
 * des suivis). Les notifications sont marquées comme lues à la fermeture du panneau : les
 * nouvelles restent repérables pendant la lecture.
 */
export function NotificationCenter() {
  const t = useT();
  const items = useNotifications((s) => s.items);
  const panel = useAnchor();
  const unread = items.filter((n) => !n.read).length;
  const hasErrors = items.some((n) => !n.read && n.kind === 'error');

  const close = () => {
    panel.close();
    useNotifications.getState().markAllRead();
  };

  return (
    <>
      <button
        type="button"
        className={`icon-btn notification-bell${panel.anchor ? ' active' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={!!panel.anchor}
        title={
          unread
            ? t('shell.notifications.openUnread', { count: unread })
            : t('shell.notifications.title')
        }
        aria-label={
          unread
            ? t('shell.notifications.openUnread', { count: unread })
            : t('shell.notifications.title')
        }
        onClick={(e) => (panel.anchor ? close() : panel.open(e))}
      >
        <Bell size={16} />
        {unread > 0 && (
          <span className={`notification-badge${hasErrors ? ' error' : ''}`} aria-hidden>
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>
      <Popover
        anchor={panel.anchor}
        onClose={close}
        placement="bottom-end"
        className="notifications"
      >
        <NotificationList onClose={close} />
      </Popover>
    </>
  );
}

function NotificationList({ onClose }: { onClose: () => void }) {
  const t = useT();
  const items = useNotifications((s) => s.items);
  const { remove, clear } = useNotifications.getState();
  // Heure partagée : « il y a 2 minutes » se met à jour tant que le panneau est ouvert.
  const now = useNow();

  return (
    <div role="dialog" aria-label={t('shell.notifications.title')}>
      <header className="notifications-head">
        <h2>{t('shell.notifications.title')}</h2>
        {items.length > 0 && (
          <button type="button" className="btn small ghost" onClick={clear}>
            <Trash2 size={13} /> {t('shell.notifications.clear')}
          </button>
        )}
      </header>
      {items.length === 0 ? (
        <EmptyState kind="notifications" compact title={t('shell.notifications.empty')} />
      ) : (
        <ul className="notifications-list">
          {items.map((item) => {
            const Icon = ICONS[item.kind];
            return (
              <li
                key={item.id}
                className={`notification ${item.kind}${item.read ? '' : ' unread'}`}
              >
                <Icon size={15} aria-hidden />
                <div className="notification-body">
                  {item.title && <strong>{item.title}</strong>}
                  <span>{item.message}</span>
                  <small>
                    {relativeTime(new Date(item.at).toISOString(), now)}
                    {item.count > 1 &&
                      ` · ${t('shell.notifications.repeated', { count: item.count })}`}
                  </small>
                  {item.action && (
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => {
                        item.action!.run();
                        onClose();
                      }}
                    >
                      {item.action.label}
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  className="icon-btn small"
                  aria-label={t('shell.notifications.remove')}
                  title={t('shell.notifications.remove')}
                  onClick={() => remove(item.id)}
                >
                  <X size={13} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
