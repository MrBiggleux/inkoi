import { PageIcon } from '@/components/PageIcon';
import { RowIcon } from '@/features/database/RowIcon';
import { useBacklinkSources } from '@/features/editor/backlinks';
import { useT } from '@/i18n';
import { useRowLabel } from '@/store/rowLabels';
import { openRow } from '@/store/rowTarget';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import './panels.css';
import { EmptyState } from '@/components/Illustration';
import { opener, pageOpener } from '@/app/pageOpener';

/**
 * Panneau Rétroliens (#82) : ce qui cite la page ouverte (lien ou mention). Devant une ligne de
 * base ouverte, en pleine page ou en volet (ADR 0021 §4 et §5), ce sont les rétroliens de cette
 * ligne : ceux de sa base ne sont pas les siens.
 *
 * Une source est une page, ou la ligne d'une base dont le contenu porte le lien : elle est alors
 * nommée, avec sa base, et un clic l'ouvre.
 */
export function BacklinksPanel() {
  const t = useT();
  const currentId = useWorkspace((s) => s.currentId);
  const currentRowId = useWorkspace((s) => s.currentRowId);
  // Volet d'une ligne : de la base affichée, ou d'une base intégrée au document ouvert.
  const drawer = useUiStore((s) => s.openRow);
  const pageId = currentId && currentRowId ? currentId : (drawer?.pageId ?? currentId);
  const rowId = currentId && currentRowId ? currentRowId : (drawer?.rowId ?? null);
  const sources = useBacklinkSources(pageId, rowId);
  if (!pageId) return <EmptyState kind="links" compact title={t('panels.backlinks.noPage')} />;
  if (sources === null) return <p className="panel-empty">{t('panels.backlinks.loading')}</p>;
  if (!sources.length)
    return (
      <EmptyState
        kind="links"
        compact
        title={t(rowId ? 'panels.backlinks.emptyRow' : 'panels.backlinks.empty')}
      />
    );
  return (
    <ul className="backlinks-panel" aria-label={t('panels.backlinks.title')}>
      {sources.map((source) =>
        source.rowId ? (
          <RowSource
            key={`${source.pageId}/${source.rowId}`}
            pageId={source.pageId}
            rowId={source.rowId}
          />
        ) : (
          <PageSource key={source.pageId} pageId={source.pageId} />
        ),
      )}
    </ul>
  );
}

function PageSource({ pageId }: { pageId: string }) {
  const t = useT();
  const page = useWorkspace((s) => s.pages.find((p) => p.id === pageId));
  if (!page) return null;
  return (
    <li>
      <button type="button" className="backlinks-entry" {...pageOpener(pageId)}>
        <PageIcon kind={page.kind} icon={page.icon} size={15} />
        <span>{page.title || t('common.untitled')}</span>
      </button>
    </li>
  );
}

/** Ligne de base qui porte le lien : son icône et son titre, puis le nom de sa base. */
function RowSource({ pageId, rowId }: { pageId: string; rowId: string }) {
  const t = useT();
  const base = useWorkspace((s) => s.pages.find((p) => p.id === pageId));
  const label = useRowLabel(pageId, rowId);
  // Base ou ligne parties depuis la lecture de l'index : rien à montrer.
  if (!base || label === null) return null;
  return (
    <li>
      <button
        type="button"
        className="backlinks-entry"
        {...opener((newTab) => openRow(pageId, rowId, newTab))}
      >
        {label?.icon ? (
          <RowIcon icon={label.icon} size={15} />
        ) : (
          <PageIcon kind={base.kind} icon={base.icon} size={15} />
        )}
        <span>{label ? label.title || t('database.untitled') : ''}</span>
        <span className="backlinks-entry-base">{base.title || t('common.untitled')}</span>
      </button>
    </li>
  );
}
