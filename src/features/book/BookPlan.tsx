import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  FolderInput,
  FolderPlus,
  IndentDecrease,
  IndentIncrease,
  Search,
  X,
} from 'lucide-react';
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { Modal } from '@/bestiaire/Modal';
import { Select } from '@/bestiaire/Select';
import { PageIcon } from '@/components/PageIcon';
import { describeError, useLocale, useT } from '@/i18n';
import { BOOK_ROLES, ROLE_ICONS } from '@/lib/book';
import type { BookOutline, BookPart, BookRole } from '@/lib/types';
import { useLibrary } from '@/store/library';
import { toast } from '@/store/toasts';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import {
  branches,
  groupPlace,
  indentMove,
  loadCollapsed,
  outdentMove,
  planRows,
  rowRange,
  saveCollapsed,
  topSelection,
  type PlanMove,
} from './plan';

/** Hauteur d'une ligne (zone de toucher de 44 px). */
const ROW = 44;

/** Sœurs d'une page, dans l'ordre de l'arbre. */
function siblingIds(id: string): { parentId: string | null; ids: string[] } {
  const { pages } = useWorkspace.getState();
  const page = pages.find((p) => p.id === id);
  if (!page) return { parentId: null, ids: [] };
  const ids = pages
    .filter((p) => p.parentId === page.parentId)
    .sort((a, b) => a.position - b.position)
    .map((p) => p.id);
  return { parentId: page.parentId, ids };
}

/** Monte ou descend une partie parmi ses sœurs (le cœur calcule la position, ADR 0006). */
async function shift(id: string, step: -1 | 1) {
  const { parentId, ids } = siblingIds(id);
  const index = ids.indexOf(id);
  if (index < 0) return;
  const { move } = useWorkspace.getState();
  if (step === -1 && index > 0) await move(id, parentId, ids[index - 1]);
  if (step === 1 && index < ids.length - 1) await move(id, parentId, ids[index + 2] ?? null);
}

/**
 * Plan du livre (L1.2) : parties dans l'ordre de l'arbre, avec leur rôle et leurs mots. Pensé
 * pour un manuscrit importé de plusieurs centaines d'articles : branches repliables (gardées par
 * livre), filtre par titre, liste virtualisée, sélection multiple (case, Maj + clic) et
 * réorganisation : regrouper la sélection dans une nouvelle partie ou un nouveau chapitre, la
 * déplacer vers une autre partie, monter ou descendre d'un niveau (Alt + ← / →), monter ou
 * descendre parmi les sœurs (Alt + ↑ / ↓). Les déplacements en lot passent par le cœur en une
 * transaction (`movePages`).
 */
export function BookPlan({ bookId, outline }: { bookId: string; outline: BookOutline }) {
  const t = useT();
  const locale = useLocale();
  const parts = outline.parts;
  const [collapsed, setCollapsed] = useState(() => loadCollapsed(bookId));
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [grouping, setGrouping] = useState(false);
  const anchor = useRef<string | null>(null);

  // Sélection qui n'existe plus (partie supprimée ailleurs) : ignorée.
  const known = useMemo(() => new Set(parts.map((p) => p.id)), [parts]);
  const chosen = useMemo(
    () => new Set([...selected].filter((id) => known.has(id))),
    [selected, known],
  );
  const rows = useMemo(() => planRows(parts, collapsed, query), [parts, collapsed, query]);
  const allBranches = useMemo(() => branches(parts), [parts]);

  const scroller = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW,
    overscan: 10,
  });

  const updateCollapsed = useCallback(
    (next: Set<string>) => {
      setCollapsed(next);
      saveCollapsed(bookId, next);
    },
    [bookId],
  );

  // Astuce React : les actions des lignes lisent l'état courant par une ref ; leurs fonctions
  // restent les mêmes d'un rendu à l'autre et les lignes `memo` ne se redessinent pas pour rien.
  const live = useRef({ parts, rows, collapsed, chosen });
  useEffect(() => {
    live.current = { parts, rows, collapsed, chosen };
  });

  const focusPart = useCallback(
    (id: string) => {
      const index = live.current.rows.findIndex((r) => r.part.id === id);
      if (index >= 0) virtualizer.scrollToIndex(index, { align: 'auto' });
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>(`[data-book-part="${id}"]`)?.focus(),
      );
    },
    [virtualizer],
  );

  const runMove = useCallback(
    async (ids: string[], target: PlanMove | null, focus?: string) => {
      if (!target || !ids.length) return;
      try {
        await useWorkspace.getState().moveMany(ids, target.parentId, target.beforeId);
        // La destination s'ouvre pour montrer ce qui vient d'y arriver.
        if (live.current.collapsed.has(target.parentId)) {
          const next = new Set(live.current.collapsed);
          next.delete(target.parentId);
          updateCollapsed(next);
        }
        if (focus) focusPart(focus);
      } catch (e) {
        toast(t('pages.book.plan.moveFailed', { error: describeError(e) }), 'error');
      }
    },
    [focusPart, t, updateCollapsed],
  );

  const actions = useMemo(
    () => ({
      toggle(id: string) {
        const next = new Set(live.current.collapsed);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        updateCollapsed(next);
      },
      select(id: string, range: boolean) {
        setSelected((current) => {
          const next = new Set(current);
          if (range && anchor.current) {
            const ids = rowRange(live.current.rows, anchor.current, id);
            const add = !current.has(id);
            ids.forEach((i) => (add ? next.add(i) : next.delete(i)));
          } else if (next.has(id)) next.delete(id);
          else next.add(id);
          return next;
        });
        anchor.current = id;
      },
      key(event: KeyboardEvent<HTMLElement>, part: BookPart) {
        if (!event.altKey) return;
        const { parts: all } = live.current;
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          event.preventDefault();
          void shift(part.id, event.key === 'ArrowUp' ? -1 : 1).then(() => focusPart(part.id));
        } else if (event.key === 'ArrowRight') {
          event.preventDefault();
          void runMove([part.id], indentMove(all, part.id), part.id);
        } else if (event.key === 'ArrowLeft') {
          event.preventDefault();
          void runMove([part.id], outdentMove(all, part.id, bookId), part.id);
        }
      },
      shift(id: string, step: -1 | 1) {
        void shift(id, step);
      },
      indent(id: string) {
        void runMove([id], indentMove(live.current.parts, id), id);
      },
      outdent(id: string) {
        void runMove([id], outdentMove(live.current.parts, id, bookId), id);
      },
    }),
    [bookId, focusPart, runMove, updateCollapsed],
  );

  const roleOptions = useMemo(
    () =>
      BOOK_ROLES.map((role) => ({
        value: role,
        label: t(`pages.book.roles.${role}`),
        icon: <span aria-hidden>{ROLE_ICONS[role]}</span>,
      })),
    [t],
  );
  const pageIcons = useWorkspace((s) => s.pages);
  const icons = useMemo(() => new Map(pageIcons.map((p) => [p.id, p.icon])), [pageIcons]);
  const number = useCallback((n: number) => n.toLocaleString(locale), [locale]);

  const selection = topSelection(parts, chosen);
  const outdentAll = () => {
    // Chaque partie remonte après sa parente : une par une, dans l'ordre inverse (les places
    // calculées restent justes).
    void (async () => {
      for (const id of [...selection].reverse()) {
        const { parts: current } = live.current;
        await runMove([id], outdentMove(current, id, bookId));
      }
    })();
  };

  return (
    <section className="book-plan" aria-label={t('pages.book.outline')}>
      <div className="book-plan-tools">
        <label className="book-plan-search">
          <Search size={14} aria-hidden />
          <input
            className="input"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('pages.book.plan.filter')}
            aria-label={t('pages.book.plan.filter')}
          />
        </label>
        <button
          type="button"
          className="icon-btn"
          aria-label={t('pages.book.plan.expandAll')}
          data-tip={t('pages.book.plan.expandAll')}
          disabled={!collapsed.size || !!query}
          onClick={() => updateCollapsed(new Set())}
        >
          <ChevronsUpDown size={16} aria-hidden />
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label={t('pages.book.plan.collapseAll')}
          data-tip={t('pages.book.plan.collapseAll')}
          disabled={!allBranches.length || !!query}
          onClick={() => updateCollapsed(new Set(allBranches))}
        >
          <ChevronsDownUp size={16} aria-hidden />
        </button>
        <span className="book-plan-count" aria-live="polite">
          {query
            ? t('pages.book.plan.found', { count: rows.length, n: number(rows.length) })
            : t('pages.book.plan.count', { count: parts.length, n: number(parts.length) })}
        </span>
      </div>

      {chosen.size > 0 && (
        <div
          className="book-plan-selection"
          role="toolbar"
          aria-label={t('pages.book.plan.selectionTools')}
        >
          <span className="book-plan-selected">
            {t('pages.book.plan.selected', { count: chosen.size, n: number(chosen.size) })}
          </span>
          <button type="button" className="btn small" onClick={() => setGrouping(true)}>
            <FolderPlus size={14} aria-hidden /> {t('pages.book.plan.group')}
          </button>
          <button
            type="button"
            className="btn small ghost"
            onClick={() =>
              useUiStore
                .getState()
                .setDialog({ type: 'move', pageId: selection[0], pageIds: selection })
            }
          >
            <FolderInput size={14} aria-hidden /> {t('pages.book.plan.moveTo')}
          </button>
          <button
            type="button"
            className="btn small ghost"
            disabled={selection.every((id) => !outdentMove(parts, id, bookId))}
            onClick={outdentAll}
          >
            <IndentDecrease size={14} aria-hidden /> {t('pages.book.plan.outdent')}
          </button>
          <button
            type="button"
            className="icon-btn small"
            aria-label={t('pages.book.plan.clear')}
            data-tip={t('pages.book.plan.clear')}
            onClick={() => setSelected(new Set())}
          >
            <X size={14} aria-hidden />
          </button>
        </div>
      )}

      {rows.length === 0 ? (
        <p className="book-empty">{t('pages.book.plan.nothing')}</p>
      ) : (
        <div className="book-plan-list" ref={scroller}>
          <ol
            className="book-outline"
            style={{ height: virtualizer.getTotalSize(), position: 'relative' }}
          >
            {virtualizer.getVirtualItems().map((item) => {
              const { part, index, hasChildren } = rows[item.index];
              return (
                <PlanLine
                  key={part.id}
                  part={part}
                  top={item.start}
                  hasChildren={hasChildren}
                  open={!!query || !collapsed.has(part.id)}
                  selected={chosen.has(part.id)}
                  first={index === 0}
                  last={index === parts.length - 1}
                  icon={icons.get(part.id) ?? null}
                  words={number(part.words)}
                  roleOptions={roleOptions}
                  actions={actions}
                  canIndent={!!indentMove(parts, part.id)}
                  canOutdent={!!outdentMove(parts, part.id, bookId)}
                />
              );
            })}
          </ol>
        </div>
      )}

      {grouping && (
        <GroupDialog
          count={selection.length}
          onClose={() => setGrouping(false)}
          onGroup={async (title, role) => {
            setGrouping(false);
            const place = groupPlace(parts, selection, bookId);
            if (!place) return;
            try {
              const { create, move, moveMany } = useWorkspace.getState();
              const page = await create(
                'document',
                place.parentId,
                { title, icon: ROLE_ICONS[role] },
                { open: false },
              );
              if (role !== 'chapter') await useLibrary.getState().setBookRole(page.id, role);
              if (place.beforeId) await move(page.id, place.parentId, place.beforeId);
              await moveMany(selection, page.id);
              setSelected(new Set());
              focusPart(page.id);
              toast(t('pages.book.plan.grouped', { title, count: selection.length }), 'success');
            } catch (e) {
              toast(t('pages.book.plan.moveFailed', { error: describeError(e) }), 'error');
            }
          }}
        />
      )}
    </section>
  );
}

type PlanActions = {
  toggle: (id: string) => void;
  select: (id: string, range: boolean) => void;
  key: (event: KeyboardEvent<HTMLElement>, part: BookPart) => void;
  shift: (id: string, step: -1 | 1) => void;
  indent: (id: string) => void;
  outdent: (id: string) => void;
};

/** Une ligne du plan (`memo` : la liste peut compter des centaines de parties). */
const PlanLine = memo(function PlanLine({
  part,
  top,
  hasChildren,
  open,
  selected,
  first,
  last,
  icon,
  words,
  roleOptions,
  actions,
  canIndent,
  canOutdent,
}: {
  part: BookPart;
  top: number;
  hasChildren: boolean;
  open: boolean;
  selected: boolean;
  first: boolean;
  last: boolean;
  icon: string | null;
  words: string;
  roleOptions: { value: BookRole; label: string; icon: ReactNode }[];
  actions: PlanActions;
  canIndent: boolean;
  canOutdent: boolean;
}) {
  const t = useT();
  const title = part.title || t('common.untitled');
  return (
    <li
      className={`book-part${selected ? ' is-selected' : ''}`}
      style={{ transform: `translateY(${top}px)`, height: ROW, paddingLeft: part.depth * 18 }}
    >
      {hasChildren ? (
        <button
          type="button"
          className="icon-btn small book-part-toggle"
          aria-expanded={open}
          aria-label={t(open ? 'pages.book.plan.collapse' : 'pages.book.plan.expand', { title })}
          onClick={() => actions.toggle(part.id)}
        >
          {open ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
        </button>
      ) : (
        <span className="book-part-toggle" aria-hidden />
      )}
      <input
        type="checkbox"
        className="book-part-check"
        checked={selected}
        aria-label={t('pages.book.plan.select', { title })}
        onChange={() => undefined}
        onClick={(e) => actions.select(part.id, e.shiftKey)}
      />
      <button
        type="button"
        className="book-part-open"
        data-book-part={part.id}
        aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight"
        onKeyDown={(e) => actions.key(e, part)}
        onClick={(e) => {
          if (e.shiftKey || e.ctrlKey || e.metaKey) actions.select(part.id, e.shiftKey);
          else useWorkspace.getState().open(part.id);
        }}
      >
        <PageIcon kind={part.kind} icon={icon} size={15} />
        <span className="book-part-title">{title}</span>
      </button>
      <Select
        value={part.role}
        options={roleOptions}
        onChange={(role) => void useLibrary.getState().setBookRole(part.id, role)}
        aria-label={t('pages.book.roleOf', { title })}
        className="small book-role"
      />
      <span className="book-words" title={t('pages.book.wordsTitle')}>
        {words}
      </span>
      <span className="book-move">
        <button
          type="button"
          className="icon-btn small"
          aria-label={t('pages.book.plan.outdentOne', { title })}
          disabled={!canOutdent}
          onClick={() => actions.outdent(part.id)}
        >
          <IndentDecrease size={14} aria-hidden />
        </button>
        <button
          type="button"
          className="icon-btn small"
          aria-label={t('pages.book.plan.indentOne', { title })}
          disabled={!canIndent}
          onClick={() => actions.indent(part.id)}
        >
          <IndentIncrease size={14} aria-hidden />
        </button>
        <button
          type="button"
          className="icon-btn small"
          aria-label={t('pages.book.moveUp', { title })}
          disabled={first}
          onClick={() => actions.shift(part.id, -1)}
        >
          <ArrowUp size={14} aria-hidden />
        </button>
        <button
          type="button"
          className="icon-btn small"
          aria-label={t('pages.book.moveDown', { title })}
          disabled={last}
          onClick={() => actions.shift(part.id, 1)}
        >
          <ArrowDown size={14} aria-hidden />
        </button>
      </span>
    </li>
  );
});

/** « Regrouper… » : titre et rôle de la partie qui reçoit la sélection. */
function GroupDialog({
  count,
  onClose,
  onGroup,
}: {
  count: number;
  onClose: () => void;
  onGroup: (title: string, role: BookRole) => void;
}) {
  const t = useT();
  const [role, setRole] = useState<BookRole>('part');
  const [title, setTitle] = useState('');
  const options = (['part', 'chapter'] as const).map((r) => ({
    value: r,
    label: t(`pages.book.roles.${r}`),
    icon: <span aria-hidden>{ROLE_ICONS[r]}</span>,
  }));
  const fallback = t(role === 'part' ? 'pages.book.plan.newPart' : 'pages.book.plan.newChapter');
  return (
    <Modal
      open
      onClose={onClose}
      title={t('pages.book.plan.groupTitle', { count })}
      className="book-group-dialog"
    >
      <form
        className="modal-body book-group-form"
        onSubmit={(e) => {
          e.preventDefault();
          onGroup(title.trim() || fallback, role);
        }}
      >
        <p className="hint">{t('pages.book.plan.groupHint', { count })}</p>
        <label>
          <span>{t('pages.book.plan.groupRole')}</span>
          <Select
            value={role}
            options={options}
            onChange={(r) => setRole(r as BookRole)}
            aria-label={t('pages.book.plan.groupRole')}
          />
        </label>
        <label>
          <span>{t('pages.book.plan.groupName')}</span>
          <input
            className="input"
            value={title}
            placeholder={fallback}
            autoFocus
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <footer className="modal-footer">
          <button type="button" className="btn" onClick={onClose}>
            {t('common.kit.cancel')}
          </button>
          <button type="submit" className="btn primary">
            <FolderPlus size={15} aria-hidden /> {t('pages.book.plan.groupSubmit')}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
