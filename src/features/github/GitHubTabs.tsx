import { BookMarked, ChartColumn, CircleDot, GitPullRequest, SquareKanban } from 'lucide-react';
import { useT } from '@/i18n';
import { useUiStore, type GitHubTab } from '@/store/ui';
import './github.css';

/**
 * Onglets de la vue GitHub (issues, projets), en tête de chacune. Ce sont des liens de
 * navigation (`aria-current`) : chaque onglet remplace la vue entière.
 */
export function GitHubTabs({ current }: { current: GitHubTab }) {
  const t = useT();
  const tabs: { id: GitHubTab; label: string; icon: typeof CircleDot }[] = [
    { id: 'issues', label: t('github.issues.heading'), icon: CircleDot },
    { id: 'pulls', label: t('github.pulls.heading'), icon: GitPullRequest },
    { id: 'projects', label: t('github.projects.heading'), icon: SquareKanban },
    { id: 'repos', label: t('github.repos.heading'), icon: BookMarked },
    { id: 'stats', label: t('github.stats.heading'), icon: ChartColumn },
  ];
  return (
    <>
      <h1 className="sr-only">{tabs.find((tab) => tab.id === current)!.label}</h1>
      <nav className="gh-tabs" aria-label="GitHub">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            className={`gh-tab${id === current ? ' active' : ''}`}
            aria-current={id === current ? 'page' : undefined}
            onClick={() => useUiStore.getState().showGitHub(id)}
          >
            <Icon size={18} aria-hidden /> {label}
          </button>
        ))}
      </nav>
    </>
  );
}
