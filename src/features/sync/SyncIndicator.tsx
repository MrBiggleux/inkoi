import { CloudAlert, CloudCheck, CloudDownload, LockKeyhole, RefreshCw } from 'lucide-react';
import { relativeTime } from '@/lib/time';
import { useSync } from '@/store/sync';
import { useUiStore } from '@/store/ui';
import './sync.css';
import { describeError, useT } from '@/i18n';

/**
 * État de la synchronisation dans la barre d'activité ; un clic ouvre ses réglages. À jour, mais
 * avec des fichiers du coffre que l'outil de synchronisation n'a pas encore téléchargés ici (#659),
 * il le dit dans son titre et par un point d'avertissement.
 */
export function SyncIndicator() {
  const t = useT();
  const phase = useSync((s) => s.phase);
  const status = useSync((s) => s.status);
  const openSettings = useUiStore((s) => s.openSettings);
  if (phase === 'off') return null;

  const waiting = phase === 'idle' ? (status?.lastReport?.notDownloaded ?? 0) : 0;
  const Icon =
    phase === 'syncing'
      ? RefreshCw
      : phase === 'locked'
        ? LockKeyhole
        : phase === 'error'
          ? CloudAlert
          : waiting > 0
            ? CloudDownload
            : CloudCheck;
  const title =
    phase === 'syncing'
      ? t('sync.indicator.syncing')
      : phase === 'locked'
        ? t('sync.indicator.locked')
        : phase === 'error'
          ? t('sync.indicator.error', {
              error: status?.lastError ? describeError(status.lastError) : '',
            })
          : status?.lastSync
            ? waiting > 0
              ? t('sync.indicator.notDownloaded', {
                  count: waiting,
                  when: relativeTime(status.lastSync),
                })
              : t('sync.indicator.synced', { when: relativeTime(status.lastSync) })
            : t('sync.title');

  return (
    <button
      type="button"
      className="icon-btn sync-indicator"
      data-phase={phase}
      data-waiting={waiting > 0 || undefined}
      title={title}
      aria-label={title}
      onClick={() => openSettings('sync')}
    >
      <Icon size={16} className={phase === 'syncing' ? 'spin' : undefined} />
    </button>
  );
}
