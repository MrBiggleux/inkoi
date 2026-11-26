import { Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { Select } from '@/bestiaire/Select';
import { describeError, useT, type MessageKey } from '@/i18n';
import { jiraBoards, jiraFilters, useJira, type JiraBoardInfo, type JiraFilter } from '@/lib/jira';
import {
  JIRA_CHARTS,
  JIRA_DISPLAYS,
  JIRA_GROUPS,
  JIRA_SOURCES,
  readJiraView,
  type JiraChart,
  type JiraDisplay,
  type JiraGroup,
  type JiraSource,
  type JiraView,
} from './jira';
import type { Widget } from './model';
import type { DraftWidget } from './WidgetDialog';

/**
 * Ajout ou modification d'un widget Jira (C6.5) : site, source (mes tickets, filtre, JQL,
 * tableau d'un projet), puis affichage en liste ou en graphique par statut, priorité, personne
 * ou type. Les filtres et tableaux proposés sont lus sur Jira à l'ouverture.
 */
export function JiraWidgetDialog({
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
    () => readJiraView((initial?.view ?? { type: 'jira' }) as Record<string, unknown>),
    [initial],
  );
  const sites = useJira((s) => s.sites);
  const ready = useJira((s) => s.enabled && s.sites.length > 0);
  const [title, setTitle] = useState(initial?.title ?? '');
  const [siteId, setSiteId] = useState(start.siteId ?? '');
  const [source, setSource] = useState<JiraSource>(start.source);
  const [filter, setFilter] = useState({ id: start.filterId ?? '', name: start.filterName ?? '' });
  const [jql, setJql] = useState(start.jql ?? '');
  const [project, setProject] = useState('');
  const [board, setBoard] = useState({ id: start.boardId ?? 0, name: start.boardName ?? '' });
  const [display, setDisplay] = useState<JiraDisplay>(start.display ?? 'list');
  const [groupBy, setGroupBy] = useState<JiraGroup>(start.groupBy ?? 'status');
  const [chart, setChart] = useState<JiraChart>(start.chart ?? 'bar');
  const [limit, setLimit] = useState(start.limit ?? 8);
  const [filterList, setFilterList] = useState<{ key: string; list: JiraFilter[] } | null>(null);
  const [boardQuery, setBoardQuery] = useState('');
  const [boardList, setBoardList] = useState<{ key: string; list: JiraBoardInfo[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!useJira.getState().loaded) void useJira.getState().load();
  }, []);

  const site = siteId || sites[0]?.id || '';

  // Filtres du site, lus quand la source « filtre » est choisie. Astuce React : la réponse est
  // rangée avec le site qui l'a demandée ; « en cours » se déduit (autre site) au lieu d'un
  // `setState` au début de l'effet, qui forcerait un rendu de plus.
  useEffect(() => {
    if (source !== 'filter' || !site) return;
    let alive = true;
    jiraFilters(site).then(
      (list) => alive && setFilterList({ key: site, list }),
      (e: unknown) => {
        if (!alive) return;
        setFilterList({ key: site, list: [] });
        setError(describeError(e));
      },
    );
    return () => {
      alive = false;
    };
  }, [source, site]);
  const filters = filterList?.key === site ? filterList.list : null;

  // Tableaux du projet cherché (tous les projets d'abord), même principe.
  const boardKey = `${site}|${boardQuery}`;
  useEffect(() => {
    if (source !== 'board' || !site) return;
    let alive = true;
    jiraBoards(boardQuery, site).then(
      (list) => alive && setBoardList({ key: boardKey, list }),
      (e: unknown) => {
        if (!alive) return;
        setBoardList({ key: boardKey, list: [] });
        setError(describeError(e));
      },
    );
    return () => {
      alive = false;
    };
  }, [source, site, boardQuery, boardKey]);
  const boards = boardList?.key === boardKey ? boardList.list : null;
  const findBoards = () => {
    setError(null);
    setBoardQuery(project.trim());
  };

  const valid =
    ready &&
    (source !== 'filter' || !!filter.id) &&
    (source !== 'jql' || !!jql.trim()) &&
    (source !== 'board' || board.id > 0);

  const submit = () => {
    if (!valid) return;
    const view: JiraView = {
      ...((initial?.view ?? {}) as Record<string, unknown>),
      type: 'jira',
      source,
      siteId: siteId || null,
      filterId: source === 'filter' ? filter.id : null,
      filterName: source === 'filter' ? filter.name : null,
      jql: source === 'jql' ? jql.trim() : null,
      boardId: source === 'board' ? board.id : null,
      boardName: source === 'board' ? board.name : null,
      display,
      groupBy,
      chart,
      limit: Math.min(50, Math.max(1, Math.round(limit) || 1)),
    };
    onSave(
      {
        ...(initial ?? {}),
        id: initial?.id,
        title: title.trim() || defaultTitle(),
        w: initial?.w ?? 5,
        // Les colonnes d'un tableau prennent une ligne de plus.
        h: initial?.h ?? (source === 'board' && display === 'list' ? 4 : 3),
        view,
        query: null,
      },
      !initial,
    );
  };

  /** Titre proposé quand le champ reste vide : le filtre ou le tableau choisi. */
  function defaultTitle() {
    if (source === 'filter') return filter.name;
    if (source === 'board') return board.name;
    if (source === 'mine') return t('dashboard.jira.sources.mine');
    return '';
  }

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
        <p className="hint dashboard-form-type">{t('dashboard.types.jira')}</p>
        {!ready && <p className="hint">{t('dashboard.jira.notReady')}</p>}
        <label className="field full">
          <span>{t('dashboard.editor.name')}</span>
          <input
            className="input"
            value={title}
            placeholder={t('dashboard.jira.titlePlaceholder')}
            onChange={(e) => setTitle(e.target.value)}
            data-autofocus
          />
        </label>
        <div className="dashboard-form-row">
          {sites.length > 1 && (
            <label className="field">
              <span>{t('jira.site')}</span>
              <Select
                className="setting-select"
                aria-label={t('jira.site')}
                value={site}
                options={sites.map((s) => ({ value: s.id, label: s.name }))}
                onChange={(id) => {
                  setSiteId(id);
                  setFilter({ id: '', name: '' });
                  setBoard({ id: 0, name: '' });
                }}
              />
            </label>
          )}
          <label className="field">
            <span>{t('dashboard.jira.source')}</span>
            <Select
              className="setting-select"
              aria-label={t('dashboard.jira.source')}
              value={source}
              options={JIRA_SOURCES.map((s) => ({
                value: s,
                label: t(`dashboard.jira.sources.${s}` as MessageKey),
              }))}
              onChange={(v) => {
                setSource(v as JiraSource);
                setError(null);
              }}
            />
          </label>
        </div>

        {source === 'filter' && (
          <label className="field full">
            <span>{t('dashboard.jira.filter')}</span>
            <Select
              className="setting-select wide"
              aria-label={t('dashboard.jira.filter')}
              value={filter.id}
              placeholder={
                filters === null ? t('jira.list.loadingFilters') : t('dashboard.jira.chooseFilter')
              }
              options={(filters ?? []).map((f) => ({ value: f.id, label: f.name }))}
              onChange={(id) =>
                setFilter({ id, name: filters?.find((f) => f.id === id)?.name ?? '' })
              }
            />
          </label>
        )}
        {source === 'filter' && filters?.length === 0 && !error && (
          <p className="hint">{t('jira.list.noFilters')}</p>
        )}

        {source === 'jql' && (
          <label className="field full">
            <span>{t('jira.list.jql')}</span>
            <textarea
              className="input"
              rows={3}
              value={jql}
              spellCheck={false}
              placeholder="project = PAY AND status != Done ORDER BY priority DESC"
              onChange={(e) => setJql(e.target.value)}
            />
          </label>
        )}

        {source === 'board' && (
          <>
            <div className="dashboard-form-row dashboard-jira-find">
              <label className="field">
                <span>{t('dashboard.jira.project')}</span>
                <input
                  className="input"
                  value={project}
                  placeholder="ACME"
                  onChange={(e) => setProject(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      findBoards();
                    }
                  }}
                />
              </label>
              <button type="button" className="btn" onClick={findBoards}>
                <Search size={14} aria-hidden /> {t('dashboard.jira.findBoards')}
              </button>
            </div>
            <label className="field full">
              <span>{t('dashboard.jira.board')}</span>
              <Select
                className="setting-select wide"
                aria-label={t('dashboard.jira.board')}
                value={board.id ? String(board.id) : ''}
                placeholder={
                  boards === null ? t('dashboard.computing') : t('dashboard.jira.chooseBoard')
                }
                options={[
                  // Le tableau déjà choisi reste proposé, même hors de la recherche.
                  ...(board.id && !boards?.some((b) => b.id === board.id)
                    ? [{ value: String(board.id), label: board.name }]
                    : []),
                  ...(boards ?? []).map((b) => ({
                    value: String(b.id),
                    label: b.project ? `${b.name} · ${b.project}` : b.name,
                  })),
                ]}
                onChange={(id) =>
                  setBoard({
                    id: Number(id),
                    name: boards?.find((b) => b.id === Number(id))?.name ?? board.name,
                  })
                }
              />
            </label>
            {boards?.length === 0 && !error && (
              <p className="hint">{t('dashboard.jira.noBoard')}</p>
            )}
          </>
        )}
        {error && (
          <p className="dashboard-error" role="note">
            {error}
          </p>
        )}

        <div className="dashboard-form-row">
          <label className="field">
            <span>{t('dashboard.jira.display')}</span>
            <Select
              className="setting-select"
              aria-label={t('dashboard.jira.display')}
              value={display}
              options={JIRA_DISPLAYS.map((d) => ({
                value: d,
                label: t(`dashboard.jira.displays.${d}` as MessageKey),
              }))}
              onChange={(v) => setDisplay(v as JiraDisplay)}
            />
          </label>
          {display === 'chart' ? (
            <>
              <label className="field">
                <span>{t('dashboard.editor.groupBy')}</span>
                <Select
                  className="setting-select"
                  aria-label={t('dashboard.editor.groupBy')}
                  value={groupBy}
                  options={JIRA_GROUPS.map((g) => ({
                    value: g,
                    label: t(`dashboard.jira.groups.${g}` as MessageKey),
                  }))}
                  onChange={(v) => setGroupBy(v as JiraGroup)}
                />
              </label>
              <label className="field">
                <span>{t('dashboard.editor.chart')}</span>
                <Select
                  className="setting-select"
                  aria-label={t('dashboard.editor.chart')}
                  value={chart}
                  options={JIRA_CHARTS.map((c) => ({
                    value: c,
                    label: t(`dashboard.charts.${c}` as MessageKey),
                  }))}
                  onChange={(v) => setChart(v as JiraChart)}
                />
              </label>
            </>
          ) : (
            <label className="field">
              <span>{t('dashboard.jira.limit')}</span>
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
        </div>
      </form>
    </Modal>
  );
}
