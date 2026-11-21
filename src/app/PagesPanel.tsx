import { ChevronRight, House, LibraryBig, MoreHorizontal, Plus, Trash2 } from 'lucide-react';
import { SmartFolderList } from '@/features/smartFolders/SmartFolderList';
import { AnimatePresence, motion } from 'motion/react';
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import { PageIcon } from '@/components/PageIcon';
import { useAnchor } from '@/components/Popover';
import { folderPalette, folderSettings } from '@/features/folders/model';
import { useT } from '@/i18n';
import type { PageSummary } from '@/lib/types';
import { useLibrary } from '@/store/library';
import { toast } from '@/store/toasts';
import { playSound } from '@/store/sounds';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { NewPageMenu } from './NewPageMenu';
import { PageMenu } from './PageMenu';
import {
  expandedByDefault,
  keyMovePlace,
  typeAhead,
  visibleRows,
  type DropZone,
  type KeyMove,
  type TreePlace,
  type TreeRow,
} from './tree';
import { useTreeDrag } from './useTreeDrag';
import { useTabs } from '@/store/tabs';

/** Actions d'une ligne : un seul objet stable, partagé par toutes les lignes (`memo`). */
interface RowActions {
  open: (id: string) => void;
  /** Ouvre la page dans un nouvel onglet (#292). */
  openInNewTab: (id: string) => void;
  focus: (id: string) => void;
  toggle: (id: string) => void;
  rename: (id: string | null) => void;
  commitRename: (id: string, title: string) => void;
  openMenu: (id: string, anchor: HTMLElement) => void;
  openAdd: (id: string, anchor: HTMLElement) => void;
  pointerDown: (event: PointerEvent, row: TreeRow) => void;
}

interface RowProps {
  row: TreeRow;
  active: boolean;
  focused: boolean;
  renaming: boolean;
  dragged: boolean;
  drop: DropZone | null;
  /** Vient d'être déplacée : sa ligne se pose (#83). */
  settled: boolean;
  actions: RowActions;
}

/**
 * Une ligne de l'arbre. Astuce React : `memo` ne la redessine que si ses props changent ; les
 * actions forment un seul objet stable, et seule la ligne survolée reçoit `drop`, si bien qu'un
 * glisser ne redessine que les lignes concernées.
 */
/**
 * Lignes égales : `visibleRows` recrée chaque objet `row` à chaque changement des pages, mais une
 * page inchangée garde son `PageSummary` (même objet) ; on compare donc les champs de la ligne.
 * Sans ce comparateur, enregistrer une page redessinait toutes les lignes de l'arbre.
 */
const sameRow = (a: RowProps, b: RowProps) =>
  a.row.page === b.row.page &&
  a.row.depth === b.row.depth &&
  a.row.index === b.row.index &&
  a.row.count === b.row.count &&
  a.row.hasChildren === b.row.hasChildren &&
  a.row.childCount === b.row.childCount &&
  a.row.expanded === b.row.expanded &&
  a.active === b.active &&
  a.focused === b.focused &&
  a.renaming === b.renaming &&
  a.dragged === b.dragged &&
  a.drop === b.drop &&
  a.settled === b.settled &&
  a.actions === b.actions;

const TreeRowView = memo(function TreeRowView({
  row,
  active,
  focused,
  renaming,
  dragged,
  drop,
  settled,
  actions,
}: RowProps) {
  const t = useT();
  const { page, depth } = row;
  const title = page.title || t('common.untitled');
  // Couleur du dossier (#86) : sélecteur étroit, seule la ligne du dossier changé se redessine.
  const appearance = useLibrary((s) =>
    page.kind === 'folder' ? s.metas.get(page.id)?.appearance : undefined,
  );
  const tint =
    page.kind === 'folder' ? folderPalette(page.id, folderSettings(appearance)).base : undefined;
  const classes = [
    'tree-row',
    active && 'active',
    dragged && 'dragged',
    drop && `drop-${drop}`,
    settled && 'settled',
  ].filter(Boolean);

  return (
    <motion.div
      role="treeitem"
      aria-level={depth + 1}
      aria-setsize={row.count}
      aria-posinset={row.index}
      aria-expanded={row.hasChildren ? row.expanded : undefined}
      aria-selected={active}
      aria-label={title}
      tabIndex={focused ? 0 : -1}
      data-tree-id={page.id}
      className={classes.join(' ')}
      style={{
        paddingLeft: 6 + depth * 14,
        ['--tree-depth' as string]: depth,
        ...(tint && { ['--folder-tint' as string]: tint }),
      }}
      // Fondu seulement : la hauteur reste au CSS (30 px, 44 px au doigt). Animer `height`
      // jusqu'à « auto » laissait `height: auto` en ligne, qui écrasait le CSS et tassait l'arbre.
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onFocus={(e) => e.target === e.currentTarget && actions.focus(page.id)}
      onPointerDown={(e) => actions.pointerDown(e, row)}
      // Ctrl / ⌘ + clic ou clic du milieu : nouvel onglet (#292), comme dans un navigateur.
      onClick={(e) =>
        e.ctrlKey || e.metaKey ? actions.openInNewTab(page.id) : actions.open(page.id)
      }
      onAuxClick={(e) => {
        if (e.button !== 1) return;
        e.preventDefault();
        actions.openInNewTab(page.id);
      }}
      onDoubleClick={() => actions.rename(page.id)}
      onContextMenu={(e: MouseEvent<HTMLDivElement>) => {
        e.preventDefault();
        actions.openMenu(page.id, e.currentTarget);
      }}
    >
      <button
        type="button"
        className={`tree-toggle${row.hasChildren ? '' : ' empty'}`}
        tabIndex={-1}
        aria-hidden
        title={row.expanded ? t('shell.pagesPanel.collapse') : t('shell.pagesPanel.expand')}
        onClick={(e) => {
          e.stopPropagation();
          actions.toggle(page.id);
        }}
      >
        <ChevronRight size={13} style={{ transform: `rotate(${row.expanded ? 90 : 0}deg)` }} />
      </button>
      <PageIcon kind={page.kind} icon={page.icon} size={15} />
      {renaming ? (
        <input
          className="tree-rename"
          autoFocus
          aria-label={t('shell.pagesPanel.renameLabel')}
          defaultValue={page.title}
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={(e) => actions.commitRename(page.id, e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') e.currentTarget.blur();
            if (e.key === 'Escape') {
              e.currentTarget.value = page.title;
              e.currentTarget.blur();
            }
          }}
        />
      ) : (
        <span className="tree-title">{title}</span>
      )}
      {page.kind === 'folder' && row.hasChildren && (
        <span className="tree-count" aria-hidden>
          {/* Nombre exact de sous-pages : lu par la ligne, sans parcourir les pages. */}
          {row.childCount}
        </span>
      )}
      <span className="tree-actions" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="icon-btn small"
          tabIndex={-1}
          title={t('shell.pagesPanel.addInside')}
          onClick={(e) => actions.openAdd(page.id, e.currentTarget)}
        >
          <Plus size={14} />
        </button>
        <button
          type="button"
          className="icon-btn small"
          tabIndex={-1}
          title={t('shell.pagesPanel.actions')}
          onClick={(e) => actions.openMenu(page.id, e.currentTarget)}
        >
          <MoreHorizontal size={14} />
        </button>
      </span>
    </motion.div>
  );
}, sameRow);

/** Touches de déplacement : Alt + flèches. */
const KEY_MOVES: Record<string, KeyMove> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowRight: 'indent',
  ArrowLeft: 'outdent',
};

export function PagesPanel() {
  const t = useT();
  const pages = useWorkspace((s) => s.pages);
  const currentId = useWorkspace((s) => s.currentId);
  const closeSidebarOnMobile = useUiStore((s) => s.closeSidebarOnMobile);
  const addMenu = useAnchor();
  const scroller = useRef<HTMLDivElement>(null);
  const tree = useRef<HTMLDivElement>(null);

  // Pages dépliées ou repliées à la main ; les autres suivent `expandedByDefault`.
  const [expanded, setExpanded] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ id: string; anchor: HTMLElement; add: boolean } | null>(null);
  const [announce, setAnnounce] = useState('');
  // Page qui vient d'être déplacée : sa ligne se « pose » (#83), un instant.
  const [settledId, setSettledId] = useState<string | null>(null);
  useEffect(() => {
    if (!settledId) return;
    const timer = setTimeout(() => setSettledId(null), 900);
    return () => clearTimeout(timer);
  }, [settledId]);
  // Couleurs des dossiers (#86) : métadonnées lues une fois, en une requête.
  useEffect(() => {
    if (!useLibrary.getState().loaded) void useLibrary.getState().load();
  }, []);
  const typed = useRef({ text: '', at: 0 });
  // Après un déplacement au clavier, le focus suit la page déplacée.
  const refocus = useRef(false);

  const rows = useMemo(
    () =>
      visibleRows(pages, (page, depth) => expanded.get(page.id) ?? expandedByDefault(page, depth)),
    [pages, expanded],
  );
  const focusId = rows.some((r) => r.page.id === focusedId)
    ? focusedId
    : (rows.find((r) => r.page.id === currentId)?.page.id ?? rows[0]?.page.id ?? null);

  const latest = useRef({ pages, rows, focusId });
  useEffect(() => {
    latest.current = { pages, rows, focusId };
  });

  useEffect(() => {
    if (!refocus.current || !focusId) return;
    refocus.current = false;
    tree.current?.querySelector<HTMLElement>(`[data-tree-id="${CSS.escape(focusId)}"]`)?.focus();
  }, [focusId, rows]);

  const setOpen = useCallback((id: string, open: boolean) => {
    setExpanded((map) => new Map(map).set(id, open));
  }, []);

  const titleOf = useCallback(
    (page: PageSummary | undefined) => page?.title || t('common.untitled'),
    [t],
  );

  /** Déplace la page puis annonce sa nouvelle place (lecteurs d'écran). */
  const movePage = useCallback(
    async (id: string, place: TreePlace, { fromKeyboard = false } = {}) => {
      const { pages } = latest.current;
      const page = pages.find((p) => p.id === id);
      if (!page) return;
      const parentChanged = page.parentId !== place.parentId;
      if (place.parentId) setOpen(place.parentId, true);
      try {
        await useWorkspace.getState().move(id, place.parentId, place.beforeId);
      } catch {
        return;
      }
      const after = useWorkspace.getState().pages;
      const siblings = after
        .filter((p) => p.parentId === place.parentId)
        .sort((a, b) => a.position - b.position);
      const index = siblings.findIndex((p) => p.id === id) + 1;
      const parent = after.find((p) => p.id === place.parentId);
      const message = parent
        ? t('shell.pagesPanel.movedIn', {
            title: titleOf(page),
            index,
            count: siblings.length,
            parent: titleOf(parent),
          })
        : t('shell.pagesPanel.movedRoot', { title: titleOf(page), index, count: siblings.length });
      setAnnounce(message);
      setSettledId(id);
      playSound('drop');
      if (fromKeyboard) {
        refocus.current = true;
        setFocusedId(id);
      } else if (parentChanged) {
        toast(
          parent
            ? t('shell.move.movedInto', { title: titleOf(parent) })
            : t('shell.move.movedToRoot'),
        );
      }
    },
    [setOpen, t, titleOf],
  );

  const drag = useTreeDrag(pages, rows, scroller, (id, place) => void movePage(id, place));

  const actions = useMemo<RowActions>(
    () => ({
      open: (id) => {
        setFocusedId(id);
        useWorkspace.getState().open(id);
        closeSidebarOnMobile();
      },
      openInNewTab: (id) => {
        setFocusedId(id);
        useTabs.getState().openInNewTab(id);
        closeSidebarOnMobile();
      },
      focus: setFocusedId,
      toggle: (id) => {
        const row = latest.current.rows.find((r) => r.page.id === id);
        if (row?.hasChildren) setOpen(id, !row.expanded);
      },
      rename: setRenamingId,
      commitRename: (id, title) => {
        setRenamingId(null);
        refocus.current = true;
        setFocusedId(id);
        const page = latest.current.pages.find((p) => p.id === id);
        if (page && title !== page.title) void useWorkspace.getState().update(id, { title });
      },
      openMenu: (id, anchor) => setMenu({ id, anchor, add: false }),
      openAdd: (id, anchor) => setMenu({ id, anchor, add: true }),
      pointerDown: drag.onPointerDown,
    }),
    [closeSidebarOnMobile, drag.onPointerDown, setOpen],
  );

  /**
   * Clavier, selon le patron « tree view » de l'ARIA : flèches pour parcourir, déplier et
   * replier, Entrée pour ouvrir, F2 pour renommer, Maj + F10 pour le menu, Alt + flèches pour
   * déplacer, lettres pour aller à une page.
   */
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const element = event.target as HTMLElement;
    if (element.getAttribute('role') !== 'treeitem' || !focusId) return;
    const index = rows.findIndex((r) => r.page.id === focusId);
    const row = rows[index];
    if (!row) return;
    const go = (target: TreeRow | undefined) => {
      if (!target) return;
      refocus.current = true;
      setFocusedId(target.page.id);
    };
    if (event.altKey && KEY_MOVES[event.key]) {
      event.preventDefault();
      const place = keyMovePlace(pages, row.page.id, KEY_MOVES[event.key]);
      if (place) void movePage(row.page.id, place, { fromKeyboard: true });
      return;
    }
    switch (event.key) {
      case 'ArrowDown':
        go(rows[index + 1]);
        break;
      case 'ArrowUp':
        go(rows[index - 1]);
        break;
      case 'Home':
        go(rows[0]);
        break;
      case 'End':
        go(rows.at(-1));
        break;
      case 'ArrowRight':
        if (row.hasChildren && !row.expanded) setOpen(row.page.id, true);
        else if (row.expanded) go(rows[index + 1]);
        break;
      case 'ArrowLeft':
        if (row.expanded) setOpen(row.page.id, false);
        else go(rows.find((r) => r.page.id === row.page.parentId));
        break;
      case 'Enter':
      case ' ':
        actions.open(row.page.id);
        break;
      case 'F2':
        setRenamingId(row.page.id);
        break;
      case 'ContextMenu':
        setMenu({ id: row.page.id, anchor: element, add: false });
        break;
      case 'F10':
        if (!event.shiftKey) return;
        setMenu({ id: row.page.id, anchor: element, add: false });
        break;
      default: {
        if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return;
        // Recherche à la frappe : les lettres tapées en moins d'une seconde s'enchaînent.
        const now = Date.now();
        typed.current.text =
          now - typed.current.at < 1000 ? typed.current.text + event.key : event.key;
        typed.current.at = now;
        const found = typeAhead(
          rows,
          typed.current.text.length > 1 ? index - 1 : index,
          typed.current.text,
          (p) => titleOf(p),
        );
        if (found >= 0) go(rows[found]);
        else return;
      }
    }
    event.preventDefault();
  };

  const menuPage = menu ? pages.find((p) => p.id === menu.id) : undefined;
  const target = drag.target;
  const draggedPage = drag.draggedId ? pages.find((p) => p.id === drag.draggedId) : undefined;

  return (
    <div className="side-panel">
      <header className="side-head">
        {/* Titre déjà porté par l'onglet du panneau (#82) : gardé pour les lecteurs d'écran. */}
        <h2 id="pages-panel-title" className="sr-only">
          {t('shell.pagesPanel.title')}
        </h2>
        <span className="spacer" />
        <button
          type="button"
          className="icon-btn small"
          title={t('home.title')}
          aria-label={t('home.title')}
          onClick={() => useUiStore.getState().showHome()}
        >
          <House size={15} />
        </button>
        <button
          type="button"
          className="icon-btn small"
          title={t('library.title')}
          aria-label={t('library.title')}
          onClick={() => useUiStore.getState().showLibrary()}
        >
          <LibraryBig size={15} />
        </button>
        <button
          className="icon-btn small"
          title={t('shell.pagesPanel.newPage')}
          onClick={addMenu.toggle}
        >
          <Plus size={15} />
        </button>
        <NewPageMenu anchor={addMenu.anchor} onClose={addMenu.close} placement="bottom-end" />
      </header>
      <div
        ref={scroller}
        className={`tree-scroll${target?.kind === 'root' ? ' drop-root' : ''}${drag.draggedId ? ' dragging' : ''}`}
      >
        <div
          ref={tree}
          role="tree"
          aria-labelledby="pages-panel-title"
          aria-describedby="pages-panel-hint"
          className="tree"
          onKeyDown={onKeyDown}
        >
          <AnimatePresence initial={false}>
            {rows.map((row) => (
              <TreeRowView
                key={row.page.id}
                row={row}
                active={row.page.id === currentId}
                focused={row.page.id === focusId}
                renaming={row.page.id === renamingId}
                dragged={row.page.id === drag.draggedId}
                settled={row.page.id === settledId}
                drop={target?.kind === 'row' && target.id === row.page.id ? target.zone : null}
                actions={actions}
              />
            ))}
          </AnimatePresence>
        </div>
        {/* Mode d'emploi pour les lecteurs d'écran ; à l'écran, l'aide le donne (DESIGN §1). */}
        <p id="pages-panel-hint" className="sr-only">
          {t('shell.pagesPanel.dropHint')}
        </p>
      </div>
      <SmartFolderList />
      <footer className="side-foot">
        <button
          type="button"
          className="btn ghost small"
          onClick={() => useUiStore.getState().setTrashOpen(true)}
        >
          <Trash2 size={14} aria-hidden /> {t('trash.title')}
        </button>
      </footer>
      <span className="sr-only" aria-live="polite">
        {announce}
      </span>
      {drag.ghost && draggedPage && (
        <div className="tree-ghost" style={{ left: drag.ghost.x + 12, top: drag.ghost.y + 8 }}>
          <PageIcon kind={draggedPage.kind} icon={draggedPage.icon} size={14} />
          <span>{titleOf(draggedPage)}</span>
        </div>
      )}
      {menuPage && !menu?.add && (
        <PageMenu
          page={menuPage}
          anchor={menu?.anchor ?? null}
          onClose={() => setMenu(null)}
          onRename={() => setRenamingId(menuPage.id)}
        />
      )}
      <NewPageMenu
        anchor={menu?.add ? menu.anchor : null}
        onClose={() => {
          if (menu) setOpen(menu.id, true);
          setMenu(null);
        }}
        parentId={menu?.id ?? null}
        placement="right-start"
      />
    </div>
  );
}
