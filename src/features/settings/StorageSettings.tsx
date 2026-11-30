import { HardDrive } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useLighten, type LightenReport } from '@/features/lighten/lighten';
import { describeError, useT } from '@/i18n';
import { formatDiskSize } from '@/lib/attachments';
import { backend } from '@/lib/backend';
import { isEngineError } from '@/lib/backend/errors';
import type { Compaction, StorageUsage } from '@/lib/types';
import { toast } from '@/store/toasts';

/**
 * Ce que dit la carte après un passage : son compte rendu, ou la place qui a manqué. `since` :
 * le compte rendu d'allègement d'alors ; un allègement fait depuis le rend périmé, il n'est plus
 * affiché.
 */
type Outcome = { since: LightenReport | null } & (
  { kind: 'done'; compaction: Compaction } | { kind: 'room'; needed: number; available: number }
);

/**
 * Place sur le disque dans Réglages › Données (M2.1) : taille de la base (journal d'écriture
 * compris), dont celle des versions, et du dossier des pièces jointes ; action « Compacter la
 * base », qui rend au disque la place libre de la base et dit sa taille avant et après.
 *
 * Le compactage tourne dans le cœur, hors du fil de l'interface (`storage.rs`). Pendant ce
 * temps les pages se lisent, les enregistrements attendent. Il est refusé pendant une
 * synchronisation ou un import (le cœur le dit : `databaseBusy`) et pendant « Alléger les
 * pages », qui rend la base entre deux pages : c'est la carte qui l'attend.
 */
export function StorageSettings() {
  const t = useT();
  const [usage, setUsage] = useState<StorageUsage | null>(null);
  const [running, setRunning] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  // Astuce React : un `ref` garde une valeur entre deux rendus sans en provoquer un ; ici, il
  // empêche un second passage lancé par un double clic avant que `running` ne soit rendu.
  const busy = useRef(false);
  const lightening = useLighten((s) => s.run !== null);
  // Un allègement ou un compactage change ces tailles : elles sont relues à la fin de chacun.
  const lightened = useLighten((s) => s.report);

  useEffect(() => {
    let live = true;
    void backend.storageUsage().then(
      (read) => live && setUsage(read),
      () => live && setUsage(null),
    );
    return () => {
      live = false;
    };
  }, [lightened, outcome]);

  const compact = async () => {
    if (busy.current || lightening) return;
    busy.current = true;
    setRunning(true);
    setOutcome(null);
    const since = useLighten.getState().report;
    try {
      setOutcome({ since, kind: 'done', compaction: await backend.compactDatabase() });
    } catch (error) {
      if (isEngineError(error) && error.code === 'diskSpace' && error.subject && error.detail)
        setOutcome({
          since,
          kind: 'room',
          needed: Number(error.subject),
          available: Number(error.detail),
        });
      else toast(describeError(error), 'error');
    } finally {
      busy.current = false;
      setRunning(false);
    }
  };

  if (!usage) return null;
  const waiting = running || lightening;
  return (
    <div className="card data-storage">
      <div className="data-legacy-head">
        <HardDrive size={16} aria-hidden />
        <strong>{t('settings.data.storage.title')}</strong>
      </div>
      <p className="muted">{t('settings.data.storage.hint')}</p>
      <dl className="data-storage-sizes">
        <dt>{t('settings.data.storage.database')}</dt>
        <dd>{formatDiskSize(usage.database)}</dd>
        <dt className="data-storage-part">{t('settings.data.storage.versions')}</dt>
        <dd>{formatDiskSize(usage.versions)}</dd>
        <dt>{t('settings.data.storage.attachments')}</dt>
        <dd>
          {t('settings.data.storage.files', {
            size: formatDiskSize(usage.attachments),
            count: usage.attachmentFiles,
          })}
        </dd>
      </dl>
      <div className="data-storage-run">
        {/* `aria-disabled` plutôt que `disabled` : le bouton garde le focus pendant le passage
            (un bouton désactivé le perd, et il retomberait sur la page). */}
        <button
          type="button"
          className="btn"
          aria-disabled={waiting}
          onClick={() => void compact()}
        >
          {t('settings.data.storage.run')}
        </button>
        <span className="hint" role="status">
          {running
            ? t('settings.data.storage.running')
            : lightening
              ? t('settings.data.storage.lightening')
              : null}
        </span>
      </div>
      {outcome && !waiting && outcome.since === lightened && <Report outcome={outcome} />}
    </div>
  );
}

function Report({ outcome }: { outcome: Outcome }) {
  const t = useT();
  if (outcome.kind === 'room')
    return (
      <p className="hint data-versions-reached">
        {t('settings.data.storage.diskSpace', {
          needed: formatDiskSize(outcome.needed),
          available: formatDiskSize(outcome.available),
        })}
      </p>
    );
  const { before, after, pending } = outcome.compaction;
  if (pending) return <p className="hint">{t('settings.data.storage.pending')}</p>;
  // Moins de 0,05 Mo rendu : les deux tailles s'afficheraient pareil, la base était déjà compacte.
  if (before - after < 50_000)
    return (
      <p className="hint">{t('settings.data.storage.already', { size: formatDiskSize(after) })}</p>
    );
  return (
    <p className="hint">
      {t('settings.data.storage.done', {
        before: formatDiskSize(before),
        after: formatDiskSize(after),
      })}
    </p>
  );
}
