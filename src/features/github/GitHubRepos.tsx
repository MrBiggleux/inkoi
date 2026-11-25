import { useVirtualizer } from '@tanstack/react-virtual';
import {
  Archive,
  CircleDot,
  ExternalLink,
  GitFork,
  GitPullRequest,
  Lock,
  RefreshCw,
  Search,
  Settings,
  Star,
  WifiOff,
} from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { RepositoryOverview } from '@bestiaire/connectors';
import { Select } from '@/bestiaire/Select';
import { EmptyState } from '@/components/Illustration';
import { describeError, useLocale, useT } from '@/i18n';
import { useGitHub, webUrl } from '@/lib/github';
import { openExternal } from '@/lib/links';
import { relativeTime } from '@/lib/time';
import { useGitHubIssues } from '@/store/githubIssues';
import { useGitHubRepos } from '@/store/githubRepos';
import { useUiStore } from '@/store/ui';
import { GitHubTabs } from './GitHubTabs';
import { filterRepos, ownersOf, totalsOf, type RepoSort } from './reposModel';
import './issues.css';
import './repos.css';

const ROW = 66;
const SEARCH_DELAY = 200;

/**
 * Un dépôt. Astuce React : en `memo`, avec `onOpen` créé une fois (`useCallback`), seules les
 * lignes visibles qui changent se redessinent pendant le défilement.
 */
const RepoRow = memo(function RepoRow({
  repo,
  style,
  onOpen,
}: {
  repo: RepositoryOverview;
  style: CSSProperties;
  onOpen: (repo: RepositoryOverview) => void;
}) {
  const t = useT();
  return (
    <div className="gh-repo-row" role="listitem" style={style}>
      <button type="button" className="gh-repo-main" onClick={() => onOpen(repo)}>
        <span className="gh-repo-name">
          <span className="gh-repo-full">
            <span className="faint">{repo.owner}/</span>
            <strong>{repo.name}</strong>
          </span>
          {repo.private && <Lock size={12} aria-label={t('github.repos.private')} />}
          {repo.archived && (
            <span className="gh-repo-badge">
              <Archive size={11} aria-hidden /> {t('github.repos.archived')}
            </span>
          )}
          {repo.fork && (
            <span className="gh-repo-badge">
              <GitFork size={11} aria-hidden /> {t('github.repos.fork')}
            </span>
          )}
        </span>
        <span className="gh-repo-description faint">
          {repo.description ?? t('github.repos.noDescription')}
        </span>
      </button>
      <span className="gh-repo-meta">
        {repo.language && (
          <span className="gh-repo-language">
            <span
              className="gh-label-dot"
              style={
                repo.languageColor
                  ? ({ '--label-color': `#${repo.languageColor}` } as CSSProperties)
                  : undefined
              }
              aria-hidden
            />
            {repo.language}
          </span>
        )}
        <span
          className="gh-repo-count"
          title={t('github.repos.stars', { count: repo.stars })}
          aria-label={t('github.repos.stars', { count: repo.stars })}
        >
          <Star size={13} aria-hidden /> {repo.stars}
        </span>
        <span
          className={`gh-repo-count${repo.openIssues ? ' active' : ''}`}
          title={t('github.repos.issues', { count: repo.openIssues })}
          aria-label={t('github.repos.issues', { count: repo.openIssues })}
        >
          <CircleDot size={13} aria-hidden /> {repo.openIssues}
        </span>
        <span
          className={`gh-repo-count${repo.openPullRequests ? ' active' : ''}`}
          title={t('github.repos.pulls', { count: repo.openPullRequests })}
          aria-label={t('github.repos.pulls', { count: repo.openPullRequests })}
        >
          <GitPullRequest size={13} aria-hidden /> {repo.openPullRequests}
        </span>
        <span className="gh-repo-time faint">
          {repo.pushedAt
            ? t('github.repos.pushed', {
                when: relativeTime(new Date(repo.pushedAt * 1000).toISOString()),
              })
            : ''}
        </span>
        <button
          type="button"
          className="icon-btn small"
          title={t('github.issues.openOnGitHub')}
          aria-label={t('github.repos.openRepo', { repo: repo.fullName })}
          onClick={() => void openExternal(repo.webUrl)}
        >
          <ExternalLink size={14} />
        </button>
      </span>
    </div>
  );
});

/**
 * Vue d'ensemble des dépôts (C3.7) : dépôts du compte et de ses organisations, avec description,
 * langage, dernière activité, issues et PR ouvertes ; filtres (propriétaire, archivés, forks),
 * recherche et tri. Liste virtualisée ; consultable hors ligne (dernière lecture gardée). Un clic
 * ouvre les issues du dépôt.
 */
export default function GitHubRepos() {
  const t = useT();
  const locale = useLocale();
  const enabled = useGitHub((s) => s.enabled);
  const accounts = useGitHub((s) => s.accounts);
  const account = useGitHubRepos((s) => s.account);
  const items = useGitHubRepos((s) => s.items);
  const total = useGitHubRepos((s) => s.total);
  const truncated = useGitHubRepos((s) => s.truncated);
  const loading = useGitHubRepos((s) => s.loading);
  const error = useGitHubRepos((s) => s.error);
  const offline = useGitHubRepos((s) => s.offline);
  const fetchedAt = useGitHubRepos((s) => s.fetchedAt);
  const filters = useGitHubRepos((s) => s.filters);
  const [search, setSearch] = useState(filters.search);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void useGitHubRepos.getState().open();
  }, []);
  useEffect(() => {
    if (search === useGitHubRepos.getState().filters.search) return;
    const timer = setTimeout(() => useGitHubRepos.getState().setFilters({ search }), SEARCH_DELAY);
    return () => clearTimeout(timer);
  }, [search]);

  const shown = useMemo(() => filterRepos(items, filters), [items, filters]);
  const owners = useMemo(() => ownersOf(items), [items]);
  const totals = useMemo(() => totalsOf(shown), [shown]);
  const number = useMemo(() => new Intl.NumberFormat(locale), [locale]);
  const virtualizer = useVirtualizer({
    count: shown.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW,
    overscan: 10,
  });

  const onOpen = useCallback(
    (repo: RepositoryOverview) => {
      // Les issues du dépôt, dans le même compte.
      if (account) void useGitHubIssues.getState().setAccount(account);
      useUiStore.getState().showGitHub('issues');
      void useGitHubIssues.getState().setRepo(repo.fullName);
    },
    [account],
  );

  const openSettings = () => useUiStore.getState().openSettings('connectors');

  if (!enabled || !accounts.length)
    return (
      <div className="gh-issues">
        <header className="gh-head">
          <GitHubTabs current="repos" />
        </header>
        <EmptyState
          kind="board"
          title={t('github.repos.setupTitle')}
          hint={t('github.issues.setupHint')}
        >
          <button className="btn primary" onClick={openSettings}>
            <Settings size={14} /> {t('github.issues.openSettings')}
          </button>
        </EmptyState>
      </div>
    );

  const host = accounts.find((a) => a.id === account)?.host ?? accounts[0].host;

  return (
    <div className="gh-issues">
      <header className="gh-head">
        <GitHubTabs current="repos" />
        {accounts.length > 1 && (
          <Select
            className="setting-select"
            aria-label={t('github.issues.account')}
            value={account ?? accounts[0].id}
            options={accounts.map((a) => ({ value: a.id, label: a.name || a.host }))}
            onChange={(id) => void useGitHubRepos.getState().setAccount(id)}
          />
        )}
        <span className="spacer" />
        {offline && fetchedAt && (
          <span className="gh-offline" role="status">
            <WifiOff size={14} aria-hidden />
            {t('github.repos.offline', {
              date: new Date(fetchedAt).toLocaleString(locale, {
                dateStyle: 'short',
                timeStyle: 'short',
              }),
            })}
          </span>
        )}
        <button
          type="button"
          className="icon-btn"
          disabled={loading}
          title={t('github.issues.refresh')}
          aria-label={t('github.issues.refresh')}
          onClick={() => void useGitHubRepos.getState().reload()}
        >
          <RefreshCw size={15} className={loading ? 'spin' : undefined} />
        </button>
        <button
          type="button"
          className="btn ghost small"
          onClick={() => void openExternal(`${webUrl(host)}/new`)}
        >
          <ExternalLink size={13} /> {t('github.repos.newOnGitHub')}
        </button>
      </header>

      <div className="gh-filters" role="search">
        <label className="gh-search gh-project-filter">
          <Search size={14} aria-hidden />
          <input
            className="input"
            type="search"
            aria-label={t('github.repos.search')}
            placeholder={t('github.repos.search')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <Select
          className="setting-select"
          aria-label={t('github.repos.owner')}
          value={filters.owner ?? ''}
          options={[
            { value: '', label: t('github.repos.anyOwner') },
            ...owners.map((o) => ({ value: o.owner, label: `${o.owner} (${o.count})` })),
          ]}
          onChange={(owner) => useGitHubRepos.getState().setFilters({ owner: owner || null })}
        />
        <button
          type="button"
          className={`btn small${filters.forks ? ' active' : ''}`}
          aria-pressed={filters.forks}
          onClick={() => useGitHubRepos.getState().setFilters({ forks: !filters.forks })}
        >
          <GitFork size={13} /> {t('github.repos.forks')}
        </button>
        <button
          type="button"
          className={`btn small${filters.archived ? ' active' : ''}`}
          aria-pressed={filters.archived}
          onClick={() => useGitHubRepos.getState().setFilters({ archived: !filters.archived })}
        >
          <Archive size={13} /> {t('github.repos.archivedFilter')}
        </button>
        <Select
          className="setting-select"
          aria-label={t('github.repos.sort')}
          value={filters.sort}
          options={(['activity', 'name', 'issues', 'stars'] as RepoSort[]).map((sort) => ({
            value: sort,
            label: t(`github.repos.sorts.${sort}`),
          }))}
          onChange={(sort) => useGitHubRepos.getState().setFilters({ sort })}
        />
        <span className="spacer" />
        <span className="faint gh-count" aria-live="polite">
          {t('github.repos.count', {
            count: shown.length,
            n: number.format(shown.length),
            issues: number.format(totals.issues),
            pulls: number.format(totals.pullRequests),
          })}
        </span>
      </div>
      {truncated && (
        <p className="faint gh-project-note">
          {t('github.repos.truncated', {
            shown: number.format(items.length),
            total: number.format(total),
          })}
        </p>
      )}
      {error != null && <p className="jira-test ko gh-error">{describeError(error)}</p>}
      {loading && !items.length && <div className="loading-bar" />}
      {!loading && !error && !shown.length && (
        <EmptyState kind="search" compact title={t('github.repos.empty')} />
      )}
      {shown.length > 0 && (
        <div
          ref={scroller}
          className="gh-repo-list"
          role="list"
          aria-label={t('github.repos.listLabel')}
        >
          <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
            {virtualizer.getVirtualItems().map((row) => (
              <RepoRow
                key={shown[row.index].fullName}
                repo={shown[row.index]}
                onOpen={onOpen}
                style={{ transform: `translateY(${row.start}px)`, height: ROW }}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
