import { CircleDot, Plus, RefreshCw, Search, Settings, Tag, WifiOff, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Combobox, Select } from '@/bestiaire/Select';
import { EmptyState } from '@/components/Illustration';
import { useAnchor } from '@/components/Popover';
import { Segmented } from '@/components/ui';
import { describeError, useLocale, useT } from '@/i18n';
import { useGitHub } from '@/lib/github';
import { useGitHubIssues } from '@/store/githubIssues';
import { useUiStore } from '@/store/ui';
import { IssueDetailPane } from './IssueDetailPane';
import { IssueList } from './IssueList';
import { hasFilters, parseRepo, pendingNumbers } from './issuesModel';
import { NamePicker } from './NamePicker';
import { NewIssueDialog } from './NewIssueDialog';
import './issues.css';

/** Délai avant de relancer la recherche pendant la frappe. */
const SEARCH_DELAY = 350;

/**
 * Issues GitHub (C3.3) : dépôt, filtres (état, étiquettes, personne, jalon, texte), liste
 * virtualisée de 1 000 issues au plus et l'issue ouverte à côté. Chargée à la demande
 * (`React.lazy`, `App.tsx`). Sans réseau, tout vient du cache (C3.2) : la vue le signale.
 */
export default function GitHubIssues() {
  const t = useT();
  const locale = useLocale();
  const enabled = useGitHub((s) => s.enabled);
  const accounts = useGitHub((s) => s.accounts);
  const outbox = useGitHub((s) => s.outbox);
  const account = useGitHubIssues((s) => s.account);
  const repo = useGitHubIssues((s) => s.repo);
  const repos = useGitHubIssues((s) => s.repos);
  const filters = useGitHubIssues((s) => s.filters);
  const items = useGitHubIssues((s) => s.items);
  const total = useGitHubIssues((s) => s.total);
  const loading = useGitHubIssues((s) => s.loading);
  const error = useGitHubIssues((s) => s.error);
  const offline = useGitHubIssues((s) => s.offline);
  const fetchedAt = useGitHubIssues((s) => s.fetchedAt);
  const selected = useGitHubIssues((s) => s.selected);
  const meta = useGitHubIssues((s) => s.meta);
  const milestones = useGitHubIssues((s) => s.milestones);
  const { setFilters, select, setRepo, setAccount, reload } = useGitHubIssues.getState();
  const [repoDraft, setRepoDraft] = useState(repo ?? '');
  const [search, setSearch] = useState(filters.search);
  const [creating, setCreating] = useState(false);
  const labelsPicker = useAnchor();

  useEffect(() => {
    void useGitHubIssues.getState().open();
  }, []);
  // Astuce React : le brouillon suit le dépôt choisi sans effet. L'état est ajusté pendant le
  // rendu quand le dépôt change (react.dev, « Adjusting some state when a prop changes »).
  const [draftFor, setDraftFor] = useState(repo);
  if (draftFor !== repo) {
    setDraftFor(repo);
    setRepoDraft(repo ?? '');
  }
  // Rejeu de la file terminé (retour du réseau) : liste et issue ouverte relues, les
  // modifications « en attente » prennent leur forme définitive.
  const flushing = useGitHub((s) => s.flushing);
  const wasFlushing = useRef(false);
  useEffect(() => {
    if (wasFlushing.current && !flushing) {
      const issues = useGitHubIssues.getState();
      void issues.reload();
      if (issues.selected !== null) void issues.select(issues.selected);
    }
    wasFlushing.current = flushing;
  }, [flushing]);
  // Recherche relancée après une pause dans la frappe (debounce).
  useEffect(() => {
    if (search === useGitHubIssues.getState().filters.search) return;
    const timer = setTimeout(() => setFilters({ search }), SEARCH_DELAY);
    return () => clearTimeout(timer);
  }, [search, setFilters]);

  const pending = useMemo(() => pendingNumbers(outbox, repo ?? ''), [outbox, repo]);
  const repoSuggestions = useMemo(() => repos.map((r) => r.fullName), [repos]);
  const number = useMemo(() => new Intl.NumberFormat(locale), [locale]);

  if (!enabled || !accounts.length)
    return (
      <div className="gh-issues">
        <EmptyState
          kind="board"
          title={t('github.issues.setupTitle')}
          hint={t('github.issues.setupHint')}
        >
          <button
            className="btn primary"
            onClick={() => useUiStore.getState().openSettings('connectors')}
          >
            <Settings size={14} /> {t('github.issues.openSettings')}
          </button>
        </EmptyState>
      </div>
    );

  const chooseRepo = (value: string) => {
    const parsed = parseRepo(value);
    if (parsed && parsed !== repo) void setRepo(parsed);
  };
  const shown = filters.labels.length
    ? t('github.issues.labelsCount', { count: filters.labels.length })
    : t('github.issues.labels');

  return (
    <div className="gh-issues">
      <header className="gh-head">
        <h1>
          <CircleDot size={20} aria-hidden /> {t('github.issues.heading')}
        </h1>
        {accounts.length > 1 && (
          <Select
            className="setting-select"
            aria-label={t('github.issues.account')}
            value={account ?? accounts[0].id}
            options={accounts.map((a) => ({ value: a.id, label: a.name || a.host }))}
            onChange={(id) => void setAccount(id)}
          />
        )}
        <form
          className="gh-repo"
          onSubmit={(e) => {
            e.preventDefault();
            chooseRepo(repoDraft);
          }}
        >
          <Combobox
            className="input"
            aria-label={t('github.issues.repo')}
            placeholder={t('github.issues.repoPlaceholder')}
            value={repoDraft}
            suggestions={repoSuggestions}
            onChange={setRepoDraft}
            onPick={chooseRepo}
          />
        </form>
        <span className="spacer" />
        {offline && fetchedAt && (
          <span className="gh-offline" role="status">
            <WifiOff size={14} aria-hidden />
            {t('github.issues.offline', {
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
          disabled={!repo || loading}
          title={t('github.issues.refresh')}
          aria-label={t('github.issues.refresh')}
          onClick={() => void reload()}
        >
          <RefreshCw size={15} className={loading ? 'spin' : undefined} />
        </button>
        <button className="btn primary small" disabled={!repo} onClick={() => setCreating(true)}>
          <Plus size={14} /> {t('github.issues.new')}
        </button>
      </header>

      {!repo ? (
        <EmptyState
          kind="search"
          title={t('github.issues.chooseRepo')}
          hint={t('github.issues.chooseRepoHint')}
        />
      ) : (
        <>
          <div className="gh-filters" role="search">
            <Segmented
              value={filters.state}
              options={[
                { value: 'open', label: t('github.issues.filters.open') },
                { value: 'closed', label: t('github.issues.filters.closed') },
                { value: 'all', label: t('github.issues.filters.all') },
              ]}
              onChange={(state) => setFilters({ state })}
            />
            <label className="gh-search">
              <Search size={14} aria-hidden />
              <input
                className="input"
                type="search"
                aria-label={t('github.issues.search')}
                placeholder={t('github.issues.search')}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            <button
              type="button"
              className={`btn small${filters.labels.length ? ' active' : ''}`}
              onClick={labelsPicker.toggle}
            >
              <Tag size={13} /> {shown}
            </button>
            <Select
              className="setting-select"
              aria-label={t('github.issues.assignee')}
              value={filters.assignee ?? ''}
              options={[
                { value: '', label: t('github.issues.anyAssignee') },
                ...(meta?.assignees ?? []).map((a) => ({ value: a.login, label: `@${a.login}` })),
              ]}
              onChange={(assignee) => setFilters({ assignee: assignee || null })}
            />
            <Select
              className="setting-select"
              aria-label={t('github.issues.milestone')}
              value={filters.milestone ?? ''}
              options={[
                { value: '', label: t('github.issues.anyMilestone') },
                ...milestones.map((m) => ({ value: m, label: m })),
              ]}
              onChange={(milestone) => setFilters({ milestone: milestone || null })}
            />
            {hasFilters(filters) && (
              <button
                type="button"
                className="btn ghost small"
                onClick={() => {
                  setSearch('');
                  setFilters({ labels: [], assignee: null, milestone: null, search: '' });
                }}
              >
                <X size={13} /> {t('github.issues.clearFilters')}
              </button>
            )}
            <span className="spacer" />
            <span className="faint gh-count" aria-live="polite">
              {items.length < total
                ? t('github.issues.countOf', {
                    shown: number.format(items.length),
                    total: number.format(total),
                  })
                : t('github.issues.count', { count: items.length })}
            </span>
          </div>

          <div className="gh-split">
            <div className="gh-list-wrap">
              {loading && !items.length && <div className="loading-bar" />}
              {error != null && <p className="jira-test ko gh-error">{describeError(error)}</p>}
              {!loading && !error && !items.length && (
                <EmptyState kind="search" compact title={t('github.issues.empty')} />
              )}
              {items.length > 0 && (
                <IssueList
                  issues={items}
                  selected={selected}
                  pending={pending}
                  onSelect={select}
                  label={t('github.issues.listLabel', { repo })}
                />
              )}
            </div>
            <IssueDetailPane
              key={selected ?? 'none'}
              pending={selected !== null && pending.has(selected)}
            />
          </div>
        </>
      )}

      {labelsPicker.anchor && (
        <NamePicker
          anchor={labelsPicker.anchor}
          label={t('github.issues.labels')}
          options={(meta?.labels ?? []).map((l) => ({ name: l.name, color: l.color }))}
          value={filters.labels}
          onClose={(labels) => {
            labelsPicker.close();
            if (labels) setFilters({ labels });
          }}
        />
      )}
      <NewIssueDialog open={creating} onClose={() => setCreating(false)} />
    </div>
  );
}
