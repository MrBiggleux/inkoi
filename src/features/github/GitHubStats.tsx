import {
  CircleDot,
  CircleCheck,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  Loader,
  MessageSquareCode,
  RefreshCw,
  Settings,
  WifiOff,
} from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Combobox, Select } from '@/bestiaire/Select';
import { EmptyState } from '@/components/Illustration';
import { Segmented } from '@/components/ui';
import { describeError, useLocale, useT } from '@/i18n';
import { useGitHub } from '@/lib/github';
import { useGitHubIssues } from '@/store/githubIssues';
import { useGitHubRepos } from '@/store/githubRepos';
import { useGitHubStats } from '@/store/githubStats';
import { useUiStore } from '@/store/ui';
import { GitHubTabs } from './GitHubTabs';
import { busiestWeek, isRepoName, STATS_PERIODS } from './statsModel';
import { WeekChart } from './WeekChart';
import './issues.css';
import './stats.css';

/** Chiffre clé : valeur en grand, libellé dessous. */
function Tile({ icon, value, label }: { icon: ReactNode; value: string; label: string }) {
  return (
    <div className="gh-stat-tile">
      <span className="gh-stat-icon" aria-hidden>
        {icon}
      </span>
      <span className="gh-stat-value">{value}</span>
      <span className="gh-stat-label">{label}</span>
    </div>
  );
}

/**
 * Statistiques d'une personne sur un dépôt (C3.9) : commits et lignes par semaine, PR ouvertes,
 * fusionnées et relues, issues ouvertes et fermées, sur un mois, un trimestre, un semestre ou un
 * an. Lecture gardée, relue au plus une fois par heure ; consultable hors ligne. Graphiques aux
 * couleurs du thème, avec les valeurs en clair et un tableau des données.
 */
export default function GitHubStats() {
  const t = useT();
  const locale = useLocale();
  const enabled = useGitHub((s) => s.enabled);
  const accounts = useGitHub((s) => s.accounts);
  const account = useGitHubStats((s) => s.account);
  const repo = useGitHubStats((s) => s.repo);
  const login = useGitHubStats((s) => s.login);
  const weeks = useGitHubStats((s) => s.weeks);
  const stats = useGitHubStats((s) => s.stats);
  const loading = useGitHubStats((s) => s.loading);
  const error = useGitHubStats((s) => s.error);
  const offline = useGitHubStats((s) => s.offline);
  const fetchedAt = useGitHubStats((s) => s.fetchedAt);
  const knownRepos = useGitHubRepos((s) => s.items);
  const issueRepos = useGitHubIssues((s) => s.repos);
  const [draft, setDraft] = useState(repo);

  useEffect(() => {
    void useGitHubStats.getState().open();
  }, []);
  // Le dépôt peut changer ailleurs (compte, mémoire) : le champ suit.
  // Astuce React : ajuster un état pendant le rendu quand une prop change (au lieu d'un effet).
  const [shownRepo, setShownRepo] = useState(repo);
  if (shownRepo !== repo) {
    setShownRepo(repo);
    setDraft(repo);
  }

  const number = useMemo(() => new Intl.NumberFormat(locale), [locale]);
  const day = useMemo(
    () => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', timeZone: 'UTC' }),
    [locale],
  );
  const suggestions = useMemo(
    () => [
      ...new Set([...issueRepos.map((r) => r.fullName), ...knownRepos.map((r) => r.fullName)]),
    ],
    [issueRepos, knownRepos],
  );
  const me = accounts.find((a) => a.id === account)?.login ?? '';
  const people = useMemo(() => {
    const names = new Set((stats?.contributors ?? []).map((c) => c.login));
    if (stats?.login) names.add(stats.login);
    return [...names];
  }, [stats]);
  const busiest = stats ? busiestWeek(stats.weeks) : null;

  const pickRepo = (value: string) => {
    setDraft(value);
    if (isRepoName(value)) void useGitHubStats.getState().setRepo(value);
  };
  const openSettings = () => useUiStore.getState().openSettings('connectors');

  if (!enabled || !accounts.length)
    return (
      <div className="gh-issues">
        <header className="gh-head">
          <GitHubTabs current="stats" />
        </header>
        <EmptyState
          kind="board"
          title={t('github.stats.setupTitle')}
          hint={t('github.issues.setupHint')}
        >
          <button className="btn primary" onClick={openSettings}>
            <Settings size={14} /> {t('github.issues.openSettings')}
          </button>
        </EmptyState>
      </div>
    );

  return (
    <div className="gh-issues gh-stats">
      <header className="gh-head">
        <GitHubTabs current="stats" />
        {accounts.length > 1 && (
          <Select
            className="setting-select"
            aria-label={t('github.issues.account')}
            value={account ?? accounts[0].id}
            options={accounts.map((a) => ({ value: a.id, label: a.name || a.host }))}
            onChange={(id) => void useGitHubStats.getState().setAccount(id)}
          />
        )}
      </header>

      <div className="gh-filters" role="group" aria-label={t('github.stats.filters')}>
        <form
          className="gh-stats-repo"
          onSubmit={(e) => {
            e.preventDefault();
            pickRepo(draft);
          }}
        >
          <Combobox
            className="input"
            aria-label={t('github.stats.repo')}
            placeholder={t('github.issues.repoPlaceholder')}
            value={draft}
            suggestions={suggestions}
            onChange={setDraft}
            onPick={pickRepo}
          />
        </form>
        <Select
          className="setting-select"
          aria-label={t('github.stats.person')}
          value={login ?? ''}
          options={[
            { value: '', label: me ? t('github.stats.me', { login: me }) : t('github.stats.self') },
            ...people.filter((p) => p !== me).map((p) => ({ value: p, label: `@${p}` })),
          ]}
          onChange={(value) => void useGitHubStats.getState().setLogin(value || null)}
        />
        <Segmented
          value={String(weeks)}
          options={STATS_PERIODS.map((w) => ({
            value: String(w),
            label: t(`github.stats.periods.w${w}`),
          }))}
          onChange={(value) =>
            void useGitHubStats.getState().setWeeks(Number(value) as (typeof STATS_PERIODS)[number])
          }
        />
        {fetchedAt && !offline && stats && (
          <span className="faint gh-count">
            {t('github.stats.computedAt', {
              time: new Date(fetchedAt).toLocaleTimeString(locale, { timeStyle: 'short' }),
            })}
          </span>
        )}
        {/* Actualiser : au bout de la barre des filtres, comme sur les autres onglets. */}
        <span className="spacer" />
        {offline && fetchedAt && (
          <span className="gh-offline" role="status">
            <WifiOff size={14} aria-hidden />
            {t('github.stats.offline', {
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
          disabled={loading || !isRepoName(repo)}
          title={t('github.issues.refresh')}
          aria-label={t('github.issues.refresh')}
          onClick={() => void useGitHubStats.getState().reload()}
        >
          <RefreshCw size={15} className={loading ? 'spin' : undefined} />
        </button>
      </div>

      {error != null && <p className="jira-test ko gh-error">{describeError(error)}</p>}
      {!isRepoName(repo) ? (
        <EmptyState kind="search" compact title={t('github.stats.chooseRepo')} />
      ) : (
        stats && (
          <div className="gh-stats-body">
            <p className="gh-stats-who">
              {t('github.stats.summary', {
                login: stats.login,
                repo: stats.repo,
                period: t(`github.stats.periods.w${weeks}`).toLowerCase(),
              })}
            </p>
            <div className="gh-stat-tiles">
              <Tile
                icon={<GitCommitHorizontal size={16} />}
                value={stats.computing ? '…' : number.format(stats.commits)}
                label={t('github.stats.commits')}
              />
              <Tile
                icon={<span className="gh-stat-sign">+</span>}
                value={stats.computing ? '…' : number.format(stats.additions)}
                label={t('github.stats.additions')}
              />
              <Tile
                icon={<span className="gh-stat-sign">−</span>}
                value={stats.computing ? '…' : number.format(stats.deletions)}
                label={t('github.stats.deletions')}
              />
              <Tile
                icon={<GitPullRequest size={16} />}
                value={number.format(stats.counts.pullsOpened)}
                label={t('github.stats.pullsOpened')}
              />
              <Tile
                icon={<GitMerge size={16} />}
                value={number.format(stats.counts.pullsMerged)}
                label={t('github.stats.pullsMerged')}
              />
              <Tile
                icon={<MessageSquareCode size={16} />}
                value={number.format(stats.counts.pullsReviewed)}
                label={t('github.stats.pullsReviewed')}
              />
              <Tile
                icon={<CircleDot size={16} />}
                value={number.format(stats.counts.issuesOpened)}
                label={t('github.stats.issuesOpened')}
              />
              <Tile
                icon={<CircleCheck size={16} />}
                value={number.format(stats.counts.issuesClosed)}
                label={t('github.stats.issuesClosed')}
              />
            </div>
            {stats.computing ? (
              <p className="gh-stats-computing" role="status">
                <Loader size={14} className={loading ? 'spin' : undefined} aria-hidden />
                {loading ? t('github.stats.computing') : t('github.stats.computingLater')}
              </p>
            ) : stats.weeks.length ? (
              <>
                <div className="gh-stats-charts">
                  <WeekChart
                    weeks={stats.weeks}
                    mode="commits"
                    title={t('github.stats.commitsPerWeek')}
                  />
                  <WeekChart
                    weeks={stats.weeks}
                    mode="lines"
                    title={t('github.stats.linesPerWeek')}
                  />
                </div>
                {busiest && (
                  <p className="faint gh-stats-note">
                    {t('github.stats.busiest', {
                      week: day.format(new Date(busiest.week * 1000)),
                      count: busiest.commits,
                      n: number.format(busiest.commits),
                    })}
                  </p>
                )}
                <details className="gh-stats-table">
                  <summary>{t('github.stats.showData')}</summary>
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">{t('github.stats.week')}</th>
                        <th scope="col">{t('github.stats.commits')}</th>
                        <th scope="col">{t('github.stats.additions')}</th>
                        <th scope="col">{t('github.stats.deletions')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {stats.weeks.map((w) => (
                        <tr key={w.week}>
                          <th scope="row">{day.format(new Date(w.week * 1000))}</th>
                          <td>{number.format(w.commits)}</td>
                          <td>{number.format(w.additions)}</td>
                          <td>{number.format(w.deletions)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </details>
              </>
            ) : (
              <EmptyState kind="search" compact title={t('github.stats.noCommits')} />
            )}
          </div>
        )
      )}
      {loading && !stats && isRepoName(repo) && <div className="loading-bar" />}
    </div>
  );
}
