import { PageIcon } from '@/components/PageIcon';
import { useBacklinkSources } from '@/features/editor/backlinks';
import { useT } from '@/i18n';
import { useWorkspace } from '@/store/workspace';
import './panels.css';
import { EmptyState } from '@/components/Illustration';

/**
 * Panneau Rétroliens (#82) : les pages qui citent la page ouverte (lien ou mention). Devant une
 * ligne de base en pleine page (ADR 0021 §4), il ne liste rien : les liens vers une ligne ne sont
 * pas encore suivis, et ceux de sa base ne sont pas les siens.
 */
export function BacklinksPanel() {
  const t = useT();
  const currentId = useWorkspace((s) => s.currentId);
  const onRow = useWorkspace((s) => !!s.currentRowId);
  const pages = useWorkspace((s) => s.pages);
  const open = useWorkspace((s) => s.open);
  const sources = useBacklinkSources(onRow ? null : currentId);
  if (!currentId) return <EmptyState kind="links" compact title={t('panels.backlinks.noPage')} />;
  if (onRow) return <EmptyState kind="links" compact title={t('panels.backlinks.row')} />;
  if (sources === null) return <p className="panel-empty">{t('panels.backlinks.loading')}</p>;
  if (!sources.length)
    return <EmptyState kind="links" compact title={t('panels.backlinks.empty')} />;
  return (
    <ul className="backlinks-panel" aria-label={t('panels.backlinks.title')}>
      {sources.map((id) => {
        const page = pages.find((p) => p.id === id);
        if (!page) return null;
        return (
          <li key={id}>
            <button type="button" className="backlinks-entry" onClick={() => void open(id)}>
              <PageIcon kind={page.kind} icon={page.icon} size={15} />
              <span>{page.title || t('common.untitled')}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
