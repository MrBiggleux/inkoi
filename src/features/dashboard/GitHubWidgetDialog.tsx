import type { ProjectSummary, RepositoryList } from '@bestiaire/connectors';
import { useEffect, useMemo, useState } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { Combobox, Select } from '@/bestiaire/Select';
import { useT, type MessageKey } from '@/i18n';
import { githubRead, useGitHub } from '@/lib/github';
import {
  GITHUB_SOURCES,
  PROJECT_LAYOUTS,
  PULL_LISTS,
  STATS_WEEKS,
  isRepo,
  readGitHubView,
  type GitHubSource,
  type GitHubView,
  type ProjectLayout,
  type PullListName,
} from './github';
import type { Widget } from './model';
import type { DraftWidget } from './WidgetDialog';

/** Taille d'un widget GitHub neuf, selon sa source (colonnes × lignes de la grille). */
const SIZES: Record<GitHubSource, [number, number]> = {
  repos: [4, 3],
  pulls: [4, 3],
  issues: [4, 3],
  stats: [6, 3],
  project: [8, 4],
};

/**
 * Ajout ou modification d'un widget GitHub (C6.3) : compte, source, puis selon la source la liste
 * de PR, le dépôt et le jalon, la personne et la période, ou le projet et sa disposition. Les
 * dépôts et projets proposés viennent du cache GitHub ; un dépôt se tape aussi à la main.
 */
export function GitHubWidgetDialog({
  initial,
  onClose,
  onSave,
}: {
  initial: Widget | null;
  onClose: () => void;
  onSave: (widget: DraftWidget, isNew: boolean) => void;
}) {
  const t = useT();
  const start = useMemo(
    () => readGitHubView((initial?.view ?? { type: 'github' }) as Record<string, unknown>),
    [initial],
  );
  const accounts = useGitHub((s) => s.accounts);
  const [title, setTitle] = useState(initial?.title ?? '');
  const [accountId, setAccountId] = useState(start.accountId ?? accounts[0]?.id ?? '');
  const [source, setSource] = useState<GitHubSource>(start.source);
  const [list, setList] = useState<PullListName>(start.list ?? 'reviewRequested');
  const [repo, setRepo] = useState(start.repo ?? '');
  const [milestone, setMilestone] = useState(start.milestone ?? '');
  const [login, setLogin] = useState(start.login ?? '');
  const [weeks, setWeeks] = useState(start.weeks ?? 12);
  const [projectId, setProjectId] = useState(start.projectId ?? '');
  const [layout, setLayout] = useState<ProjectLayout>(start.layout ?? 'board');
  const [limit, setLimit] = useState(start.limit ?? 8);
  const [repos, setRepos] = useState<string[]>([]);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);

  useEffect(() => {
    if (!useGitHub.getState().loaded) void useGitHub.getState().load();
  }, []);

  // Dépôts et projets proposés : lus une fois par compte (cache hors ligne compris).
  const account = accountId || accounts[0]?.id || '';
  useEffect(() => {
    if (!account) return;
    let alive = true;
    const input = { accountId: account };
    void githubRead<RepositoryList>('repositories', input)
      .then((r) => alive && setRepos(r.value.items.map((i) => i.fullName)))
      .catch(() => alive && setRepos([]));
    void githubRead<ProjectSummary[]>('account_projects', input)
      .then((r) => alive && setProjects(r.value.filter((p) => !p.closed)))
      .catch(() => alive && setProjects([]));
    return () => {
      alive = false;
    };
  }, [account]);

  const needsRepo = source === 'issues' || source === 'stats';
  const valid =
    accounts.length > 0 &&
    (!needsRepo || isRepo(repo.trim())) &&
    (source !== 'project' || !!projectId);

  const submit = () => {
    if (!valid) return;
    const view: GitHubView = {
      ...((initial?.view ?? {}) as Record<string, unknown>),
      type: 'github',
      source,
      accountId: account || null,
      repo: needsRepo ? repo.trim() : null,
      list,
      milestone: source === 'issues' && milestone.trim() ? milestone.trim() : null,
      login: source === 'stats' && login.trim() ? login.trim() : null,
      weeks,
      projectId: source === 'project' ? projectId : null,
      layout,
      limit: Math.min(50, Math.max(1, Math.round(limit) || 1)),
    };
    const [w, h] = SIZES[source];
    onSave(
      {
        ...(initial ?? {}),
        id: initial?.id,
        title: title.trim(),
        w: initial?.w ?? w,
        h: initial?.h ?? h,
        view,
        query: null,
      },
      !initial,
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={initial ? t('dashboard.editor.editTitle') : t('dashboard.editor.addTitle')}
      closeLabel={t('common.close')}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('common.kit.cancel')}
          </button>
          <button type="button" className="btn primary" disabled={!valid} onClick={submit}>
            {t('dashboard.editor.save')}
          </button>
        </>
      }
    >
      <form
        className="modal-body dashboard-form"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <p className="hint dashboard-form-type">{t('dashboard.types.github')}</p>
        {accounts.length === 0 && <p className="hint">{t('dashboard.github.noAccount')}</p>}
        <label className="field full">
          <span>{t('dashboard.editor.name')}</span>
          <input
            className="input"
            value={title}
            placeholder={t('dashboard.editor.namePlaceholder')}
            onChange={(e) => setTitle(e.target.value)}
            data-autofocus
          />
        </label>
        <div className="dashboard-form-row">
          {accounts.length > 1 && (
            <label className="field">
              <span>{t('dashboard.github.account')}</span>
              <Select
                className="setting-select"
                aria-label={t('dashboard.github.account')}
                value={account}
                options={accounts.map((a) => ({ value: a.id, label: a.login ?? a.name }))}
                onChange={(id) => {
                  setAccountId(id);
                  setProjectId('');
                }}
              />
            </label>
          )}
          <label className="field">
            <span>{t('dashboard.github.source')}</span>
            <Select
              className="setting-select"
              aria-label={t('dashboard.github.source')}
              value={source}
              options={GITHUB_SOURCES.map((s) => ({
                value: s,
                label: t(`dashboard.github.sources.${s}` as MessageKey),
              }))}
              onChange={(v) => setSource(v as GitHubSource)}
            />
          </label>
        </div>

        {source === 'pulls' && (
          <label className="field full">
            <span>{t('dashboard.github.list')}</span>
            <Select
              className="setting-select wide"
              aria-label={t('dashboard.github.list')}
              value={list}
              options={PULL_LISTS.map((l) => ({
                value: l,
                label: t(`dashboard.github.listNames.${l}` as MessageKey),
              }))}
              onChange={(v) => setList(v as PullListName)}
            />
          </label>
        )}

        {needsRepo && (
          <label className="field full">
            <span>{t('dashboard.github.repo')}</span>
            <Combobox
              className="input"
              aria-label={t('dashboard.github.repo')}
              value={repo}
              placeholder={t('dashboard.github.repoPlaceholder')}
              suggestions={repos}
              onChange={setRepo}
            />
          </label>
        )}
        {needsRepo && repo.trim() !== '' && !isRepo(repo.trim()) && (
          <p className="hint">{t('dashboard.github.repoFormat')}</p>
        )}

        {source === 'issues' && (
          <label className="field full">
            <span>{t('dashboard.github.milestoneField')}</span>
            <input
              className="input"
              value={milestone}
              placeholder={t('dashboard.github.milestonePlaceholder')}
              onChange={(e) => setMilestone(e.target.value)}
            />
          </label>
        )}

        {source === 'stats' && (
          <div className="dashboard-form-row">
            <label className="field">
              <span>{t('dashboard.github.login')}</span>
              <input
                className="input"
                value={login}
                placeholder={t('dashboard.github.loginPlaceholder')}
                onChange={(e) => setLogin(e.target.value)}
              />
            </label>
            <label className="field">
              <span>{t('dashboard.github.weeks')}</span>
              <Select
                className="setting-select"
                aria-label={t('dashboard.github.weeks')}
                value={String(weeks)}
                options={STATS_WEEKS.map((w) => ({
                  value: String(w),
                  label: t('dashboard.github.weeksCount', { count: w }),
                }))}
                onChange={(v) => setWeeks(Number(v))}
              />
            </label>
          </div>
        )}

        {source === 'project' && (
          <div className="dashboard-form-row">
            <label className="field">
              <span>{t('dashboard.github.project')}</span>
              <Select
                className="setting-select"
                aria-label={t('dashboard.github.project')}
                value={projectId}
                placeholder={t('dashboard.github.chooseProject')}
                options={projects.map((p) => ({ value: p.id, label: `${p.owner} · ${p.title}` }))}
                onChange={setProjectId}
              />
            </label>
            <label className="field">
              <span>{t('dashboard.github.layout')}</span>
              <Select
                className="setting-select"
                aria-label={t('dashboard.github.layout')}
                value={layout}
                options={PROJECT_LAYOUTS.map((l) => ({
                  value: l,
                  label: t(`dashboard.github.layouts.${l}` as MessageKey),
                }))}
                onChange={(v) => setLayout(v as ProjectLayout)}
              />
            </label>
          </div>
        )}
        {source === 'project' && projects.length === 0 && (
          <p className="hint">{t('dashboard.github.noProject')}</p>
        )}

        {source !== 'stats' && (
          <label className="field">
            <span>{t('dashboard.github.limit')}</span>
            <input
              className="input dashboard-limit"
              type="number"
              min={1}
              max={50}
              value={limit}
              onChange={(e) => setLimit(Number(e.target.value))}
            />
          </label>
        )}
      </form>
    </Modal>
  );
}
