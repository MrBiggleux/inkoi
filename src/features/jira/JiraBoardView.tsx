import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { Kanban, Pencil, RefreshCw, Search, Trash2 } from 'lucide-react';
import {
  type KeyboardEvent,
  memo,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useTransition,
} from 'react';
import { openMenuBelow, type MenuItem } from '@/bestiaire/contextMenu';
import { Select } from '@/bestiaire/Select';
import { describeError, t as tNow, useLocale, useT } from '@/i18n';
import {
  compactIssue,
  jiraBoard,
  jiraBoards,
  useJira,
  type JiraBoard,
  type JiraBoardInfo,
  type JiraIssue,
} from '@/lib/jira';
import { openExternal } from '@/lib/links';
import { relativeTime } from '@/lib/time';
import { issueMenuItems, onIssueContextMenu, onIssueKey } from './issueMenu';
import { Avatar, TypeIcon } from './JiraCard';
import { JiraUnavailable } from './JiraUnavailable';
import './jira.css';
import { useSearch } from '@/lib/useSearch';

interface BoardResult {
  board: JiraBoard;
  fetchedAt: number;
}

const STALE_AFTER = 10 * 60 * 1000;
const STATUS_TONE: Record<string, string> = { new: 'gray', indeterminate: 'blue', done: 'green' };
const KINDS = ['scrum', 'kanban', 'simple'] as const;
const isKind = (kind: string): kind is (typeof KINDS)[number] =>
  (KINDS as readonly string[]).includes(kind);

/** Choix d'un tableau : clé du projet, puis un de ses tableaux. */
function BoardSetup({
  initialSite,
  onPick,
  onCancel,
}: {
  initialSite: string | null;
  onPick: (board: JiraBoardInfo, siteId: string) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const sites = useJira((s) => s.sites);
  const [siteId, setSiteId] = useState(initialSite ?? sites[0]?.id ?? '');
  const site = sites.find((s) => s.id === siteId);
  const [project, setProject] = useState(site?.defaultProject ?? '');
  // Recherche demandée : au premier affichage (projet par défaut, ou tous les tableaux visibles),
  // au changement de site et à chaque validation (`n` relance la même recherche).
  const [submitted, setSubmitted] = useState({ project, n: 0 });
  const {
    items: boards,
    error,
    searching,
  } = useSearch<JiraBoardInfo>(
    `${siteId}\n${submitted.project}\n${submitted.n}`,
    () => jiraBoards(submitted.project, siteId),
    0,
  );
  const search = () => setSubmitted((s) => ({ project, n: s.n + 1 }));

  return (
    <div
      className="jira-picker"
      contentEditable={false}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') onCancel();
      }}
    >
      <form
        className="jira-picker-input"
        onSubmit={(e) => {
          e.preventDefault();
          search();
        }}
      >
        <Kanban size={15} />
        <input
          autoFocus
          value={project}
          aria-label={t('jira.board.project')}
          placeholder={t('jira.board.projectPlaceholder')}
          onChange={(e) => setProject(e.target.value.toUpperCase())}
        />
        {sites.length > 1 && (
          <Select
            value={siteId}
            onChange={setSiteId}
            aria-label={t('jira.site')}
            options={sites.map((s) => ({ value: s.id, label: s.name }))}
          />
        )}
        <button
          type="submit"
          className="icon-btn small"
          title={t('jira.board.search')}
          aria-label={t('jira.board.search')}
        >
          <Search size={14} />
        </button>
      </form>
      <div className="jira-results" role="listbox" aria-label={t('jira.board.boardsLabel')}>
        <p className="jira-results-label">
          {searching ? t('jira.board.searching') : t('jira.board.boards')}
        </p>
        {error && <p className="jira-error">{error}</p>}
        {boards?.map((board) => (
          <button
            key={board.id}
            role="option"
            aria-selected={false}
            onClick={() => onPick(board, siteId)}
          >
            <Kanban size={13} />
            <span className="jira-result-summary">{board.name}</span>
            <span className="faint">
              {isKind(board.kind) ? t(`jira.board.kinds.${board.kind}`) : board.kind}
              {board.project ? ` · ${board.project}` : ''}
            </span>
          </button>
        ))}
        {!searching && !error && boards?.length === 0 && (
          <p className="faint">{t('jira.board.noBoards')}</p>
        )}
      </div>
    </div>
  );
}

/** Carte compacte d'un ticket dans une colonne. Props stables : redessinée seulement si elle change. */
const BoardCard = memo(function BoardCard({
  issue,
  column,
  row,
  tabbable,
  menu,
}: {
  issue: JiraIssue;
  column: number;
  row: number;
  /** Seule carte atteignable par Tab au départ (la première du tableau). */
  tabbable: boolean;
  menu: (issue: JiraIssue) => MenuItem[];
}) {
  const t = useT();
  const tone = STATUS_TONE[issue.status?.category ?? ''] ?? 'gray';
  return (
    <button
      type="button"
      className={`jira-board-card tone-${tone}`}
      data-col={column}
      data-row={row}
      tabIndex={tabbable ? 0 : -1}
      aria-haspopup="menu"
      title={t('jira.issue.open', { key: issue.key })}
      onClick={() => void openExternal(issue.url)}
      onKeyDown={(e) => onIssueKey(e, issue, () => menu(issue))}
      onContextMenu={(e) => onIssueContextMenu(e, menu(issue))}
    >
      <span className="jira-board-card-summary">{issue.summary || t('connectors.untitled')}</span>
      <span className="jira-board-card-meta">
        <TypeIcon name={issue.issueType?.name} size={12} />
        <span className="jira-key">{issue.key}</span>
        <span className="spacer" />
        {issue.priority && <span className="faint">{issue.priority.name}</span>}
        {issue.assignee && (
          <Avatar name={issue.assignee.name} url={issue.assignee.avatarUrl} size={18} />
        )}
      </span>
    </button>
  );
});

/**
 * Flèches entre les cartes : ↑/↓ dans une colonne, ←/→ d'une colonne à l'autre (à la même
 * hauteur si possible). Une seule carte est atteignable par Tab (« roving tabindex »).
 */
function moveFocus(e: KeyboardEvent<HTMLDivElement>) {
  const card = (e.target as HTMLElement).closest<HTMLElement>('[data-col]');
  if (!card) return;
  let column = Number(card.dataset.col);
  let row = Number(card.dataset.row);
  if (e.key === 'ArrowDown') row += 1;
  else if (e.key === 'ArrowUp') row -= 1;
  else if (e.key === 'ArrowRight') column += 1;
  else if (e.key === 'ArrowLeft') column -= 1;
  else return;
  const board = e.currentTarget;
  const inColumn = (c: number) => board.querySelectorAll<HTMLElement>(`[data-col="${c}"]`);
  const step = e.key === 'ArrowRight' ? 1 : -1;
  // Les colonnes vides sont sautées.
  while (
    (e.key === 'ArrowLeft' || e.key === 'ArrowRight') &&
    column >= 0 &&
    inColumn(column).length === 0 &&
    board.querySelector(`[data-column="${column}"]`)
  )
    column += step;
  const cards = inColumn(column);
  const target = cards[Math.max(0, Math.min(row, cards.length - 1))];
  e.preventDefault();
  if (!target) return;
  card.tabIndex = -1;
  target.tabIndex = 0;
  target.focus();
  target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

/** Bloc « Tableau Jira » : colonnes du tableau, tickets du sprint actif (Scrum) ou du flux (Kanban). */
export function JiraBoardView({
  editor,
  node,
  updateAttributes,
  deleteNode,
  selected,
}: NodeViewProps) {
  const boardId = (node.attrs.boardId as number | null) ?? null;
  const siteId = (node.attrs.siteId as string | null) ?? null;
  const result = (node.attrs.result as BoardResult | null) ?? null;
  const error = (node.attrs.error as string | null) ?? null;
  const t = useT();
  const locale = useLocale();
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

  const load = (id: number | null = boardId, site: string | null = siteId) => {
    if (id === null) return;
    startLoading(async () => {
      try {
        const board = await jiraBoard(id, site);
        if (mounted.current)
          updateAttributes({
            boardName: board.name,
            result: {
              board: {
                ...board,
                columns: board.columns.map((c) => ({ ...c, issues: c.issues.map(compactIssue) })),
              },
              fetchedAt: Date.now(),
            },
            error: null,
          });
      } catch (e) {
        if (mounted.current) updateAttributes({ error: describeError(e) });
      }
    });
  };

  // Jamais chargé, ou ancien : rechargé ; l'événement lit le résultat du moment.
  const loadIfStale = useEffectEvent(() => {
    if (!result || Date.now() - result.fetchedAt > STALE_AFTER) load();
  });
  useEffect(() => {
    if (boardId !== null && ready) loadIfStale();
  }, [ready, boardId, siteId]);

  // Fonction stable pour les cartes mémorisées ; elle lit toujours le dernier `load`.
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });
  // Les libellés du menu sont lus à son ouverture (`t` de l'i18n, langue courante).
  const [cardMenu] = useState(
    () => (issue: JiraIssue) =>
      issueMenuItems(issue, [
        {
          label: tNow('jira.board.refresh'),
          icon: <RefreshCw size={14} />,
          onClick: () => loadRef.current(),
        },
      ]),
  );

  if (boardId === null || editing) {
    return (
      <NodeViewWrapper className="jira-block jira-board-block">
        {ready ? (
          <BoardSetup
            initialSite={siteId}
            onPick={(board, site) => {
              setEditing(false);
              updateAttributes({
                boardId: board.id,
                boardName: board.name,
                siteId: site,
                result: null,
                error: null,
              });
            }}
            onCancel={() => (editing ? setEditing(false) : deleteNode())}
          />
        ) : (
          <JiraUnavailable what={t('jira.unavailable.board')} />
        )}
      </NodeViewWrapper>
    );
  }

  const board = result?.board;
  const count = board?.columns.reduce((n, c) => n + c.issues.length, 0) ?? 0;
  const firstColumn = board?.columns.findIndex((c) => c.issues.length > 0) ?? -1;
  const blockMenu = (): MenuItem[] => [
    ready && {
      label: t('jira.board.refresh'),
      icon: <RefreshCw size={14} />,
      onClick: () => load(),
    },
    ready &&
      editor.isEditable && {
        label: t('jira.board.change'),
        icon: <Pencil size={14} />,
        onClick: () => setEditing(true),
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
      className={`jira-block jira-board-block${selected ? ' selected' : ''}`}
      data-drag-handle
    >
      <div className="jira-collection" contentEditable={false}>
        <div className="jira-collection-head">
          <Kanban size={15} />
          <strong>
            {board?.name ?? String(node.attrs.boardName ?? t('jira.board.fallbackTitle'))}
          </strong>
          {board?.sprint && (
            <span className="jira-sprint">
              {board.sprint.name}
              {board.sprint.endDate &&
                t('jira.board.sprintEnd', {
                  date: new Date(board.sprint.endDate).toLocaleDateString(locale, {
                    day: 'numeric',
                    month: 'short',
                  }),
                })}
            </span>
          )}
          {result && (
            <span className="faint">
              {t('jira.issues', { count })} ·{' '}
              {relativeTime(new Date(result.fetchedAt).toISOString())}
            </span>
          )}
          <span className="spacer" />
          {ready && (
            <button
              type="button"
              className="icon-btn small"
              title={t('jira.board.refresh')}
              aria-label={t('jira.board.refresh')}
              onClick={() => load()}
            >
              <RefreshCw size={14} className={loading ? 'spin' : ''} />
            </button>
          )}
          <button
            type="button"
            className="icon-btn small"
            title={t('jira.board.options')}
            aria-label={t('jira.board.options')}
            aria-haspopup="menu"
            onClick={(e) => openMenuBelow(e.currentTarget, blockMenu())}
          >
            <Pencil size={14} />
          </button>
        </div>
        {!ready && <JiraUnavailable what={t('jira.unavailable.board')} compact />}
        {error && (
          <p className="jira-error">
            {result ? t('connectors.updateFailed') : ''}
            {error}
          </p>
        )}
        {board?.kind === 'scrum' && !board.sprint && (
          <p className="jira-empty faint">{t('jira.board.noSprint')}</p>
        )}
        {board && (
          <div className="jira-board" role="group" aria-label={board.name} onKeyDown={moveFocus}>
            {board.columns.map((column, c) => (
              <section
                key={column.name}
                className="jira-board-column"
                data-column={c}
                aria-label={t('jira.board.column', {
                  name: column.name,
                  count: column.issues.length,
                })}
              >
                <h4>
                  {column.name} <span className="faint">{column.issues.length}</span>
                </h4>
                {column.issues.map((issue, r) => (
                  <BoardCard
                    key={issue.key}
                    issue={issue}
                    column={c}
                    row={r}
                    tabbable={c === firstColumn && r === 0}
                    menu={cardMenu}
                  />
                ))}
              </section>
            ))}
          </div>
        )}
        {!board && loading && (
          <div className="jira-card loading">
            <div className="skeleton title" />
            <div className="skeleton" />
          </div>
        )}
        {board?.truncated && (
          <p className="jira-empty faint">{t('jira.board.truncated', { count })}</p>
        )}
      </div>
    </NodeViewWrapper>
  );
}
