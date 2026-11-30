import { HardDrive } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useLighten } from '@/features/lighten/lighten';
import { describeError, useT, type MessageKey } from '@/i18n';
import { formatDiskSize } from '@/lib/attachments';
import { backend } from '@/lib/backend';
import type { StorageUsage } from '@/lib/types';
import {
  compactDatabase,
  isDamagedAfter,
  useCompaction,
  type CompactionOutcome,
} from './compaction';

/** Tailles lues dans le cœur, ou ce qui a empêché de les lire. */
type Sizes = { usage: StorageUsage } | { error: string };

/**
 * Place sur le disque dans Réglages › Données (M2.1) : taille de la base (journal d'écriture
 * compris), dont celle des versions, et du dossier des pièces jointes ; action « Compacter la
 * base », qui rend au disque la place libre de la base et dit sa taille avant et après.
 *
 * Le compactage tourne dans le cœur, hors du fil de l'interface (`storage.rs`), et son état
 * dans `useCompaction` : fermer les Réglages ne le perd pas. Pendant ce temps les pages se
 * lisent, les enregistrements attendent. Il est refusé pendant une synchronisation ou un import
 * (le cœur le dit : `databaseBusy`) et pendant « Alléger les pages », qui rend la base entre deux
 * pages : c'est la carte qui l'attend.
 */
export function StorageSettings() {
  const t = useT();
  const [sizes, setSizes] = useState<Sizes | null>(null);
  const running = useCompaction((s) => s.running);
  const outcome = useCompaction((s) => s.outcome);
  // Un allègement ou un compactage, réussi ou non, change ces tailles : elles sont relues à la
  // fin de chacun.
  const compacted = useCompaction((s) => s.done);
  const lightening = useLighten((s) => s.run !== null);
  const lightened = useLighten((s) => s.report);

  useEffect(() => {
    let live = true;
    void backend.storageUsage().then(
      (usage) => live && setSizes({ usage }),
      (error: unknown) => live && setSizes({ error: describeError(error) }),
    );
    return () => {
      live = false;
    };
  }, [lightened, compacted]);

  const waiting = running || lightening;
  // Astuce React : la zone vivante (`role="status"`) est toujours rendue, vide ou non. Un
  // lecteur d'écran n'annonce que ce qui change dans une zone qu'il connaît déjà : une zone
  // apparue avec son texte passerait souvent sous silence.
  const report =
    outcome && (isDamagedAfter(outcome) || (!waiting && outcome.since === lightened))
      ? outcome
      : null;
  return (
    <div className="card data-storage">
      <div className="data-legacy-head">
        <HardDrive size={16} aria-hidden />
        <strong>{t('settings.data.storage.title')}</strong>
      </div>
      <p className="muted">{t('settings.data.storage.hint')}</p>
      {sizes && 'usage' in sizes && <SizeList usage={sizes.usage} />}
      {sizes && 'error' in sizes && (
        <p className="hint">{t('settings.data.storage.unreadable', { message: sizes.error })}</p>
      )}
      <div>
        <div className="data-storage-run">
          {/* `aria-disabled` plutôt que `disabled` : le bouton garde le focus pendant le passage
            (un bouton désactivé le perd, et il retomberait sur la page). */}
          <button
            type="button"
            className="btn"
            aria-disabled={waiting}
            onClick={() => void compactDatabase()}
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
        <div className="data-storage-report" role="status">
          {report && <Report outcome={report} />}
        </div>
      </div>
    </div>
  );
}

function SizeList({ usage }: { usage: StorageUsage }) {
  const t = useT();
  return (
    <>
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
      {usage.pendingIndexes.length > 0 && (
        // Rattrapage d'un index en échec à l'ouverture : il repart au lancement suivant.
        <p className="hint data-storage-pending">
          {t('settings.data.storage.pendingIndexes', {
            names: usage.pendingIndexes.map((name) => indexName(t, name)).join(', '),
          })}
        </p>
      )}
    </>
  );
}

/** Nom d'un index dérivé du cœur (`CATCH_UPS` de `store.rs`) ; un nom inconnu tel quel. */
function indexName(t: ReturnType<typeof useT>, name: string): string {
  const key = `settings.data.storage.indexes.${name}` as MessageKey;
  const text = t(key);
  return text === key ? name : text;
}

function Report({ outcome }: { outcome: CompactionOutcome }) {
  const t = useT();
  if (outcome.kind === 'failed')
    return <p className="hint data-versions-reached">{describeError(outcome.error)}</p>;
  if (outcome.kind === 'room')
    return (
      <p className="hint data-versions-reached">
        {t('settings.data.storage.diskSpace', {
          needed: formatDiskSize(outcome.needed),
          available: formatDiskSize(outcome.available),
        })}
      </p>
    );
  const { before, after, pending, unchecked } = outcome.compaction;
  // Le contrôle rapide n'a pas pu se faire : rien n'a été relevé, il est seulement dit qu'il manque.
  const note = unchecked && (
    <p className="hint">{t('settings.data.storage.unchecked', { reason: unchecked })}</p>
  );
  if (pending)
    return (
      <>
        <p className="hint">{t('settings.data.storage.pending')}</p>
        {note}
      </>
    );
  // Moins de 0,05 Mo rendu : les deux tailles s'afficheraient pareil, la base était déjà compacte.
  if (before - after < 50_000)
    return (
      <>
        <p className="hint">
          {t('settings.data.storage.already', { size: formatDiskSize(after) })}
        </p>
        {note}
      </>
    );
  return (
    <>
      <p className="hint">
        {t('settings.data.storage.done', {
          before: formatDiskSize(before),
          after: formatDiskSize(after),
        })}
      </p>
      {note}
    </>
  );
}
