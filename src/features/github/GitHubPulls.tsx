import { Plus, RefreshCw, Search, Settings, WifiOff, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Combobox, Select } from '@/bestiaire/Select';
import { EmptyState } from '@/components/Illustration';
import { Segmented } from '@/components/ui';
import { describeError, useLocale, useT } from '@/i18n';
import { useGitHub } from '@/lib/github';
import { useGitHubPulls } from '@/store/githubPulls';
import { useGitHubRepos } from '@/store/githubRepos';
import { useUiStore } from '@/store/ui';
import { GitHubTabs } from './GitHubTabs';
import { PullRow } from './PullBits';
import { cleanOwners, filterPulls, itemsOf, PULL_LISTS, totalOf } from './pullsModel';
import { ownersOf } from './reposModel';
import './issues.css';

/**
 * Pull requests (C3.8) : à relire, les miennes, assignées et celles des dépôts suivis (jusqu'à
 * cinq propriétaires), avec leurs vérifications, relectures, conflits et étiquettes. Une
 * recherche par liste, toutes dans une requête ; consultable hors ligne. Un clic ouvre la PR
 * sur GitHub.
 */
export default function GitHubPulls() {
  const t = useT();
  const locale = useLocale();
  const enabled = useGitHub((s) => s.enabled);
  const accounts = useGitHub((s) => s.accounts);
  const account = useGitHubPulls((s) => s.account);
  const lists = useGitHubPulls((s) => s.lists);
  const loading = useGitHubPulls((s) => s.loading);
  const error = useGitHubPulls((s) => s.error);
  const offline = useGitHubPulls((s) => s.offline);
  const fetchedAt = useGitHubPulls((s) => s.fetchedAt);
  const list = useGitHubPulls((s) => s.list);
  const owners = useGitHubPulls((s) => s.owners);
  const search = useGitHubPulls((s) => s.search);
  const repos = useGitHubRepos((s) => s.items);
  const [ownerDraft, setOwnerDraft] = useState('');

  useEffect(() => {
    void useGitHubPulls.getState().open();
  }, []);

  const items = useMemo(() => filterPulls(itemsOf(lists, list), search), [lists, list, search]);
  const number = useMemo(() => new Intl.NumberFormat(locale), [locale]);
  // Suggestions de propriétaires : ceux des dépôts déjà lus (onglet Dépôts).
  const suggestions = useMemo(
    () =>
      ownersOf(repos)
        .map((o) => o.owner)
        .filter((o) => !owners.includes(o)),
    [repos, owners],
  );

  const openSettings = () => useUiStore.getState().openSettings('connectors');
  const addOwner = (value: string) => {
    const next = cleanOwners([...owners, value]);
    setOwnerDraft('');
    if (next.length !== owners.length) void useGitHubPulls.getState().setOwners(next);
  };

  if (!enabled || !accounts.length)
    return (
      <div className="gh-issues">
        <header className="gh-head">
          <GitHubTabs current="pulls" />
        </header>
        <EmptyState
          kind="board"
          title={t('github.pulls.setupTitle')}
          hint={t('github.issues.setupHint')}
        >
          <button className="btn primary" onClick={openSettings}>
            <Settings size={14} /> {t('github.issues.openSettings')}
          </button>
        </EmptyState>
      </div>
    );

  return (
    <div className="gh-issues">
      <header className="gh-head">
        <GitHubTabs current="pulls" />
        {accounts.length > 1 && (
          <Select
            className="setting-select"
            aria-label={t('github.issues.account')}
            value={account ?? accounts[0].id}
            options={accounts.map((a) => ({ value: a.id, label: a.name || a.host }))}
            onChange={(id) => void useGitHubPulls.getState().setAccount(id)}
          />
        )}
        <span className="spacer" />
        {offline && fetchedAt && (
          <span className="gh-offline" role="status">
            <WifiOff size={14} aria-hidden />
            {t('github.pulls.offline', {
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
          onClick={() => void useGitHubPulls.getState().reload()}
        >
          <RefreshCw size={15} className={loading ? 'spin' : undefined} />
        </button>
      </header>

      <div className="gh-filters" role="search">
        <Segmented
          value={list}
          options={PULL_LISTS.map((id) => ({
            value: id,
            label: `${t(`github.pulls.lists.${id}`)} · ${number.format(totalOf(lists, id))}`,
          }))}
          onChange={(next) => useGitHubPulls.getState().setList(next)}
        />
        <label className="gh-search gh-project-filter">
          <Search size={14} aria-hidden />
          <input
            className="input"
            type="search"
            aria-label={t('github.pulls.search')}
            placeholder={t('github.pulls.search')}
            value={search}
            onChange={(e) => useGitHubPulls.getState().setSearch(e.target.value)}
          />
        </label>
      </div>

      {list === 'watched' && (
        <div className="gh-filters gh-owners" role="group" aria-label={t('github.pulls.owners')}>
          <span className="faint">{t('github.pulls.owners')}</span>
          {owners.map((owner) => (
            <span key={owner} className="gh-label">
              {owner}
              <button
                type="button"
                className="icon-btn small"
                aria-label={t('github.pulls.removeOwner', { owner })}
                onClick={() =>
                  void useGitHubPulls.getState().setOwners(owners.filter((o) => o !== owner))
                }
              >
                <X size={12} />
              </button>
            </span>
          ))}
          {owners.length < 5 && (
            <form
              className="gh-owner-add"
              onSubmit={(e) => {
                e.preventDefault();
                addOwner(ownerDraft);
              }}
            >
              <Combobox
                className="input"
                aria-label={t('github.pulls.addOwner')}
                placeholder={t('github.pulls.addOwner')}
                value={ownerDraft}
                suggestions={suggestions}
                onChange={setOwnerDraft}
                onPick={addOwner}
              />
              <button
                type="submit"
                className="icon-btn"
                aria-label={t('github.pulls.addOwner')}
                disabled={!ownerDraft.trim()}
              >
                <Plus size={14} />
              </button>
            </form>
          )}
          {!owners.length && <span className="faint">{t('github.pulls.noOwners')}</span>}
        </div>
      )}

      {error != null && <p className="jira-test ko gh-error">{describeError(error)}</p>}
      {loading && !lists && <div className="loading-bar" />}
      {lists && !items.length ? (
        <EmptyState kind="search" compact title={t(`github.pulls.empty.${list}`)} />
      ) : (
        items.length > 0 && (
          <div className="gh-pull-scroll">
            <ul className="gh-pull-list" aria-label={t(`github.pulls.lists.${list}`)}>
              {items.map((pr) => (
                <PullRow key={pr.id} pr={pr} />
              ))}
            </ul>
            {totalOf(lists, list) > itemsOf(lists, list).length && (
              <p className="faint gh-project-note">
                {t('github.pulls.more', {
                  shown: number.format(itemsOf(lists, list).length),
                  total: number.format(totalOf(lists, list)),
                })}
              </p>
            )}
          </div>
        )
      )}
    </div>
  );
}
