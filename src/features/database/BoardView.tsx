import {
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useDndContext,
  useDroppable,
  useSensor,
  useSensors,
  type DragCancelEvent,
  type DragEndEvent,
  type KeyboardCoordinateGetter,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/react-virtual';
import { CheckCircle2, MoreHorizontal, Plus } from 'lucide-react';
import {
  memo,
  useCallback,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
} from 'react';
import { Popover, useAnchor } from '@/components/Popover';
import { Cell } from './Cell';
import { CardCover } from './CardCover';
import { cardCoverInRow, cardImageInRow, cardImageSource } from './cardImage';
import { useDatabase } from './context';
import { rowOpener } from './rowOpener';
import { boardSections, type BoardColumns, type BoardSection } from './board';
import { GroupToggle } from './GroupToggle';
import {
  groupProperty,
  groupValue,
  hasOptions,
  isGroupable,
  movedValue,
  NO_GROUP,
  noValueLabel,
  shownGroups,
} from './groups';
import { RowPreviewBadges } from './RowPreviewBadges';
import type { CellValue, Property, Row, SelectOption } from './model';
import { TAG_COLORS } from './model';
import { Tag } from './OptionPicker';
import {
  addOption,
  addProperty,
  addRow,
  deleteOption,
  moveOption,
  moveRow,
  statusOptions,
  updateOption,
  updateProperty,
  updateView,
} from './ops';
import { RowIcon } from './RowIcon';
import { titleProperty } from './values';
import { scrollBehavior } from '@/lib/motion';
import { askConfirm } from '@/bestiaire/confirm';
import { HScrollRelay } from './HScrollRelay';
import { useStickyScrollbar } from './stickyScrollbar';
import { useT } from '@/i18n';
import { Illustration } from '@/components/Illustration';
import { cancelLongPress } from '@/app/pageOpener';

const columnId = (option: SelectOption | null) => `col:${option?.id ?? NO_GROUP}`;
/** Case du kanban groupé : une colonne dans une section (#301). */
const cellId = (column: SelectOption | null, section: SelectOption | null) =>
  `cell:${column?.id ?? NO_GROUP}:${section?.id ?? NO_GROUP}`;
/**
 * Identifiant glissable d'une carte : colonne, section et ligne. Une carte à plusieurs étiquettes
 * est dans plusieurs colonnes ; on sait ainsi de laquelle elle part.
 */
const dragId = (column: SelectOption | null, section: SelectOption | null, rowId: string) =>
  `${column?.id ?? NO_GROUP}|${section?.id ?? NO_GROUP}|${rowId}`;
const parseDragId = (id: string) => {
  const [column, section, rowId] = id.split('|');
  return { column, section, rowId };
};
/** Clé de groupe → identifiant d'option (`null` : sans valeur). */
const optionIdOf = (key: string) => (key === NO_GROUP ? null : key);

/** Contenu d'une carte : titre puis propriétés visibles et renseignées. */
function CardContent({ row, group, sub }: { row: Row; group: Property; sub?: Property }) {
  const { db, view } = useDatabase();
  const t = useT();
  const title = titleProperty(db);
  const source = cardImageSource(view);
  const shown = db.properties.filter(
    (p) =>
      p.id !== title.id &&
      p.id !== group.id &&
      p.id !== sub?.id &&
      !view.hidden?.includes(p.id) &&
      hasValue(row, p),
  );
  return (
    <>
      {/* Automatique : sans image (couverture, fichier, contenu), pas de zone vide. */}
      {source !== 'none' && <CardCover row={row} view={view} hideEmpty={source === 'auto'} />}
      <div className="card-title">
        <RowIcon icon={row.icon} />
        {String(row.cells[title.id] ?? '') || (
          <span className="faint">{t('database.untitled')}</span>
        )}
      </div>
      {shown.length > 0 && (
        <div className="card-props">
          {shown.map((p) => (
            <Cell key={p.id} row={row} property={p} variant="compact" />
          ))}
        </div>
      )}
      <RowPreviewBadges preview={row.preview} />
    </>
  );
}

function hasValue(row: Row, property: Property) {
  if (property.type === 'formula' || property.type === 'rollup') return true;
  const v = row.cells[property.id];
  return (
    v !== null && v !== undefined && v !== '' && v !== false && !(Array.isArray(v) && !v.length)
  );
}

const Card = memo(function Card({
  row,
  group,
  sub,
  id,
}: {
  row: Row;
  group: Property;
  sub?: Property;
  id: string;
}) {
  const { openRow } = useDatabase();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
  });
  const gestures = rowOpener(openRow, row.id);
  return (
    <div
      ref={setNodeRef}
      className={`board-card${isDragging ? ' dragging' : ''}`}
      data-drag-id={id}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      {...attributes}
      {...listeners}
      {...gestures}
      // Le glisser au doigt (dnd-kit) d'abord, puis l'appui long, que le glisser annule.
      onTouchStart={(event) => {
        listeners?.onTouchStart?.(event);
        gestures.onTouchStart(event);
      }}
      onKeyDown={(event) => {
        // dnd-kit d'abord (Espace saisit et dépose la carte), puis Entrée ouvre la fiche ;
        // Ctrl / ⌘ + Entrée, dans un nouvel onglet, touche Menu, son menu (`rowOpener`).
        listeners?.onKeyDown?.(event);
        if (isDragging || event.target !== event.currentTarget) return;
        gestures.onKeyDown(event);
        if (event.key !== 'Enter' || event.defaultPrevented) return;
        event.preventDefault();
        openRow(row.id);
      }}
    >
      <CardContent row={row} group={group} sub={sub} />
    </div>
  );
});

/**
 * Hauteur estimée d'une carte : titre, une ligne par propriété renseignée, image ; chaque carte
 * est ensuite mesurée. Une bonne estimation garde la barre de défilement stable.
 */
const CARD_TITLE_HEIGHT = 42;
const CARD_PROPERTY_HEIGHT = 28;
const CARD_COVER_HEIGHT = 118;
/** Écart entre deux cartes (`gap` de `.board-cards`). */
const CARD_GAP = 8;

/**
 * Cartes d'une colonne (ou d'une case du kanban groupé), virtualisées dans la colonne qui défile
 * (ADR 0007 : base de 20 000 lignes) : seules les cartes visibles sont montées.
 *
 * - Glisser-déposer : le `SortableContext` connaît toutes les cartes, mais seules les cartes
 *   montées sont des cibles ; la colonne entière reste une cible (`useDroppable`). La carte saisie
 *   reste montée pendant le glisser, même hors de la vue (`rangeExtractor`).
 * - Clavier : flèches haut et bas, Début et Fin passent d'une carte à l'autre ; la colonne défile
 *   d'abord jusqu'à la carte (`scrollToIndex`), puis elle reçoit le focus.
 */
function CardList({
  dropRef,
  rows,
  ids,
  group,
  sub,
  children,
  footer,
}: {
  /** Cible de dépôt de la colonne (`useDroppable` du parent, qui affiche son survol). */
  dropRef: (el: HTMLElement | null) => void;
  rows: Row[];
  /** Identifiants glissables, dans l'ordre des lignes. */
  ids: string[];
  group: Property;
  sub?: Property;
  children: (row: Row, id: string) => ReactNode;
  footer: ReactNode;
}) {
  const { db, view } = useDatabase();
  const { active } = useDndContext();
  const scroller = useRef<HTMLDivElement | null>(null);
  const setRefs = useCallback(
    (el: HTMLDivElement | null) => {
      scroller.current = el;
      dropRef(el);
    },
    [dropRef],
  );
  const source = cardImageSource(view);
  // Image estimée : toujours en mode choisi ; en automatique, seulement si la ligne en porte une
  // (couverture, fichier). Une image trouvée dans le contenu agrandit ensuite la carte mesurée.
  const cover = (row: Row) =>
    source === 'none' ||
    (source === 'auto' && !cardImageInRow(db, view, row) && !cardCoverInRow(view, row))
      ? 0
      : CARD_COVER_HEIGHT;
  // Propriétés que `CardContent` peut afficher ; une carte n'en montre que les valeurs renseignées.
  const shown = useMemo(() => {
    const title = titleProperty(db);
    return db.properties.filter(
      (p) =>
        p.id !== title.id && p.id !== group.id && p.id !== sub?.id && !view.hidden?.includes(p.id),
    );
  }, [db, group.id, sub?.id, view.hidden]);
  const activeIndex = active ? ids.indexOf(String(active.id)) : -1;
  // Astuce React : `useVirtualizer` relit ses options à chaque rendu ; les fonctions passées
  // peuvent donc changer sans effet de bord (pas besoin de `useCallback`).
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: (index) =>
      CARD_TITLE_HEIGHT +
      cover(rows[index]) +
      CARD_PROPERTY_HEIGHT * shown.filter((p) => hasValue(rows[index], p)).length,
    // Mesures rangées par carte : un tri, un filtre ou un dépôt ne les mélange pas.
    getItemKey: (index) => ids[index] ?? index,
    gap: CARD_GAP,
    overscan: 6,
    rangeExtractor: (range: Range) => {
      const indexes = defaultRangeExtractor(range);
      if (activeIndex >= 0 && !indexes.includes(activeIndex)) {
        indexes.push(activeIndex);
        indexes.sort((a, b) => a - b);
      }
      return indexes;
    },
  });

  const focusCard = (index: number) => {
    virtualizer.scrollToIndex(index, { align: 'auto' });
    // La carte n'est peut-être pas encore montée : on attend le rendu qui suit le défilement.
    const tryFocus = (attempt: number) => {
      const slot = scroller.current?.querySelector(`.board-card-slot[data-index="${index}"]`);
      const card = slot?.firstElementChild;
      if (card instanceof HTMLElement) card.focus({ preventScroll: true });
      else if (attempt < 5) requestAnimationFrame(() => tryFocus(attempt + 1));
    };
    requestAnimationFrame(() => tryFocus(0));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // Pendant un glisser au clavier, les flèches déplacent la carte (dnd-kit).
    if (active || event.altKey || event.ctrlKey || event.metaKey) return;
    const card = event.target as HTMLElement;
    const slot = card.parentElement;
    if (!card.classList.contains('board-card') || !slot?.classList.contains('board-card-slot'))
      return;
    const index = Number(slot.dataset.index);
    const last = rows.length - 1;
    const target =
      event.key === 'ArrowDown'
        ? Math.min(index + 1, last)
        : event.key === 'ArrowUp'
          ? Math.max(index - 1, 0)
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : -1;
    if (target < 0) return;
    event.preventDefault();
    if (target !== index) focusCard(target);
  };

  const items = virtualizer.getVirtualItems();
  return (
    <SortableContext items={ids} strategy={verticalListSortingStrategy}>
      <div ref={setRefs} className="board-cards" onKeyDown={onKeyDown}>
        {rows.length > 0 && (
          <div className="board-cards-virtual" style={{ height: virtualizer.getTotalSize() }}>
            {items.map((item) => (
              <div
                key={item.key}
                ref={virtualizer.measureElement}
                data-index={item.index}
                className="board-card-slot"
                style={{ transform: `translateY(${item.start}px)` }}
              >
                {children(rows[item.index], ids[item.index])}
              </div>
            ))}
          </div>
        )}
        {footer}
      </div>
    </SortableContext>
  );
}

function ColumnMenu({
  property,
  option,
  anchor,
  onClose,
}: {
  property: Property;
  option: SelectOption;
  anchor: HTMLElement | null;
  onClose: () => void;
}) {
  const { change } = useDatabase();
  const t = useT();
  return (
    <Popover anchor={anchor} onClose={onClose} className="padded column-menu">
      <input
        className="input"
        autoFocus
        defaultValue={option.name}
        onBlur={(e) =>
          e.target.value.trim() &&
          change((d) => updateOption(d, property.id, option.id, { name: e.target.value.trim() }))
        }
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
      <div className="color-swatches">
        {TAG_COLORS.map((c) => (
          <button
            key={c}
            className={`swatch-dot big${c === option.color ? ' active' : ''}`}
            style={{ ['--hue' as string]: `var(--hue-${c})` }}
            aria-label={t(`database.colors.${c}`)}
            onClick={() => change((d) => updateOption(d, property.id, option.id, { color: c }))}
          />
        ))}
      </div>
      <label className="date-option">
        <input
          type="checkbox"
          checked={!!option.done}
          onChange={(e) =>
            change((d) => updateOption(d, property.id, option.id, { done: e.target.checked }))
          }
        />
        {t('database.board.doneColumn')}
      </label>
      <div className="row">
        <button
          className="btn small"
          onClick={() => change((d) => moveOption(d, property.id, option.id, -1))}
        >
          {t('database.board.left')}
        </button>
        <button
          className="btn small"
          onClick={() => change((d) => moveOption(d, property.id, option.id, 1))}
        >
          {t('database.board.right')}
        </button>
        <span className="spacer" />
        <button
          className="btn small danger"
          onClick={async () => {
            const ok = await askConfirm({
              title: t('database.board.deleteColumnTitle', { name: option.name }),
              message: t('database.board.deleteColumnMessage', {
                column: noValueLabel(property),
              }),
              confirmLabel: t('database.delete'),
              danger: true,
            });
            if (ok) {
              change((d) => deleteOption(d, property.id, option.id));
              onClose();
            }
          }}
        >
          {t('database.delete')}
        </button>
      </div>
    </Popover>
  );
}

/** Crée une carte avec les valeurs de sa colonne (et de sa section) puis ouvre sa fiche. */
function useAddCard(cells: Record<string, CellValue>) {
  const { change, openRow } = useDatabase();
  return () => {
    let id = '';
    change((d) => {
      const [next, row] = addRow(d, cells);
      id = row.id;
      return next;
    });
    openRow(id);
  };
}

/** En-tête d'une colonne : option, nombre de cartes, réglages et ajout. */
function ColumnHeader({
  property,
  option,
  count,
  onAdd,
}: {
  property: Property;
  option: SelectOption | null;
  count: number;
  onAdd: () => void;
}) {
  const t = useT();
  const menu = useAnchor();
  return (
    <>
      <header>
        {option ? <Tag option={option} /> : <span className="tag">{noValueLabel(property)}</span>}
        {option?.done && <CheckCircle2 size={13} className="faint" />}
        <span className="column-count">{count}</span>
        <span className="spacer" />
        {option && hasOptions(property) && (
          <button
            className="icon-btn small"
            title={t('database.board.columnSettings')}
            onClick={menu.toggle}
          >
            <MoreHorizontal size={14} />
          </button>
        )}
        <button className="icon-btn small" title={t('database.board.addCard')} onClick={onAdd}>
          <Plus size={14} />
        </button>
      </header>
      {option && hasOptions(property) && menu.anchor && (
        <ColumnMenu property={property} option={option} anchor={menu.anchor} onClose={menu.close} />
      )}
    </>
  );
}

function Column({
  property,
  option,
  rows,
}: {
  property: Property;
  option: SelectOption | null;
  rows: Row[];
}) {
  const t = useT();
  const { setNodeRef, isOver } = useDroppable({ id: columnId(option) });
  const add = useAddCard({ [property.id]: groupValue(property, option?.id ?? null) });
  const ids = useMemo(() => rows.map((r) => dragId(option, null, r.id)), [rows, option]);

  return (
    <section
      className={`board-column${isOver ? ' over' : ''}`}
      data-color={option?.color ?? 'gray'}
    >
      <ColumnHeader property={property} option={option} count={rows.length} onAdd={add} />
      <CardList
        dropRef={setNodeRef}
        rows={rows}
        ids={ids}
        group={property}
        footer={
          <button className="add-card" onClick={add}>
            <Plus size={13} /> {t('database.board.newCard')}
          </button>
        }
      >
        {(row, id) => <Card id={id} row={row} group={property} />}
      </CardList>
    </section>
  );
}

// --- Kanban groupé (#301) ----------------------------------------------------------------

/** Case d'une colonne dans une section : cartes déplaçables et « Nouvelle page ». */
function BoardCell({
  group,
  sub,
  column,
  section,
  rows,
}: {
  group: Property;
  sub: Property;
  column: SelectOption | null;
  section: SelectOption | null;
  rows: Row[];
}) {
  const t = useT();
  const { setNodeRef, isOver } = useDroppable({ id: cellId(column, section) });
  const add = useAddCard({
    [group.id]: groupValue(group, column?.id ?? null),
    [sub.id]: groupValue(sub, section?.id ?? null),
  });
  const ids = useMemo(
    () => rows.map((r) => dragId(column, section, r.id)),
    [rows, column, section],
  );
  return (
    <div
      className={`board-column board-cell${isOver ? ' over' : ''}`}
      data-color={column?.color ?? 'gray'}
    >
      <CardList
        dropRef={setNodeRef}
        rows={rows}
        ids={ids}
        group={group}
        sub={sub}
        footer={
          <button className="add-card" onClick={add}>
            <Plus size={13} /> {t('database.board.newCard')}
          </button>
        }
      >
        {(row, id) => <Card id={id} row={row} group={group} sub={sub} />}
      </CardList>
    </div>
  );
}

/**
 * Le kanban, qui défile en largeur, et sa barre horizontale relais, collée au bas de la zone
 * visible (`HScrollRelay`) : sa barre native est sous la colonne la plus haute, et sous toutes les
 * sections d'un kanban groupé, hors de l'écran tant que l'on n'y est pas descendu.
 */
function BoardFrame({ grouped = false, children }: { grouped?: boolean; children: ReactNode }) {
  const { scrollRef, barRef, width } = useStickyScrollbar<HTMLDivElement, HTMLDivElement>();
  return (
    <div className="board-frame">
      <div ref={scrollRef} className={`board hscroll-relayed${grouped ? ' grouped' : ''}`}>
        {children}
      </div>
      <HScrollRelay barRef={barRef} width={width} />
    </div>
  );
}

function GroupedBoard({
  group,
  sub,
  columns,
  sections,
  onAddColumn,
}: {
  group: Property;
  sub: Property;
  columns: BoardColumns;
  sections: BoardSection[];
  onAddColumn: () => void;
}) {
  const { view } = useDatabase();
  const collapsed = new Set(view.collapsed ?? []);
  return (
    <BoardFrame grouped>
      <div className="board-row board-heads">
        {columns.map((c) => (
          <HeadColumn
            key={columnId(c.option)}
            property={group}
            option={c.option}
            count={c.rows.length}
          />
        ))}
        {hasOptions(group) && <AddColumnButton onClick={onAddColumn} />}
      </div>
      {sections.map((section) => {
        const open = !collapsed.has(section.option?.id ?? NO_GROUP);
        return (
          <section key={section.option?.id ?? NO_GROUP} className="board-section">
            <GroupToggle
              property={sub}
              option={section.option}
              count={section.count}
              open={open}
              className="board-section-head"
            />
            {open && (
              <div className="board-row">
                {columns.map((c, i) => (
                  <BoardCell
                    key={columnId(c.option)}
                    group={group}
                    sub={sub}
                    column={c.option}
                    section={section.option}
                    rows={section.cells[i]}
                  />
                ))}
              </div>
            )}
          </section>
        );
      })}
    </BoardFrame>
  );
}

/** En-tête d'une colonne du kanban groupé, au-dessus des sections. */
function HeadColumn({
  property,
  option,
  count,
}: {
  property: Property;
  option: SelectOption | null;
  count: number;
}) {
  const add = useAddCard({ [property.id]: groupValue(property, option?.id ?? null) });
  return (
    <section className="board-column board-head" data-color={option?.color ?? 'gray'}>
      <ColumnHeader property={property} option={option} count={count} onAdd={add} />
    </section>
  );
}

function AddColumnButton({ onClick }: { onClick: () => void }) {
  const t = useT();
  return (
    <button className="add-column" onClick={onClick}>
      <Plus size={14} /> {t('database.board.addColumn')}
    </button>
  );
}

/** Colonne (et section) d'une cible de dépôt : carte, colonne ou case du kanban groupé. */
function placeOf(id: string): { column: string; section: string } {
  if (id.startsWith('col:')) return { column: id.slice(4), section: NO_GROUP };
  if (id.startsWith('cell:')) {
    const [, column, section] = id.split(':');
    return { column, section };
  }
  const { column, section } = parseDragId(id);
  return { column, section };
}

/**
 * Glisser au clavier : gauche et droite visent la colonne voisine (la case voisine dans le kanban
 * groupé), à la même hauteur ; haut et bas gardent le comportement de dnd-kit dans la colonne.
 * `sortableKeyboardCoordinates` visait la carte la plus proche parmi toutes les autres colonnes :
 * passé le milieu du tableau, le capteur faisait défiler au lieu de déplacer, et la carte sautait
 * deux colonnes ou restait sur place. Les colonnes sont lues dans les cibles de dnd-kit, rangées
 * de gauche à droite.
 */
const boardKeyboardCoordinates: KeyboardCoordinateGetter = (event, args) => {
  const step = event.code === 'ArrowRight' ? 1 : event.code === 'ArrowLeft' ? -1 : 0;
  if (!step) return sortableKeyboardCoordinates(event, args);
  event.preventDefault();
  const { active, over, collisionRect, droppableRects, droppableContainers } = args.context;
  if (!active || !collisionRect) return undefined;
  const here = placeOf(String(over?.id ?? active.id));
  const ids = droppableContainers.getEnabled().map((c) => String(c.id));
  // Kanban groupé : les cases de la même section ; sinon, les colonnes.
  const cells = ids.filter((id) => id.startsWith('cell:') && placeOf(id).section === here.section);
  const targets = (cells.length ? cells : ids.filter((id) => id.startsWith('col:')))
    .map((id) => ({ id, rect: droppableRects.get(id) }))
    .filter((t): t is { id: string; rect: NonNullable<typeof t.rect> } => !!t.rect)
    .sort((a, b) => a.rect.left - b.rect.left);
  const index = targets.findIndex((t) => placeOf(t.id).column === here.column);
  const rect = targets[index + step]?.rect;
  if (index < 0 || !rect) return undefined;
  // Même hauteur, sans sortir de la colonne visée.
  const bottom = Math.max(rect.top, rect.top + rect.height - collisionRect.height);
  return { x: rect.left, y: Math.min(Math.max(collisionRect.top, rect.top), bottom) };
};

export function BoardView() {
  const { db, view, rows, change } = useDatabase();
  const t = useT();
  const [activeId, setActiveId] = useState<string | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
    // Défilement du tableau pendant le glisser : immédiat avec « réduire les animations ».
    useSensor(KeyboardSensor, {
      coordinateGetter: boardKeyboardCoordinates,
      scrollBehavior: scrollBehavior(),
      // Espace saisit la carte (Entrée aussi par défaut) : Entrée reste libre pour ouvrir la fiche.
      keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Enter'] },
    }),
  );
  // Carte à refocaliser après un glisser au clavier : déposée ailleurs, elle change de
  // colonne (et d'identifiant), et dnd-kit rendait le focus à la mauvaise carte.
  const [refocus, setRefocus] = useState<string | null>(null);
  useEffect(() => {
    if (!refocus) return;
    let frame = 0;
    let attempts = 0;
    const tryFocus = () => {
      const card = document.querySelector<HTMLElement>(
        `.board-card[data-drag-id="${window.CSS.escape(refocus)}"]`,
      );
      if (card) {
        card.focus();
        setRefocus(null);
      } else if (attempts++ < 10) frame = requestAnimationFrame(tryFocus);
      else setRefocus(null);
    };
    frame = requestAnimationFrame(tryFocus);
    return () => cancelAnimationFrame(frame);
  }, [refocus]);
  // Propriétés proposées pour les colonnes : sélections d'abord, puis tout ce qui se groupe.
  const selects = [
    ...db.properties.filter((p) => p.type === 'select'),
    ...db.properties.filter((p) => p.type !== 'select' && p.type !== 'title' && isGroupable(p)),
  ];
  const group = groupProperty(db, view);
  const sub = db.properties.find(
    (p) => p.id === view.subGroupBy && p.id !== group?.id && isGroupable(p),
  );
  const hideEmpty = !!view.hideEmptyGroups;
  // Colonnes : « Sans … » seulement s'il a des cartes ; les autres aussi si les groupes vides
  // sont masqués (réglages de la vue). Mêmes groupes que les cartes et le tableau (`groups.ts`).
  const columns = useMemo(
    () => (group ? shownGroups(db, rows, group, hideEmpty) : []),
    [db, rows, group, hideEmpty],
  );
  const sections = useMemo(
    () => (sub ? boardSections(db, columns, sub, hideEmpty) : []),
    [db, columns, sub, hideEmpty],
  );

  if (!group) {
    return (
      <div className="view-empty">
        <Illustration kind="board" size={96} />
        <p>{t('database.board.emptyHint')}</p>
        {selects.length ? (
          <div className="row">
            {selects.map((p) => (
              <button
                key={p.id}
                className="btn"
                onClick={() => change((d) => updateView(d, view.id, { groupBy: p.id }))}
              >
                {t('database.toolbar.groupBy', { name: p.name })}
              </button>
            ))}
          </div>
        ) : (
          <button
            className="btn primary"
            onClick={() =>
              change((d) => {
                let [next, status] = addProperty(d, 'select', t('database.defaults.status'));
                next = updateProperty(next, status.id, { options: statusOptions() });
                return updateView(next, view.id, { groupBy: status.id });
              })
            }
          >
            {t('database.board.createStatus')}
          </button>
        )}
      </div>
    );
  }

  const activeRow = activeId ? rows.find((r) => r.id === parseDragId(activeId).rowId) : undefined;

  const fromKeyboard = (event: DragEndEvent | DragCancelEvent) =>
    event.activatorEvent instanceof KeyboardEvent;

  const onDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveId(null);
    if (fromKeyboard(event)) setRefocus(String(active.id));
    if (!over || active.id === over.id) return;
    const from = parseDragId(String(active.id));
    const row = rows.find((r) => r.id === from.rowId);
    if (!row) return;
    const overId = String(over.id);
    // Cible : une colonne, une case (colonne × section) ou la carte survolée.
    let col: string | undefined;
    let sec: string | undefined;
    let overRowId: string | undefined;
    if (overId.startsWith('col:')) col = overId.slice(4);
    else if (overId.startsWith('cell:')) [, col, sec] = overId.split(':');
    else {
      const target = parseDragId(overId);
      [col, overRowId] = [target.column, target.rowId];
      if (sub) sec = target.section;
    }
    const c = columns.findIndex((x) => (x.option?.id ?? NO_GROUP) === col);
    if (c < 0 || col === undefined) return;
    const s =
      sec === undefined ? -1 : sections.findIndex((x) => (x.option?.id ?? NO_GROUP) === sec);
    const target = sub && s >= 0 ? sections[s].cells[c] : columns[c].rows;
    let beforeId: string | null = null;
    if (overRowId) {
      const index = target.findIndex((r) => r.id === overRowId);
      const at = target.findIndex((r) => r.id === row.id);
      // Dans la même case, descendre une carte la place après la carte survolée.
      beforeId = at >= 0 && at < index ? (target[index + 1]?.id ?? null) : overRowId;
    } else if (target.length) {
      // Déposée sur la case : après sa dernière carte.
      const last = rows.indexOf(target[target.length - 1]);
      beforeId = rows[last + 1]?.id ?? null;
    }
    if (beforeId === row.id) beforeId = null;
    // Valeurs : celle du groupe rejoint (une étiquette remplace celle du groupe quitté).
    const cells = [
      {
        propertyId: group.id,
        value: movedValue(group, row.cells[group.id], optionIdOf(from.column), optionIdOf(col)),
      },
    ];
    if (sub && sec !== undefined)
      cells.push({
        propertyId: sub.id,
        value: movedValue(sub, row.cells[sub.id], optionIdOf(from.section), optionIdOf(sec)),
      });
    change((d) => moveRow(d, row.id, beforeId, cells));
    if (fromKeyboard(event))
      setRefocus(`${col}|${sub ? (sec ?? from.section) : NO_GROUP}|${row.id}`);
  };

  // Une colonne de plus : seulement pour une sélection ou des étiquettes (vraies options).
  const addColumn = () =>
    change(
      (d) =>
        addOption(
          d,
          group.id,
          t('database.defaults.columnNumber', {
            n: String((group.options?.length ?? 0) + 1),
          }),
        )[0],
    );

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={({ active }) => {
        // Le menu d'un appui long ne s'ouvre pas sous la carte que l'on déplace.
        cancelLongPress();
        setActiveId(String(active.id));
      }}
      onDragCancel={(event) => {
        setActiveId(null);
        if (fromKeyboard(event)) setRefocus(String(event.active.id));
      }}
      // Le focus est rendu par `refocus` : la carte déposée a changé d'identifiant.
      accessibility={{ restoreFocus: false }}
      onDragEnd={onDragEnd}
    >
      {sub ? (
        <GroupedBoard
          group={group}
          sub={sub}
          columns={columns}
          sections={sections}
          onAddColumn={addColumn}
        />
      ) : (
        <BoardFrame>
          {columns.map((c) => (
            <Column key={columnId(c.option)} property={group} option={c.option} rows={c.rows} />
          ))}
          {hasOptions(group) && <AddColumnButton onClick={addColumn} />}
        </BoardFrame>
      )}
      <DragOverlay>
        {activeRow && (
          <div className="board-card overlay-card">
            <CardContent row={activeRow} group={group} sub={sub} />
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}
