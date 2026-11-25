import { Plus, RefreshCw, Search, Settings, WifiOff } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Select } from '@/bestiaire/Select';
import { EmptyState } from '@/components/Illustration';
import { Segmented } from '@/components/ui';
import { describeError, useLocale, useT } from '@/i18n';
import { useGitHub } from '@/lib/github';
import { isMissingScope, useGitHubProjects } from '@/store/githubProjects';
import { toast } from '@/store/toasts';
import { useUiStore } from '@/store/ui';
import { AddProjectItemDialog } from './AddProjectItemDialog';
import { GitHubTabs } from './GitHubTabs';
import { ProjectKanban } from './ProjectKanban';
import { ProjectTable } from './ProjectTable';
import { columnFields, columnsOf, filterItems } from './projectsModel';
import './issues.css';
import './projects.css';

/** Délai avant d'appliquer le filtre pendant la frappe. */
const FILTER_DELAY = 250;

/**
 * Tableau GitHub Projects (C3.5) : projets du compte, de ses organisations et du dépôt ouvert,
 * vues enregistrées du projet, colonnes (Kanban) ou liste, champ des colonnes au choix (choix
 * unique ou itération), filtre façon GitHub, déplacement des cartes et ajout d'une issue.
 * Chargée à la demande (`React.lazy`, `App.tsx`). Sans réseau, le dernier tableau lu reste
 * affiché et un déplacement attend.
 */
export default function GitHubProjects() {
  const t = useT();
  const locale = useLocale();
  const enabled = useGitHub((s) => s.enabled);
  const accounts = useGitHub((s) => s.accounts);
  const outbox = useGitHub((s) => s.outbox);
  const flushing = useGitHub((s) => s.flushing);
  const account = useGitHubProjects((s) => s.account);
  const projects = useGitHubProjects((s) => s.projects);
  const projectsLoading = useGitHubProjects((s) => s.projectsLoading);
  const projectsError = useGitHubProjects((s) => s.projectsError);
  const projectId = useGitHubProjects((s) => s.projectId);
  const board = useGitHubProjects((s) => s.board);
  const loading = useGitHubProjects((s) => s.loading);
  const error = useGitHubProjects((s) => s.error);
  const offline = useGitHubProjects((s) => s.offline);
  const fetchedAt = useGitHubProjects((s) => s.fetchedAt);
  const viewId = useGitHubProjects((s) => s.viewId);
  const layout = useGitHubProjects((s) => s.layout);
  const columnField = useGitHubProjects((s) => s.columnField);
  const filter = useGitHubProjects((s) => s.filter);
  const store = useGitHubProjects.getState();
  const [draft, setDraft] = useState(filter);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    void useGitHubProjects.getState().open();
  }, []);
  // Astuce React : le champ de filtre suit celui de la vue choisie, ajusté pendant le rendu
  // plutôt que dans un effet (react.dev, « Adjusting some state when a prop changes »).
  const [draftFor, setDraftFor] = useState(filter);
  if (draftFor !== filter) {
    setDraftFor(filter);
    setDraft(filter);
  }
  useEffect(() => {
    if (draft === useGitHubProjects.getState().filter) return;
    const timer = setTimeout(() => useGitHubProjects.getState().setFilter(draft), FILTER_DELAY);
    return () => clearTimeout(timer);
  }, [draft]);
  // Rejeu terminé (retour du réseau) : le tableau est relu, les cartes « en attente » se posent.
  const wasFlushing = useRef(false);
  useEffect(() => {
    if (wasFlushing.current && !flushing) void useGitHubProjects.getState().reload();
    wasFlushing.current = flushing;
  }, [flushing]);

  const pending = useMemo(
    () =>
      new Set(
        outbox
          .filter((i) => i.action === 'move_project_item' && i.status === 'pending')
          .map((i) => String((i.input as { itemId?: string }).itemId)),
      ),
    [outbox],
  );
  const items = useMemo(() => (board ? filterItems(board, filter) : []), [board, filter]);
  const columns = useMemo(
    () => (board ? columnsOf(board, columnField, items) : []),
    [board, columnField, items],
  );
  const view = board?.views?.find((v) => v.id === viewId) ?? null;
  const field = board?.fields.find((f) => f.id === columnField);
  const number = useMemo(() => new Intl.NumberFormat(locale), [locale]);

  const onMove = useCallback(
    (itemId: string, value: string | null) => {
      if (!columnField) return;
      useGitHubProjects
        .getState()
        .move(itemId, columnField, value)
        .then((queued) => queued && toast(t('github.issues.queued'), 'info'))
        .catch((e: unknown) => toast(describeError(e), 'error'));
    },
    [columnField, t],
  );

  const openSettings = () => useUiStore.getState().openSettings('connectors');

  if (!enabled || !accounts.length)
    return (
      <div className="gh-issues">
        <header className="gh-head">
          <GitHubTabs current="projects" />
        </header>
        <EmptyState
          kind="board"
          title={t('github.projects.setupTitle')}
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
        <GitHubTabs current="projects" />
        {accounts.length > 1 && (
          <Select
            className="setting-select"
            aria-label={t('github.issues.account')}
            value={account ?? accounts[0].id}
            options={accounts.map((a) => ({ value: a.id, label: a.name || a.host }))}
            onChange={(id) => void store.setAccount(id)}
          />
        )}
        {projects.length > 0 && (
          <Select
            className="setting-select gh-project-picker"
            aria-label={t('github.projects.project')}
            value={projectId ?? ''}
            options={[
              ...(projectId ? [] : [{ value: '', label: t('github.projects.choose') }]),
              ...projects.map((p) => ({
                value: p.id,
                label: `${p.title} · ${p.owner}${p.closed ? ` (${t('github.projects.closed')})` : ''}`,
              })),
            ]}
            onChange={(id) => id && void store.selectProject(id)}
          />
        )}
        <span className="spacer" />
        {offline && fetchedAt && (
          <span className="gh-offline" role="status">
            <WifiOff size={14} aria-hidden />
            {t('github.projects.offline', {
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
          disabled={loading || projectsLoading}
          title={t('github.issues.refresh')}
          aria-label={t('github.issues.refresh')}
          onClick={() => {
            void store.loadProjects();
            void store.reload();
          }}
        >
          <RefreshCw size={15} className={loading || projectsLoading ? 'spin' : undefined} />
        </button>
        <button className="btn primary small" disabled={!board} onClick={() => setAdding(true)}>
          <Plus size={14} /> {t('github.projects.add')}
        </button>
      </header>

      {isMissingScope(projectsError) || isMissingScope(error) ? (
        <EmptyState
          kind="board"
          title={t('github.projects.scopeTitle')}
          hint={t('github.projects.scopeHint')}
        >
          <button className="btn primary" onClick={openSettings}>
            <Settings size={14} /> {t('github.issues.openSettings')}
          </button>
        </EmptyState>
      ) : projectsError != null && !projects.length ? (
        <p className="jira-test ko gh-error">{describeError(projectsError)}</p>
      ) : !projectId ? (
        projectsLoading ? (
          <div className="loading-bar" />
        ) : (
          <EmptyState
            kind="board"
            title={projects.length ? t('github.projects.chooseTitle') : t('github.projects.none')}
            hint={projects.length ? t('github.projects.chooseHint') : t('github.projects.noneHint')}
          />
        )
      ) : (
        <>
          {board && (
            <div className="gh-filters" role="search">
              {board.views?.length > 0 && (
                <div className="gh-views" role="group" aria-label={t('github.projects.views')}>
                  {board.views.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      className={`gh-view${v.id === viewId ? ' active' : ''}`}
                      aria-pressed={v.id === viewId}
                      onClick={() => store.selectView(v.id)}
                    >
                      {v.name}
                    </button>
                  ))}
                </div>
              )}
              <Segmented
                value={layout}
                options={[
                  { value: 'board', label: t('github.projects.layout.board') },
                  { value: 'table', label: t('github.projects.layout.table') },
                ]}
                onChange={(next) => store.setLayout(next)}
              />
              {columnFields(board).length > 0 && (
                <Select
                  className="setting-select"
                  aria-label={t('github.projects.columnsBy')}
                  value={columnField ?? ''}
                  options={columnFields(board).map((f) => ({
                    value: f.id,
                    label: t('github.projects.columnsByField', { field: f.name }),
                  }))}
                  onChange={(id) => store.setColumnField(id)}
                />
              )}
              <label className="gh-search gh-project-filter">
                <Search size={14} aria-hidden />
                <input
                  className="input"
                  type="search"
                  aria-label={t('github.projects.filter')}
                  placeholder={t('github.projects.filterPlaceholder')}
                  title={t('github.projects.filterHelp')}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                />
              </label>
              <span className="spacer" />
              <span className="faint gh-count" aria-live="polite">
                {t('github.projects.count', {
                  count: items.length,
                  n: number.format(items.length),
                })}
              </span>
            </div>
          )}
          {view?.layout === 'roadmap' && (
            <p className="faint gh-project-note">{t('github.projects.roadmapNote')}</p>
          )}
          {board?.truncated && (
            <p className="faint gh-project-note">{t('github.projects.truncated')}</p>
          )}
          {error != null && <p className="jira-test ko gh-error">{describeError(error)}</p>}
          {loading && !board && <div className="loading-bar" />}
          {board &&
            (!items.length ? (
              <EmptyState kind="search" compact title={t('github.projects.empty')} />
            ) : layout === 'board' ? (
              <ProjectKanban
                columns={columns}
                fieldName={field?.name ?? ''}
                pending={pending}
                account={account}
                onMove={onMove}
              />
            ) : (
              <ProjectTable
                board={board}
                items={items}
                fieldId={columnField}
                groupField={view?.groupField ?? null}
                pending={pending}
                account={account}
                onMove={onMove}
              />
            ))}
        </>
      )}
      <AddProjectItemDialog open={adding} onClose={() => setAdding(false)} />
    </div>
  );
}
