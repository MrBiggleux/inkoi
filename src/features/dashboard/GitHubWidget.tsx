import type {
  ContributorStats,
  IssueList,
  ProjectBoard,
  PullRequestLists,
  RepositoryOverviewList,
} from '@bestiaire/connectors';
import { ExternalLink, WifiOff } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { hueOf } from '@/features/github/projectsModel';
import { Chart } from '@/features/spreadsheet/Chart';
import { describeError, useLocale, useT } from '@/i18n';
import { githubRead, useGitHub } from '@/lib/github';
import { openExternal } from '@/lib/links';
import { useUiStore, type GitHubTab } from '@/store/ui';
import '@/features/github/github.css';
import {
  boardColumns,
  milestoneProgress,
  missingOf,
  pullsOf,
  readGitHubView,
  readsOf,
  recentRepos,
  statusOf,
  type GitHubSource,
  type GitHubView,
} from './github';
import { formatNumber } from './format';
import type { Widget } from './model';
import { useHeight } from './useHeight';

/** Onglet de la vue GitHub qui montre la même chose en entier. */
const TABS: Record<GitHubSource, GitHubTab> = {
  repos: 'repos',
  pulls: 'pulls',
  issues: 'issues',
  stats: 'stats',
  project: 'projects',
};

type Loaded = {
  key: string;
  values: unknown[] | null;
  offline: boolean;
  fetchedAt: string | null;
  error: unknown;
};

/**
 * Widget GitHub (C6.3) : ses lectures passent par le cache GitHub (C3.2). En ligne, GitHub est
 * relu ; sans réseau, le dernier résultat gardé s'affiche, avec sa date.
 */
export function GitHubBody({ widget, nonce }: { widget: Widget; nonce: number }) {
  const t = useT();
  const locale = useLocale();
  const view = useMemo(() => readGitHubView(widget.view as Record<string, unknown>), [widget.view]);
  const accounts = useGitHub((s) => s.accounts);
  const loaded = useGitHub((s) => s.loaded);
  const missing = missingOf(view);
  const reads = useMemo(() => readsOf(view), [view]);
  const key = `${JSON.stringify(reads)}:${nonce}`;
  const [state, setState] = useState<Loaded | null>(null);

  useEffect(() => {
    if (!loaded) void useGitHub.getState().load();
  }, [loaded]);

  useEffect(() => {
    if (missing || !accounts.length) return;
    let alive = true;
    Promise.all(reads.map((r) => githubRead<unknown>(r.action, r.input))).then(
      (results) =>
        alive &&
        setState({
          key,
          values: results.map((r) => r.value),
          offline: results.some((r) => r.offline),
          fetchedAt: results[0]?.fetchedAt ?? null,
          error: null,
        }),
      (error: unknown) =>
        alive && setState({ key, values: null, offline: false, fetchedAt: null, error }),
    );
    return () => {
      alive = false;
    };
    // Astuce React : `key` résume les lectures et le rafraîchissement ; `reads` change avec lui.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, missing, accounts.length]);

  if (loaded && !accounts.length)
    return (
      <p className="faint" role="note">
        {t('dashboard.github.noAccount')}{' '}
        <button
          type="button"
          className="link-btn"
          onClick={() => useUiStore.getState().openSettings('connectors')}
        >
          {t('dashboard.github.connect')}
        </button>
      </p>
    );
  if (missing) return <p className="faint">{t(`dashboard.github.missing.${missing}`)}</p>;
  const current = state?.key === key ? state : null;
  if (!current) return <p className="faint">{t('dashboard.computing')}</p>;
  if (current.error)
    return (
      <p className="dashboard-error" role="note">
        {describeError(current.error)}
      </p>
    );
  const values = current.values ?? [];
  return (
    <div className="dashboard-gh">
      <Content view={view} values={values} />
      <footer className="dashboard-list-foot">
        {current.offline && current.fetchedAt ? (
          <span className="faint dashboard-gh-offline" role="status">
            <WifiOff size={13} aria-hidden />
            {t('dashboard.github.offline', {
              date: new Date(current.fetchedAt).toLocaleString(locale, {
                dateStyle: 'short',
                timeStyle: 'short',
              }),
            })}
          </span>
        ) : (
          <span />
        )}
        <button
          type="button"
          className="link-btn dashboard-base"
          onClick={() => useUiStore.getState().showGitHub(TABS[view.source])}
        >
          {t('dashboard.github.open')}
        </button>
      </footer>
    </div>
  );
}

function Content({ view, values }: { view: GitHubView; values: unknown[] }) {
  switch (view.source) {
    case 'repos':
      return <Repos view={view} list={values[0] as RepositoryOverviewList} />;
    case 'pulls':
      return <Pulls view={view} lists={values[0] as PullRequestLists} />;
    case 'issues':
      return (
        <Issues
          view={view}
          open={values[0] as IssueList}
          closed={values[1] as IssueList | undefined}
        />
      );
    case 'stats':
      return <Stats stats={values[0] as ContributorStats} />;
    case 'project':
      return <Project view={view} board={values[0] as ProjectBoard} />;
  }
}

/** Grand nombre et sa légende, comme l'indicateur d'une base. */
function Figure({ value, caption }: { value: number; caption: string }) {
  const locale = useLocale();
  return (
    <p className="dashboard-gh-figure">
      <span className="dashboard-number">{formatNumber(value, locale)}</span>
      <span className="dashboard-unit">{caption}</span>
    </p>
  );
}

/** Ouvre l'élément sur GitHub, dans le navigateur du système. */
function Ext({ href, children }: { href: string | null; children: ReactNode }) {
  const t = useT();
  if (!href) return <span className="dashboard-list-title">{children}</span>;
  return (
    <button
      type="button"
      className="link-btn dashboard-list-title"
      data-tip={t('dashboard.github.openOnGitHub')}
      onClick={() => void openExternal(href)}
    >
      {children}
      <ExternalLink size={11} aria-hidden className="dashboard-gh-ext" />
    </button>
  );
}

function Repos({ view, list }: { view: GitHubView; list: RepositoryOverviewList }) {
  const t = useT();
  const locale = useLocale();
  const repos = recentRepos(list.items, view.limit ?? 8);
  return (
    <>
      <Figure value={list.total} caption={t('dashboard.github.repos', { count: list.total })} />
      <ul className="dashboard-list">
        {repos.map((repo) => (
          <li key={repo.fullName}>
            <Ext href={repo.webUrl}>{repo.fullName}</Ext>
            <span className="dashboard-list-cell">
              {t('dashboard.github.repoStats', {
                stars: formatNumber(repo.stars, locale),
                issues: formatNumber(repo.openIssues, locale),
                pulls: formatNumber(repo.openPullRequests, locale),
              })}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

function Pulls({ view, lists }: { view: GitHubView; lists: PullRequestLists }) {
  const t = useT();
  const list = view.list ?? 'reviewRequested';
  const { items, total } = pullsOf(lists, list);
  return (
    <>
      <Figure value={total} caption={t(`dashboard.github.lists.${list}`, { count: total })} />
      <ul className="dashboard-list">
        {items.slice(0, view.limit ?? 8).map((pr) => (
          <li key={`${pr.repo}#${pr.number}`}>
            <Ext href={pr.url}>{pr.title}</Ext>
            <span className="dashboard-list-cell">
              {pr.repo}#{pr.number}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

function Issues({
  view,
  open,
  closed,
}: {
  view: GitHubView;
  open: IssueList;
  closed: IssueList | undefined;
}) {
  const t = useT();
  const done = closed ? milestoneProgress(open.total, closed.total) : null;
  return (
    <>
      <Figure
        value={open.total}
        caption={t('dashboard.github.openIssues', { count: open.total })}
      />
      {done !== null && closed && (
        <div className="dashboard-gh-progress">
          <span className="dashboard-list-cell">
            {t('dashboard.github.milestone', {
              milestone: view.milestone ?? '',
              done,
              closed: closed.total,
              total: open.total + closed.total,
            })}
          </span>
          <div
            className="dashboard-gh-bar"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={done}
            aria-label={t('dashboard.github.progress', { milestone: view.milestone ?? '' })}
          >
            <span style={{ width: `${done}%` }} />
          </div>
        </div>
      )}
      <ul className="dashboard-list">
        {open.items.slice(0, view.limit ?? 8).map((issue) => (
          <li key={issue.id}>
            <Ext href={issue.url}>{issue.title}</Ext>
            <span className="dashboard-list-cell">#{issue.number}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

function Stats({ stats }: { stats: ContributorStats }) {
  const t = useT();
  const locale = useLocale();
  const [ref, height] = useHeight<HTMLDivElement>();
  if (stats.computing) return <p className="faint">{t('dashboard.github.computing')}</p>;
  const labels = stats.weeks.map((w) =>
    new Date(w.week * 1000).toLocaleDateString(locale, { day: 'numeric', month: 'short' }),
  );
  const name = t('dashboard.github.commits', { count: stats.commits });
  return (
    <>
      <Figure value={stats.commits} caption={`${name} · ${stats.login}`} />
      <p className="dashboard-list-cell">
        {t('dashboard.github.counts', {
          merged: formatNumber(stats.counts.pullsMerged, locale),
          reviewed: formatNumber(stats.counts.pullsReviewed, locale),
          closed: formatNumber(stats.counts.issuesClosed, locale),
        })}
      </p>
      {labels.length > 0 && (
        <div className="dashboard-chart" ref={ref}>
          <div aria-hidden>
            <Chart
              type="bar"
              data={{ labels, series: [{ name, values: stats.weeks.map((w) => w.commits) }] }}
              height={height}
              format={(v) => formatNumber(v, locale)}
            />
          </div>
          <table className="sr-only">
            <caption>{t('dashboard.github.weekly', { login: stats.login })}</caption>
            <tbody>
              {stats.weeks.map((w, i) => (
                <tr key={w.week}>
                  <th scope="row">{labels[i]}</th>
                  <td>{w.commits}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function Project({ view, board }: { view: GitHubView; board: ProjectBoard }) {
  const t = useT();
  const items = board.items.filter((i) => i.kind !== 'redacted');
  const limit = view.limit ?? 8;
  if (view.layout === 'list')
    return (
      <>
        <Figure
          value={items.length}
          caption={t('dashboard.github.items', {
            count: items.length,
            project: board.project.title,
          })}
        />
        <ul className="dashboard-list">
          {items.slice(0, limit).map((item) => (
            <li key={item.id}>
              <Ext href={item.url}>{item.title}</Ext>
              <span className="dashboard-list-cell">
                {statusOf(board, item) ?? t('dashboard.github.noStatus')}
              </span>
            </li>
          ))}
        </ul>
      </>
    );
  const columns = boardColumns(board);
  return (
    <div className="dashboard-gh-board" aria-label={board.project.title} role="group">
      {columns.map((column) => (
        <section key={column.id ?? 'none'} className="dashboard-gh-col">
          <h4>
            <span
              className={column.id ? 'gh-column-dot' : 'gh-column-dot none'}
              data-hue={hueOf(column.color)}
              aria-hidden
            />
            {column.id ? column.name : t('dashboard.github.noStatus')}
            <span className="faint"> · {column.items.length}</span>
          </h4>
          <ul>
            {column.items.slice(0, limit).map((item) => (
              <li key={item.id}>
                <Ext href={item.url}>{item.title}</Ext>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
