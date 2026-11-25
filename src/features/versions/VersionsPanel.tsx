import { useVirtualizer } from '@tanstack/react-virtual';
import { Lock, Pin, Save } from 'lucide-react';
import { memo, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { EmptyState } from '@/components/Illustration';
import { useLocale, useT, type MessageKey } from '@/i18n';
import { backend } from '@/lib/backend';
import { shortcutText } from '@/lib/shortcuts';
import type { VersionSummary } from '@/lib/types';
import { useJournalLock } from '@/store/journalLock';
import { useUiStore } from '@/store/ui';
import { useVersions } from '@/store/versions';
import { useWorkspace } from '@/store/workspace';
import { ORIGIN_ICONS } from './origins';
import { partsUnit, relativeDay, versionRows, type VersionRow } from './model';
import './versions.css';

const DAY_HEIGHT = 30;
const VERSION_HEIGHT = 56;

type Loaded = { pageId: string; versions: VersionSummary[] | null; failed: boolean };

/**
 * Panneau Versions (V1.3, ADR 0018 §5) : versions de la page ouverte, groupées par jour, en liste
 * virtualisée. Une version s'ouvre en aperçu à la place de la page ; rien n'est écrit.
 */
export function VersionsPanel() {
  const t = useT();
  const currentId = useWorkspace((s) => s.currentId);
  // Astuce React : sélecteur étroit, une chaîne ; le panneau ne se redessine que si la page
  // ouverte change d'heure de modification (une version automatique a pu naître).
  const updatedAt = useWorkspace((s) =>
    currentId ? s.pages.find((p) => p.id === currentId)?.updatedAt : undefined,
  );
  const nonce = useVersions((s) => s.nonce);
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    if (!currentId) return;
    let cancelled = false;
    // Petit délai : une frappe suivie d'une sauvegarde ne relit pas la liste à chaque fois.
    const timer = setTimeout(() => {
      backend.listVersions(currentId).then(
        (versions) => !cancelled && setLoaded({ pageId: currentId, versions, failed: false }),
        () => !cancelled && setLoaded({ pageId: currentId, versions: null, failed: true }),
      );
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [currentId, nonce, updatedAt]);

  if (!currentId) return <EmptyState kind="links" compact title={t('versions.panel.noPage')} />;
  const current = loaded?.pageId === currentId ? loaded : null;
  const save = () => useUiStore.getState().setDialog({ type: 'version', pageId: currentId });
  return (
    <div className="versions-panel">
      <button type="button" className="btn versions-save" onClick={save}>
        <Save size={15} aria-hidden /> {t('versions.panel.save')}
      </button>
      {!current ? (
        <p className="panel-empty">{t('versions.panel.loading')}</p>
      ) : current.failed ? (
        <p className="panel-empty">{t('versions.panel.failed')}</p>
      ) : !current.versions?.length ? (
        <EmptyState
          kind="links"
          compact
          title={t('versions.panel.empty', { keys: shortcutText('saveVersion', t) })}
        />
      ) : (
        <VersionList pageId={currentId} versions={current.versions} />
      )}
    </div>
  );
}

function VersionList({ pageId, versions }: { pageId: string; versions: VersionSummary[] }) {
  const t = useT();
  const scroller = useRef<HTMLDivElement>(null);
  const rows = useMemo(() => versionRows(versions), [versions]);
  const openId = useVersions((s) => (s.preview?.pageId === pageId ? s.preview.versionId : null));
  const journalOpen = useJournalLock((s) => !s.status?.enabled || !!s.status.unlocked);
  const locked = !journalOpen && versions.some((v) => v.sealed);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: (i) => (rows[i]?.type === 'day' ? DAY_HEIGHT : VERSION_HEIGHT),
    getItemKey: (i) => {
      const row = rows[i];
      return row ? (row.type === 'day' ? `day:${row.key}` : row.version.id) : i;
    },
    overscan: 8,
  });

  // Clavier : ↑ ↓ passent d'une version à l'autre, Début et Fin vont aux extrémités.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    const target = event.target as HTMLElement;
    const index = Number(target.closest<HTMLElement>('[data-index]')?.dataset.index ?? -1);
    const indexes = rows.flatMap((r, i) => (r.type === 'version' ? [i] : []));
    const at = indexes.indexOf(index);
    const next =
      event.key === 'Home'
        ? indexes[0]
        : event.key === 'End'
          ? indexes[indexes.length - 1]
          : indexes[
              Math.min(indexes.length - 1, Math.max(0, at + (event.key === 'ArrowDown' ? 1 : -1)))
            ];
    if (next === undefined) return;
    event.preventDefault();
    virtualizer.scrollToIndex(next, { align: 'auto' });
    requestAnimationFrame(() =>
      scroller.current?.querySelector<HTMLElement>(`[data-index="${next}"] button`)?.focus(),
    );
  };

  return (
    <>
      {locked && (
        <p className="versions-locked faint">
          <Lock size={13} aria-hidden /> {t('versions.panel.locked')}
        </p>
      )}
      <div
        ref={scroller}
        className="versions-scroll"
        role="list"
        aria-label={t('versions.panel.list')}
        onKeyDown={onKeyDown}
      >
        <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
          {virtualizer.getVirtualItems().map((item) => {
            const row = rows[item.index];
            return (
              <div
                key={item.key}
                data-index={item.index}
                ref={virtualizer.measureElement}
                className="versions-row"
                style={{ transform: `translateY(${item.start}px)` }}
                role="listitem"
              >
                <Row
                  row={row}
                  pageId={pageId}
                  open={row.type === 'version' && row.version.id === openId}
                  hidden={!journalOpen}
                />
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}

/** Une ligne : en-tête de jour ou version. Astuce React : `memo` + props simples, la liste ne
 * redessine que les lignes dont la version ou l'état d'ouverture change. */
const Row = memo(function Row({
  row,
  pageId,
  open,
  hidden,
}: {
  row: VersionRow;
  pageId: string;
  open: boolean;
  hidden: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  if (row.type === 'day') {
    const relative = relativeDay(row.key, new Date());
    return (
      <h3 className="versions-day">
        {relative
          ? t(`versions.panel.${relative}`)
          : row.date.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}
      </h3>
    );
  }
  const { version } = row;
  const time = new Date(version.createdAt).toLocaleTimeString(locale, {
    hour: '2-digit',
    minute: '2-digit',
  });
  // Entrée du journal verrouillé : l'heure seulement (ADR 0018 §1).
  const masked = version.sealed && hidden;
  const Icon = masked ? Lock : ORIGIN_ICONS[version.origin];
  const unit = partsUnit(version.kind);
  const details = masked
    ? []
    : [
        t(`versions.origins.${version.origin}` as MessageKey),
        unit && version.parts ? t(`versions.parts.${unit}`, { count: version.parts }) : null,
      ].filter(Boolean);
  return (
    <button
      type="button"
      className={`versions-entry${open ? ' open' : ''}`}
      aria-current={open || undefined}
      data-tip={masked ? undefined : t('versions.panel.open', { time })}
      disabled={masked}
      onClick={() => {
        // Depuis l'accueil ou la bibliothèque : la page revient au premier plan, avec l'aperçu.
        useWorkspace.getState().open(pageId);
        useVersions.getState().openPreview(pageId, version.id);
      }}
    >
      <Icon size={15} aria-hidden className="versions-icon" />
      <span className="versions-text">
        <span className="versions-line">
          <time dateTime={version.createdAt}>{time}</time>
          {!masked && version.label && <strong className="versions-label">{version.label}</strong>}
          {!masked && version.pinned && (
            <Pin size={12} aria-label={t('versions.panel.pinned')} className="versions-pin" />
          )}
        </span>
        {details.length > 0 && (
          <span className="versions-details faint">{details.join(' · ')}</span>
        )}
      </span>
    </button>
  );
});
