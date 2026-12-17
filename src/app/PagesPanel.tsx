import {
  ChevronRight,
  CircleDot,
  House,
  LibraryBig,
  MoreHorizontal,
  Plus,
  Trash2,
} from 'lucide-react';
import { SmartFolderList } from '@/features/smartFolders/SmartFolderList';
import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/react-virtual';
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
import { useLocale, useT } from '@/i18n';
import { dayDate, lockedEntryDate } from '@/features/journal/model';
import type { PageSummary } from '@/lib/types';
import { useLibrary } from '@/store/library';
import { toast } from '@/store/toasts';
import { playSound } from '@/store/sounds';
import { useGitHub } from '@/lib/github';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { useHasSpaces, useSpaces } from '@/store/spaces';
import { SpaceSwitcher } from '@/features/spaces/SpaceSwitcher';
import { NewPageMenu } from './NewPageMenu';
import { PageMenu } from './PageMenu';
import { AreaMenu, SelectionMenu } from './TreeMenus';
import { BookAddMenu, BookRoleMenu } from '@/features/book/BookMenus';
import { bookOf } from '@/lib/book';
import {
  expandAll,
  expandedByDefault,
  rowRange,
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
  /** `refocus` : la saisie s'est fermée sur place (Entrée, Échap), le focus revient à la ligne. */
  commitRename: (id: string, title: string, refocus: boolean) => void;
  openMenu: (id: string, anchor: HTMLElement) => void;
  openAdd: (id: string, anchor: HTMLElement) => void;
  /** Sélection de plusieurs pages (E1.1) : `range` depuis la dernière choisie (Maj + clic),
   * sinon la page est ajoutée ou retirée (Ctrl + Maj + clic). */
  select: (id: string, range: boolean) => void;
  /** Vide la sélection (clic simple sur une page). */
  clearSelection: () => void;
  pointerDown: (event: PointerEvent, row: TreeRow) => void;
}

interface RowProps {
  row: TreeRow;
  active: boolean;
  /** Dans la sélection de plusieurs pages (E1.1). */
  selected: boolean;
  /** Une sélection est en cours : `aria-selected` la suit au lieu de la page ouverte. */
  selecting: boolean;
  focused: boolean;
  renaming: boolean;
  dragged: boolean;
  drop: DropZone | null;
  /** Vient d'être déplacée : sa ligne se pose (#83). */
  settled: boolean;
  /** Vient d'apparaître (page créée, dossier déplié) : fondu d'entrée. */
  entering: boolean;
  /** Position de la ligne dans la liste virtualisée (px depuis le haut de l'arbre). */
  top: number;
  /** Rang dans `rows`, lu par le virtualiseur pour mesurer la ligne. */
  index: number;
  measure: (el: HTMLElement | null) => void;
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
  a.selected === b.selected &&
  a.selecting === b.selecting &&
  a.focused === b.focused &&
  a.renaming === b.renaming &&
  a.dragged === b.dragged &&
  a.drop === b.drop &&
  a.settled === b.settled &&
  a.entering === b.entering &&
  a.top === b.top &&
  a.index === b.index &&
  a.measure === b.measure &&
  a.actions === b.actions;

const TreeRowView = memo(function TreeRowView({
  row,
  active,
  selected,
  selecting,
  focused,
  renaming,
  dragged,
  drop,
  settled,
  entering,
  top,
  index,
  measure,
  actions,
}: RowProps) {
  const t = useT();
  const { page, depth } = row;
  // Entrée du journal fermée (#111) : son titre est scellé, la ligne montre sa date.
  const lockedDate = useLibrary((s) => lockedEntryDate(s.metas.get(page.id)?.appearance));
  const locale = useLocale();
  const title = lockedDate
    ? t('journal.lock.entry', {
        date: dayDate(lockedDate).toLocaleDateString(locale, { dateStyle: 'long' }),
      })
    : page.title || t('common.untitled');
  // Couleur du dossier (#86) : sélecteur étroit, seule la ligne du dossier changé se redessine.
  const appearance = useLibrary((s) =>
    page.kind === 'folder' ? s.metas.get(page.id)?.appearance : undefined,
  );
  const tint =
    page.kind === 'folder' ? folderPalette(page.id, folderSettings(appearance)).base : undefined;
  const classes = [
    'tree-row',
    active && 'active',
    selected && 'selected',
    dragged && 'dragged',
    drop && `drop-${drop}`,
    settled && 'settled',
    entering && 'entering',
  ].filter(Boolean);

  return (
    <div
      ref={measure}
      data-index={index}
      role="treeitem"
      aria-level={depth + 1}
      aria-setsize={row.count}
      aria-posinset={row.index}
      aria-expanded={row.hasChildren ? row.expanded : undefined}
      aria-selected={selecting ? selected : active}
      aria-label={title}
      tabIndex={focused ? 0 : -1}
      data-tree-id={page.id}
      className={classes.join(' ')}
      style={{
        top,
        paddingLeft: 6 + depth * 14,
        ['--tree-depth' as string]: depth,
        ...(tint && { ['--folder-tint' as string]: tint }),
      }}
      onFocus={(e) => e.target === e.currentTarget && actions.focus(page.id)}
      onPointerDown={(e) => actions.pointerDown(e, row)}
      // Maj + clic : sélectionner une plage, Ctrl / ⌘ + Maj + clic : ajouter ou retirer une page
      // (E1.1). Ctrl / ⌘ + clic ou clic du milieu : nouvel onglet (#292), comme dans un navigateur.
      onClick={(e) => {
        if (e.shiftKey) return actions.select(page.id, !(e.ctrlKey || e.metaKey));
        actions.clearSelection();
        if (e.ctrlKey || e.metaKey) actions.openInNewTab(page.id);
        else actions.open(page.id);
      }}
      // Clic du milieu : ni défilement automatique à l'appui (Windows), ni collage de la
      // sélection au relâcher (Linux), puis le nouvel onglet.
      onMouseDown={(e) => e.button === 1 && e.preventDefault()}
      onMouseUp={(e) => e.button === 1 && e.preventDefault()}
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
      <PageIcon kind={page.kind} icon={page.icon} size={16} />
      {renaming ? (
        <input
          className="tree-rename"
          autoFocus
          aria-label={t('shell.pagesPanel.renameLabel')}
          defaultValue={page.title}
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          onFocus={(e) => e.currentTarget.select()}
          // Focus parti ailleurs (clic dans l'éditeur) : il y reste.
          onBlur={(e) => actions.commitRename(page.id, e.target.value, !e.relatedTarget)}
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
    </div>
  );
}, sameRow);

/**
 * Hauteur d'une ligne (CSS `.tree-row` : `--control-h`, 32 px ; 44 px au doigt), avant sa mesure :
 * chaque ligne montée est mesurée.
 */
const rowHeight = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches ? 44 : 32;

const NO_IDS: ReadonlySet<string> = new Set();

/** Touches de déplacement : Alt + flèches. */
const KEY_MOVES: Record<string, KeyMove> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowRight: 'indent',
  ArrowLeft: 'outdent',
};

export function PagesPanel() {
  const t = useT();
  // Issues GitHub (C3.3) : le bouton n'apparaît qu'une fois le connecteur activé et un compte ajouté.
  const githubReady = useGitHub((s) => s.enabled && s.accounts.length > 0);
  const allPages = useWorkspace((s) => s.pages);
  // Espaces (E1.4) : l'arbre ne montre que l'espace affiché. Une sous-page a toujours l'espace
  // de son parent (règle du cœur) : filtrer garde des branches entières. Un seul espace : rien
  // n'est filtré, l'arbre reste celui d'avant.
  const hasSpaces = useHasSpaces();
  const space = useSpaces((s) => s.current);
  const pages = useMemo(
    () => (hasSpaces ? allPages.filter((p) => p.spaceId === space) : allPages),
    [allPages, hasSpaces, space],
  );
  const currentId = useWorkspace((s) => s.currentId);
  const closeSidebarOnMobile = useUiStore((s) => s.closeSidebarOnMobile);
  const addMenu = useAnchor();
  const scroller = useRef<HTMLDivElement>(null);
  const tree = useRef<HTMLDivElement>(null);

  // Pages dépliées ou repliées à la main ; les autres suivent `expandedByDefault`.
  const [expanded, setExpanded] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [menu, setMenu] = useState<{
    id: string;
    anchor: HTMLElement;
    add: boolean;
    /** Menus du livre (L1.3) ouverts depuis le menu de la page. */
    book?: 'add' | 'role';
  } | null>(null);
  // Sélection de plusieurs pages (E1.1) et page d'où part une plage (Maj + clic, Maj + flèches).
  const [selection, setSelection] = useState<ReadonlySet<string>>(NO_IDS);
  const selectFrom = useRef<string | null>(null);
  // Menu de plusieurs pages, ou de la zone vide (ancré au point du clic droit).
  const [selectionMenu, setSelectionMenu] = useState<HTMLElement | null>(null);
  const [areaPoint, setAreaPoint] = useState<{ x: number; y: number } | null>(null);
  const [areaAnchor, setAreaAnchor] = useState<HTMLElement | null>(null);
  const [rootAdd, setRootAdd] = useState<HTMLElement | null>(null);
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

  // Lignes apparues depuis le rendu précédent (page créée, dossier déplié) : elles entrent en
  // fondu. Astuce React : comparer avec l'état du rendu précédent se fait pendant le rendu
  // (`setState` immédiat), sans effet ni ref ; une ligne qui revient en défilant n'est pas nouvelle.
  const [shownRows, setShownRows] = useState(rows);
  const [entering, setEntering] = useState<ReadonlySet<string>>(NO_IDS);
  if (shownRows !== rows) {
    const before = new Set(shownRows.map((r) => r.page.id));
    const fresh = new Set<string>();
    for (const r of rows) if (!before.has(r.page.id)) fresh.add(r.page.id);
    setShownRows(rows);
    setEntering(fresh.size ? fresh : NO_IDS);
  }

  // Lignes virtualisées (ADR 0007 : 5 000 pages dépliées) : seules les lignes visibles sont
  // montées. La ligne qui a le focus (tabulation itinérante) et celle que l'on renomme restent
  // montées hors de la vue : Tab retrouve l'arbre, la saisie n'est pas perdue en défilant.
  const focusIndex = focusId ? rows.findIndex((r) => r.page.id === focusId) : -1;
  const renamingIndex = renamingId ? rows.findIndex((r) => r.page.id === renamingId) : -1;
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: rowHeight,
    // Mesures rangées par page : déplier ou déplacer ne les mélange pas.
    getItemKey: (index) => rows[index]?.page.id ?? index,
    overscan: 8,
    rangeExtractor: (range: Range) => {
      const indexes = defaultRangeExtractor(range);
      for (const kept of [focusIndex, renamingIndex])
        if (kept >= 0 && !indexes.includes(kept)) indexes.push(kept);
      return indexes.sort((a, b) => a - b);
    },
  });

  const latest = useRef({ pages, rows, focusId, selection });
  useEffect(() => {
    latest.current = { pages, rows, focusId, selection };
  });
  // Pages disparues (supprimées, synchronisées) : retirées de la sélection.
  const [selectionPages, setSelectionPages] = useState(pages);
  if (selectionPages !== pages) {
    setSelectionPages(pages);
    if (selection.size) {
      const ids = new Set(pages.map((p) => p.id));
      const kept = [...selection].filter((id) => ids.has(id));
      if (kept.length !== selection.size) setSelection(kept.length ? new Set(kept) : NO_IDS);
    }
  }

  // Le focus suit la page visée : l'arbre défile d'abord jusqu'à sa ligne (toujours montée).
  // `renamingId` en dépendance : à la fin d'un renommage, la page visée n'a pas changé.
  useEffect(() => {
    if (!refocus.current || !focusId) return;
    refocus.current = false;
    const index = rows.findIndex((r) => r.page.id === focusId);
    if (index >= 0) virtualizer.scrollToIndex(index, { align: 'auto' });
    tree.current
      ?.querySelector<HTMLElement>(`[data-tree-id="${CSS.escape(focusId)}"]`)
      ?.focus({ preventScroll: true });
  }, [focusId, rows, renamingId, virtualizer]);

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
        // Point de départ d'une plage (Maj + clic) : la dernière page ouverte.
        selectFrom.current = id;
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
      commitRename: (id, title, back) => {
        setRenamingId(null);
        refocus.current = back;
        setFocusedId(id);
        const page = latest.current.pages.find((p) => p.id === id);
        if (page && title !== page.title) void useWorkspace.getState().update(id, { title });
      },
      openMenu: (id, anchor) => {
        // Clic droit dans une sélection de plusieurs pages : le menu de la sélection.
        const { selection } = latest.current;
        if (selection.size > 1 && selection.has(id)) return setSelectionMenu(anchor);
        setSelection(NO_IDS);
        setMenu({ id, anchor, add: false });
      },
      openAdd: (id, anchor) => setMenu({ id, anchor, add: true }),
      select: (id, range) => {
        // Pas `focusId` : le focus a déjà suivi la page cliquée (au `mousedown`).
        const { rows, selection } = latest.current;
        const from = selectFrom.current;
        setFocusedId(id);
        if (range && from) {
          setSelection(new Set(rowRange(rows, from, id)));
          return;
        }
        const next = new Set(selection.size ? selection : from ? [from] : []);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        selectFrom.current = id;
        setSelection(next.size ? next : NO_IDS);
      },
      clearSelection: () => {
        setSelection((s) => (s.size ? NO_IDS : s));
      },
      pointerDown: drag.onPointerDown,
    }),
    [closeSidebarOnMobile, drag.onPointerDown, setOpen],
  );

  /**
   * Clavier, selon le patron « tree view » de l'ARIA : flèches pour parcourir, déplier et
   * replier, Entrée pour ouvrir (Ctrl / ⌘ + Entrée : dans un nouvel onglet), F2 pour renommer, Maj + F10 pour le menu, Alt + flèches pour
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
      if (!event.shiftKey) selectFrom.current = target.page.id;
      refocus.current = true;
      setFocusedId(target.page.id);
    };
    if (event.altKey && KEY_MOVES[event.key]) {
      event.preventDefault();
      const place = keyMovePlace(pages, row.page.id, KEY_MOVES[event.key]);
      if (place) void movePage(row.page.id, place, { fromKeyboard: true });
      return;
    }
    // Maj + flèches : étendre la sélection (E1.1).
    if (event.shiftKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      const next = rows[index + (event.key === 'ArrowDown' ? 1 : -1)];
      if (!next) return;
      selectFrom.current ??= row.page.id;
      setSelection(new Set(rowRange(rows, selectFrom.current, next.page.id)));
      go(next);
      return;
    }
    switch (event.key) {
      case 'ArrowDown':
        go(rows[index + 1]);
        break;
      case 'ArrowUp':
        go(rows[index - 1]);
        break;
      case 'Escape':
        if (!selection.size) return;
        actions.clearSelection();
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
        // Ctrl / ⌘ + Entrée : dans un nouvel onglet, comme Ctrl / ⌘ + clic (#518).
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey))
          actions.openInNewTab(row.page.id);
        else actions.open(row.page.id);
        break;
      case 'F2':
        setRenamingId(row.page.id);
        break;
      case 'ContextMenu':
        actions.openMenu(row.page.id, element);
        break;
      case 'F10':
        if (!event.shiftKey) return;
        actions.openMenu(row.page.id, element);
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
  const menuRow = menu ? rows.find((r) => r.page.id === menu.id) : undefined;
  // Livre qui contient la page du menu (L1.3), lu seulement quand le menu est ouvert.
  const menuBook = menu ? bookOf(pages, menu.id) : null;
  const expandAllUnder = (rootId: string | null, open: boolean) =>
    setExpanded((map) => new Map([...map, ...expandAll(pages, rootId, open)]));
  const target = drag.target;
  const draggedPage = drag.draggedId ? pages.find((p) => p.id === drag.draggedId) : undefined;

  return (
    <div className="side-panel">
      <header className="side-head">
        {/* Titre déjà porté par l'onglet du panneau (#82) : gardé pour les lecteurs d'écran. */}
        <h2 id="pages-panel-title" className="sr-only">
          {t('shell.pagesPanel.title')}
        </h2>
        <SpaceSwitcher />
        <span className="spacer" />
        <button
          type="button"
          className="icon-btn"
          title={t('home.title')}
          aria-label={t('home.title')}
          onClick={() => useUiStore.getState().showHome()}
        >
          <House size={15} />
        </button>
        <button
          type="button"
          className="icon-btn"
          title={t('library.title')}
          aria-label={t('library.title')}
          onClick={() => useUiStore.getState().showLibrary()}
        >
          <LibraryBig size={15} />
        </button>
        {githubReady && (
          <button
            type="button"
            className="icon-btn"
            title={t('github.issues.heading')}
            aria-label={t('github.issues.heading')}
            onClick={() => useUiStore.getState().showGitHub()}
          >
            <CircleDot size={15} />
          </button>
        )}
        <button className="icon-btn" title={t('shell.pagesPanel.newPage')} onClick={addMenu.toggle}>
          <Plus size={15} />
        </button>
        <NewPageMenu anchor={addMenu.anchor} onClose={addMenu.close} placement="bottom-end" />
      </header>
      <div
        ref={scroller}
        // Clic droit sous les pages (zone vide) : créer à la racine, tout déplier ou replier.
        onContextMenu={(e) => {
          if ((e.target as HTMLElement).closest('[role="treeitem"]')) return;
          e.preventDefault();
          setSelection(NO_IDS);
          // Ce menu n'a pas de bouton : le focus va à la ligne courante de l'arbre, qui le
          // reprendra à sa fermeture, ou à celle d'une fenêtre ouverte par une de ses entrées.
          e.currentTarget
            .querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]')
            ?.focus({ preventScroll: true });
          setAreaPoint({ x: e.clientX, y: e.clientY });
        }}
        className={`tree-scroll${target?.kind === 'root' ? ' drop-root' : ''}${drag.draggedId ? ' dragging' : ''}`}
      >
        <div
          ref={tree}
          role="tree"
          aria-labelledby="pages-panel-title"
          aria-describedby="pages-panel-hint"
          className="tree"
          aria-multiselectable
          style={{ height: virtualizer.getTotalSize() }}
          onKeyDown={onKeyDown}
        >
          {/* Chaque ligne porte `aria-level`, `aria-posinset` et `aria-setsize` : les lecteurs
              d'écran annoncent sa place même si les autres lignes ne sont pas montées. */}
          {virtualizer.getVirtualItems().map((item) => {
            const row = rows[item.index];
            const id = row.page.id;
            return (
              <TreeRowView
                key={id}
                row={row}
                index={item.index}
                top={item.start}
                measure={virtualizer.measureElement}
                active={id === currentId}
                selected={selection.has(id)}
                selecting={selection.size > 0}
                focused={id === focusId}
                renaming={id === renamingId}
                dragged={id === drag.draggedId}
                settled={id === settledId}
                entering={entering.has(id)}
                drop={target?.kind === 'row' && target.id === id ? target.zone : null}
                actions={actions}
              />
            );
          })}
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
          className="btn ghost"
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
      {menuPage && !menu?.add && !menu?.book && (
        <PageMenu
          page={menuPage}
          anchor={menu?.anchor ?? null}
          onClose={() => setMenu(null)}
          onRename={() => setRenamingId(menuPage.id)}
          tree={{
            addInside: () => menu && setMenu({ ...menu, add: true }),
            expandAll: menuRow?.hasChildren
              ? (open) => expandAllUnder(menuPage.id, open)
              : undefined,
            // Livre (L1.3) : ajouter des parties au livre ou à une de ses parties ; rôle d'une
            // page du livre.
            ...((menuPage.kind === 'book' || menuBook) && {
              bookAdd: () => menu && setMenu({ ...menu, book: 'add' }),
            }),
            ...(menuBook && { bookRole: () => menu && setMenu({ ...menu, book: 'role' }) }),
          }}
        />
      )}
      {menu?.book === 'add' && (
        <BookAddMenu
          parentId={menu.id}
          anchor={menu.anchor}
          onClose={() => {
            setOpen(menu.id, true);
            setMenu(null);
          }}
        />
      )}
      {menu?.book === 'role' && (
        <BookRoleMenu pageId={menu.id} anchor={menu.anchor} onClose={() => setMenu(null)} />
      )}
      <SelectionMenu
        ids={selection}
        anchor={selectionMenu}
        onClose={() => setSelectionMenu(null)}
        onClear={() => actions.clearSelection()}
      />
      {areaPoint && (
        <span
          ref={setAreaAnchor}
          className="tree-menu-point"
          style={{ left: areaPoint.x, top: areaPoint.y }}
          aria-hidden
        />
      )}
      <AreaMenu
        anchor={areaPoint ? areaAnchor : null}
        onClose={() => setAreaPoint(null)}
        onNewOther={() => setRootAdd(areaAnchor)}
        onExpandAll={(open) => expandAllUnder(null, open)}
      />
      <NewPageMenu anchor={rootAdd} onClose={() => setRootAdd(null)} placement="bottom-start" />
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
