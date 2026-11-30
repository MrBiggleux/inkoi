import { Link2 } from 'lucide-react';
import { PageIcon } from '@/components/PageIcon';
import { useBacklinkSources } from '@/features/editor/backlinks';
import { useT } from '@/i18n';
import { issueTarget } from '@/lib/pageLinks';
import { useWorkspace } from '@/store/workspace';

/**
 * Pages d'Inkoi qui citent une issue (C3.6) : documents (bloc d'issue) et roadmaps (élément
 * relié), lues dans l'index des liens du cœur (`issue`, `roadmap-item`). Un clic ouvre la page.
 */
export function IssueInInkoi({ repo, number }: { repo: string; number: number }) {
  const t = useT();
  const pages = useWorkspace((s) => s.pages);
  const sources = useBacklinkSources(issueTarget(`${repo}#${number}`));
  // Une page par source : la roadmap dont un élément (une ligne) cite l'issue, une seule fois.
  const linked = [...new Set((sources ?? []).map((source) => source.pageId))].flatMap((id) => {
    const page = pages.find((p) => p.id === id);
    return page ? [page] : [];
  });
  return (
    <div className="gh-field gh-in-inkoi">
      <span className="gh-field-name">
        <Link2 size={13} aria-hidden /> {t('github.issues.inInkoi')}
      </span>
      <span className="gh-field-value">
        {sources === null ? (
          <span className="faint">…</span>
        ) : linked.length ? (
          linked.map((page) => (
            <button
              key={page.id}
              type="button"
              className="chip"
              onClick={() => void useWorkspace.getState().open(page.id)}
            >
              <PageIcon kind={page.kind} icon={page.icon} size={14} />
              {page.title || t('common.untitled')}
            </button>
          ))
        ) : (
          <span className="faint">{t('github.issues.inInkoiNone')}</span>
        )}
      </span>
    </div>
  );
}
