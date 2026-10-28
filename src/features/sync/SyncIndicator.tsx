import { CloudAlert, CloudCheck, LockKeyhole, RefreshCw } from 'lucide-react';
import { relativeTime } from '@/lib/time';
import { useSync } from '@/store/sync';
import { useUiStore } from '@/store/ui';
import './sync.css';
import { describeError } from '@/lib/backend';

/** État de la synchronisation dans la barre d'activité ; un clic ouvre ses réglages. */
export function SyncIndicator() {
  const phase = useSync((s) => s.phase);
  const status = useSync((s) => s.status);
  const openSettings = useUiStore((s) => s.openSettings);
  if (phase === 'unavailable' || phase === 'off') return null;

  const Icon =
    phase === 'syncing'
      ? RefreshCw
      : phase === 'locked'
        ? LockKeyhole
        : phase === 'error'
          ? CloudAlert
          : CloudCheck;
  const title =
    phase === 'syncing'
      ? 'Synchronisation en cours…'
      : phase === 'locked'
        ? 'Coffre verrouillé : cliquez pour le déverrouiller'
        : phase === 'error'
          ? `Synchronisation en échec : ${status?.lastError ? describeError(status.lastError) : ''}`
          : status?.lastSync
            ? `Synchronisé ${relativeTime(status.lastSync)}`
            : 'Synchronisation';

  return (
    <button
      className="activity-btn sync-indicator"
      data-phase={phase}
      title={title}
      aria-label={title}
      onClick={() => openSettings('sync')}
    >
      <Icon size={19} className={phase === 'syncing' ? 'spin' : undefined} />
    </button>
  );
}
