import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Columns3,
  ListFilter,
  Pencil,
  RefreshCw,
  Star,
  Trash2,
} from 'lucide-react';
import {
  type KeyboardEvent,
  memo,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  useTransition,
} from 'react';
import { openMenuBelow, openMenuFrom, isMenuKey, type MenuItem } from '@/bestiaire/contextMenu';
import { Select } from '@/bestiaire/Select';
import { Segmented } from '@/components/ui';
import { describeError, useT, type Translate } from '@/i18n';
import {
  compactIssue,
  jiraDate,
  jiraFilters,
  MY_ISSUES_JQL,
  queryJira,
  useJira,
  type JiraFilter,
  type JiraIssue,
} from '@/lib/jira';
import { openExternal } from '@/lib/links';
import { relativeTime } from '@/lib/time';
import {
  COLUMN_LABELS,
  COLUMN_WIDTHS,
  LIST_COLUMNS,
  nextSort,
  normalizeColumns,
  sortIssues,
  type ListColumn,
  type ListSort,
} from './columns';
import { issueMenuItems, onIssueContextMenu } from './issueMenu';
import { Avatar, StatusPill, TypeIcon } from './JiraCard';
import { JiraUnavailable } from './JiraUnavailable';
import './jira.css';
import { currentLocale } from '@/i18n';
import { useSearch } from '@/lib/useSearch';
import { shortcutText } from '@/lib/shortcuts';

/** Source d'une liste : requête JQL, filtre enregistré, ou « Mes tickets ». */
export type ListSource =
  | { kind: 'jql'; jql: string }
  | { kind: 'filter'; filterId: string; name: string }
  | { kind: 'mine' };

interface ListResult {
  issues: JiraIssue[];
  truncated: boolean;
  fetchedAt: number;
}

/** Au-delà, la liste est discrètement rechargée à l'ouverture de la page. */
const STALE_AFTER = 10 * 60 * 1000;
/** Hauteur d'une ligne : 44 px sur écran tactile (zone de toucher). */
const rowHeight = () =>
  typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches ? 44 : 36;

const sourceTitle = (source: ListSource, t: Translate) =>
  source.kind === 'mine'
    ? t('jira.list.mine')
    : source.kind === 'filter'
      ? source.name
      : t('jira.list.jql');

const sourceQuery = (source: ListSource) =>
  source.kind === 'mine'
    ? { jql: MY_ISSUES_JQL }
    : source.kind === 'filter'
      ? { filterId: source.filterId }
      : { jql: source.jql };

/** Choix de la source : filtre favori ou enregistré, ou requête JQL libre. */
function ListSetup({
  initial,
  initialSite,
  onPick,
  onCancel,
}: {
  initial: ListSource | null;
  initialSite: string | null;
  onPick: (source: ListSource, siteId: string) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const sites = useJira((s) => s.sites);
  const [siteId, setSiteId] = useState(initialSite ?? sites[0]?.id ?? '');
  const [tab, setTab] = useState<'filters' | 'jql'>(initial?.kind === 'jql' ? 'jql' : 'filters');
  const [jql, setJql] = useState(initial?.kind === 'jql' ? initial.jql : '');
  // Filtres du site, relus quand l'onglet ou le site change ; `null` pendant le chargement.
  const search = useSearch(tab === 'filters' ? siteId : null, () => jiraFilters(siteId), 0);
  const filters: JiraFilter[] | null = search.searching ? null : search.items;
  const error = search.error;

  return (
    <div
      className="jira-picker jira-list-setup"
      contentEditable={false}
      onKeyDown={(e) => {
        // Les touches restent dans le formulaire au lieu de piloter l'éditeur.
        e.stopPropagation();
        if (e.key === 'Escape') onCancel();
      }}
    >
      <div className="jira-setup-head">
        <ListFilter size={15} />
        <strong>{t('jira.list.title')}</strong>
        <span className="spacer" />
        {sites.length > 1 && (
          <Select
            value={siteId}
            onChange={setSiteId}
            aria-label={t('jira.site')}
            options={sites.map((s) => ({ value: s.id, label: s.name }))}
          />
        )}
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'filters', label: t('jira.list.filters') },
            { value: 'jql', label: t('jira.list.jqlTab') },
          ]}
        />
      </div>
      {tab === 'filters' ? (
        <div className="jira-results" role="listbox" aria-label={t('jira.list.filtersLabel')}>
          {filters === null && (
            <p className="jira-results-label">{t('jira.list.loadingFilters')}</p>
          )}
          {error && <p className="jira-error">{error}</p>}
          {filters?.length === 0 && !error && <p className="faint">{t('jira.list.noFilters')}</p>}
          {filters?.map((filter, i) => (
            <button
              key={filter.id}
              role="option"
              aria-selected={false}
              autoFocus={i === 0}
              onClick={() =>
                onPick({ kind: 'filter', filterId: filter.id, name: filter.name }, siteId)
              }
            >
              {filter.favourite ? <Star size={13} /> : <ListFilter size={13} />}
              <span className="jira-result-summary">{filter.name}</span>
              {filter.owner && <span className="faint">{filter.owner}</span>}
            </button>
          ))}
        </div>
      ) : (
        <form
          className="jira-jql"
          onSubmit={(e) => {
            e.preventDefault();
            if (jql.trim()) onPick({ kind: 'jql', jql: jql.trim() }, siteId);
          }}
        >
          <textarea
            autoFocus
            className="input"
            rows={3}
            value={jql}
            spellCheck={false}
            aria-label={t('jira.list.jql')}
            placeholder="project = PAY AND status != Done ORDER BY priority DESC"
            onChange={(e) => setJql(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey))
                e.currentTarget.form?.requestSubmit();
            }}
          />
          <div className="jira-jql-actions">
            <span className="faint">
              {t('jira.list.submitHint', { keys: shortcutText('submit', t) })}
            </span>
            <button type="button" className="btn small" onClick={onCancel}>
              {t('connectors.cancel')}
            </button>
            <button type="submit" className="btn small primary" disabled={!jql.trim()}>
              {t('jira.list.show')}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

function Cell({ column, issue }: { column: ListColumn; issue: JiraIssue }) {
  const t = useT();
  switch (column) {
    case 'key':
      return (
        <span className="jira-cell jira-key">
          <TypeIcon name={issue.issueType?.name} size={12} />
          {issue.key}
        </span>
      );
    case 'summary':
      return (
        <span className="jira-cell jira-cell-summary">
          {issue.summary || t('connectors.untitled')}
        </span>
      );
    case 'status':
      return (
        <span className="jira-cell">
          <StatusPill status={issue.status} />
        </span>
      );
    case 'assignee':
      return issue.assignee ? (
        <span className="jira-cell jira-person">
          <Avatar name={issue.assignee.name} url={issue.assignee.avatarUrl} size={18} />
          {issue.assignee.name}
        </span>
      ) : (
        <span className="jira-cell faint">{t('jira.issue.unassigned')}</span>
      );
    case 'priority':
      return <span className="jira-cell">{issue.priority?.name ?? ''}</span>;
    case 'dueDate':
      return (
        <span className="jira-cell">
          {issue.dueDate
            ? new Date(issue.dueDate).toLocaleDateString(currentLocale(), {
                day: 'numeric',
                month: 'short',
              })
            : ''}
        </span>
      );
    case 'updated':
      return (
        <span className="jira-cell faint">
          {issue.updated ? relativeTime(jiraDate(issue.updated)) : ''}
        </span>
      );
  }
}

/**
 * Ligne d'un ticket. Astuce React : `memo` évite de redessiner les lignes visibles quand seul
 * l'index actif change ; ses props sont stables (le ticket, des booléens, une fonction fixe).
 */
const Row = memo(function Row({
  issue,
  index,
  columns,
  active,
  rowId,
  onOpenMenu,
}: {
  issue: JiraIssue;
  index: number;
  columns: ListColumn[];
  active: boolean;
  rowId: string;
  onOpenMenu: (issue: JiraIssue, e: React.MouseEvent) => void;
}) {
  return (
    <div
      id={rowId}
      role="row"
      aria-rowindex={index + 2}
      aria-selected={active}
      className={`jira-row${active ? ' active' : ''}`}
      onClick={() => void openExternal(issue.url)}
      onContextMenu={(e) => onOpenMenu(issue, e)}
    >
      {columns.map((column) => (
        <div key={column} role="gridcell" className={`jira-col-${column}`}>
          <Cell column={column} issue={issue} />
        </div>
      ))}
    </div>
  );
});

/** Tableau virtualisé : seules les lignes visibles sont dans la page, même pour 500 tickets. */
function IssueGrid({
  issues,
  columns,
  sort,
  label,
  onSort,
  rowMenu,
}: {
  issues: JiraIssue[];
  columns: ListColumn[];
  sort: ListSort | null;
  label: string;
  onSort: (column: ListColumn) => void;
  rowMenu: (issue: JiraIssue) => MenuItem[];
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const [baseId] = useState(() => `jira-list-${Math.random().toString(36).slice(2, 8)}`);
  const height = useMemo(rowHeight, []);
  const virtualizer = useVirtualizer({
    count: issues.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => height,
    overscan: 8,
  });
  const template = columns.map((c) => COLUMN_WIDTHS[c]).join(' ');
  const current = Math.min(active, Math.max(issues.length - 1, 0));
  // Fonction stable pour que les lignes mémorisées ne se redessinent pas.
  const menuRef = useRef(rowMenu);
  useEffect(() => {
    menuRef.current = rowMenu;
  });
  const [onOpenMenu] = useState(
    () => (issue: JiraIssue, e: React.MouseEvent) => onIssueContextMenu(e, menuRef.current(issue)),
  );

  const move = (index: number) => {
    const next = Math.max(0, Math.min(issues.length - 1, index));
    setActive(next);
    virtualizer.scrollToIndex(next, { align: 'auto' });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const page = Math.max(1, Math.floor((scrollRef.current?.clientHeight ?? 300) / height) - 1);
    const issue = issues[current];
    if (e.key === 'ArrowDown') move(current + 1);
    else if (e.key === 'ArrowUp') move(current - 1);
    else if (e.key === 'PageDown') move(current + page);
    else if (e.key === 'PageUp') move(current - page);
    else if (e.key === 'Home') move(0);
    else if (e.key === 'End') move(issues.length - 1);
    else if (e.key === 'Enter' && issue) void openExternal(issue.url);
    else if (isMenuKey(e) && issue) {
      const row = document.getElementById(`${baseId}-${current}`) ?? e.currentTarget;
      openMenuFrom(row, rowMenu(issue));
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div
      className="jira-grid"
      role="grid"
      aria-label={label}
      aria-rowcount={issues.length + 1}
      style={{ '--jira-columns': template } as React.CSSProperties}
    >
      <div role="row" aria-rowindex={1} className="jira-row jira-row-head">
        {columns.map((column) => {
          const sorted = sort?.by === column;
          return (
            <div
              key={column}
              role="columnheader"
              aria-sort={sorted ? (sort.desc ? 'descending' : 'ascending') : 'none'}
            >
              <button type="button" onClick={() => onSort(column)}>
                {COLUMN_LABELS[column]}
                {sorted && (sort.desc ? <ArrowDown size={11} /> : <ArrowUp size={11} />)}
              </button>
            </div>
          );
        })}
      </div>
      <div
        ref={scrollRef}
        className="jira-grid-body"
        tabIndex={0}
        aria-activedescendant={issues.length ? `${baseId}-${current}` : undefined}
        onKeyDown={onKeyDown}
      >
        <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
          {virtualizer.getVirtualItems().map((item) => (
            <div
              key={issues[item.index].key}
              className="jira-row-slot"
              style={{ height: item.size, transform: `translateY(${item.start}px)` }}
              onMouseDown={() => setActive(item.index)}
            >
              <Row
                issue={issues[item.index]}
                index={item.index}
                columns={columns}
                active={item.index === current}
                rowId={`${baseId}-${item.index}`}
                onOpenMenu={onOpenMenu}
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Bloc « Liste Jira » (et « Mes tickets Jira ») : choix de la source, puis tableau des tickets. */
export function JiraListView({
  editor,
  node,
  updateAttributes,
  deleteNode,
  selected,
}: NodeViewProps) {
  const source = (node.attrs.source as ListSource | null) ?? null;
  const siteId = (node.attrs.siteId as string | null) ?? null;
  const result = (node.attrs.result as ListResult | null) ?? null;
  const columns = normalizeColumns(node.attrs.columns);
  const sort = (node.attrs.sort as ListSort | null) ?? null;
  const error = (node.attrs.error as string | null) ?? null;
  const t = useT();
  const ready = useJira((s) => s.enabled && s.sites.length > 0);
  const [editing, setEditing] = useState(false);
  // Transition asynchrone : `loading` vaut vrai tant que la requête dure (voir JiraIssueBlock).
  const [loading, startLoading] = useTransition();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = (from: ListSource | null = source, site: string | null = siteId) => {
    if (!from) return;
    startLoading(async () => {
      try {
        const list = await queryJira(sourceQuery(from), site);
        if (mounted.current)
          updateAttributes({
            result: {
              issues: list.issues.map(compactIssue),
              truncated: list.truncated,
              fetchedAt: Date.now(),
            },
            error: null,
          });
      } catch (e) {
        if (mounted.current) updateAttributes({ error: describeError(e) });
      }
    });
  };

  // Jamais chargée, ou ancienne : rechargée, la dernière version reste affichée entre-temps.
  // Au montage et quand la source change ; l'événement lit le résultat du moment.
  const loadIfStale = useEffectEvent(() => {
    if (!result || Date.now() - result.fetchedAt > STALE_AFTER) load();
  });
  const sourceKey = JSON.stringify(source);
  useEffect(() => {
    if (sourceKey !== 'null' && ready) loadIfStale();
  }, [ready, sourceKey, siteId]);

  const issues = useMemo(() => sortIssues(result?.issues ?? [], sort), [result, sort]);

  if (!source || editing) {
    return (
      <NodeViewWrapper className="jira-block jira-list-block">
        {ready ? (
          <ListSetup
            initial={source}
            initialSite={siteId}
            onPick={(next, site) => {
              setEditing(false);
              updateAttributes({ source: next, siteId: site, result: null, error: null });
            }}
            onCancel={() => (editing || source ? setEditing(false) : deleteNode())}
          />
        ) : (
          <JiraUnavailable what={t('jira.unavailable.list')} />
        )}
      </NodeViewWrapper>
    );
  }

  const title = sourceTitle(source, t);
  const blockMenu = (): MenuItem[] => [
    ready && {
      label: t('connectors.refreshList'),
      icon: <RefreshCw size={14} />,
      onClick: () => load(),
    },
    ready &&
      source.kind !== 'mine' &&
      editor.isEditable && {
        label: t('jira.list.changeSource'),
        icon: <Pencil size={14} />,
        onClick: () => setEditing(true),
      },
    editor.isEditable && {
      label: t('jira.list.columns'),
      icon: <Columns3 size={14} />,
      children: LIST_COLUMNS.filter((c) => c !== 'key' && c !== 'summary').map((column) => ({
        label: COLUMN_LABELS[column],
        icon: columns.includes(column) ? <Check size={14} /> : null,
        onClick: () =>
          updateAttributes({
            columns: columns.includes(column)
              ? columns.filter((c) => c !== column)
              : [...columns, column],
          }),
      })),
    },
    editor.isEditable && '-',
    editor.isEditable && {
      label: t('connectors.deleteBlock'),
      icon: <Trash2 size={14} />,
      danger: true,
      onClick: deleteNode,
    },
  ];

  return (
    <NodeViewWrapper
      className={`jira-block jira-list-block${selected ? ' selected' : ''}`}
      data-drag-handle
    >
      <div className="jira-collection" contentEditable={false}>
        <div className="jira-collection-head">
          <ListFilter size={15} />
          <strong title={source.kind === 'jql' ? source.jql : undefined}>{title}</strong>
          {result && (
            <span className="faint">
              {result.truncated
                ? t('jira.issuesTruncated', { count: result.issues.length })
                : t('jira.issues', { count: result.issues.length })}{' '}
              · {relativeTime(new Date(result.fetchedAt).toISOString())}
            </span>
          )}
          <span className="spacer" />
          {ready && (
            <button
              type="button"
              className="icon-btn small"
              title={t('connectors.refreshList')}
              aria-label={t('connectors.refreshList')}
              onClick={() => load()}
            >
              <RefreshCw size={14} className={loading ? 'spin' : ''} />
            </button>
          )}
          <button
            type="button"
            className="icon-btn small"
            title={t('connectors.listOptions')}
            aria-label={t('connectors.listOptions')}
            aria-haspopup="menu"
            onClick={(e) => openMenuBelow(e.currentTarget, blockMenu())}
          >
            <Columns3 size={14} />
          </button>
        </div>
        {!ready && <JiraUnavailable what={t('jira.unavailable.list')} compact />}
        {error && (
          <p className="jira-error">
            {result ? t('connectors.updateFailed') : ''}
            {error}
          </p>
        )}
        {result ? (
          issues.length ? (
            <IssueGrid
              issues={issues}
              columns={columns}
              sort={sort}
              label={title}
              onSort={(column) => updateAttributes({ sort: nextSort(sort, column) })}
              rowMenu={(issue) =>
                issueMenuItems(issue, [
                  ready && {
                    label: t('connectors.refreshList'),
                    icon: <RefreshCw size={14} />,
                    onClick: () => load(),
                  },
                ])
              }
            />
          ) : (
            <p className="jira-empty faint">{t('jira.list.empty')}</p>
          )
        ) : (
          loading && (
            <div className="jira-card loading">
              <div className="skeleton title" />
              <div className="skeleton" />
            </div>
          )
        )}
        {result?.truncated && (
          <p className="jira-empty faint">
            {t('jira.list.truncated', { count: result.issues.length })}
          </p>
        )}
      </div>
    </NodeViewWrapper>
  );
}
