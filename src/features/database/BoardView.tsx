import {
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { CheckCircle2, ChevronRight, MoreHorizontal, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Popover, useAnchor } from '@/components/Popover';
import { Cell } from './Cell';
import { CardCover } from './CardCover';
import { cardImageSource } from './cardImage';
import { useDatabase } from './context';
import { boardSections, type BoardColumns, type BoardSection } from './board';
import { groupsOf, groupValue, hasOptions, isGroupable, movedValue } from './groups';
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
import { titleProperty } from './values';
import { askConfirm } from '@/bestiaire/confirm';
import { t as translate, useT } from '@/i18n';
import { Illustration } from '@/components/Illustration';

/** En-tête de la colonne des cartes sans option : « Sans statut ». */
const noValueLabel = (property: Property) =>
  translate('database.board.noValue', { name: property.name.toLowerCase() });

const NONE = 'none';
const columnId = (option: SelectOption | null) => `col:${option?.id ?? NONE}`;
/** Case du kanban groupé : une colonne dans une section (#301). */
const cellId = (column: SelectOption | null, section: SelectOption | null) =>
  `cell:${column?.id ?? NONE}:${section?.id ?? NONE}`;
/**
 * Identifiant glissable d'une carte : colonne, section et ligne. Une carte à plusieurs étiquettes
 * est dans plusieurs colonnes ; on sait ainsi de laquelle elle part.
 */
const dragId = (column: SelectOption | null, section: SelectOption | null, rowId: string) =>
  `${column?.id ?? NONE}|${section?.id ?? NONE}|${rowId}`;
const parseDragId = (id: string) => {
  const [column, section, rowId] = id.split('|');
  return { column, section, rowId };
};
/** Clé de groupe → identifiant d'option (`null` : sans valeur). */
const optionIdOf = (key: string) => (key === NONE ? null : key);

/** Contenu d'une carte : titre puis propriétés visibles et renseignées. */
function CardContent({ row, group, sub }: { row: Row; group: Property; sub?: Property }) {
  const { db, view } = useDatabase();
  const t = useT();
  const title = titleProperty(db);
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
      {cardImageSource(view) !== 'none' && <CardCover row={row} view={view} />}
      <div className="card-title">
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
  if (property.type === 'formula') return true;
  const v = row.cells[property.id];
  return (
    v !== null && v !== undefined && v !== '' && v !== false && !(Array.isArray(v) && !v.length)
  );
}

function Card({ row, group, sub, id }: { row: Row; group: Property; sub?: Property; id: string }) {
  const { openRow } = useDatabase();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
  });
  return (
    <div
      ref={setNodeRef}
      className={`board-card${isDragging ? ' dragging' : ''}`}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      {...attributes}
      {...listeners}
      onClick={() => openRow(row.id)}
    >
      <CardContent row={row} group={group} sub={sub} />
    </div>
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

  return (
    <section
      className={`board-column${isOver ? ' over' : ''}`}
      data-color={option?.color ?? 'gray'}
    >
      <ColumnHeader property={property} option={option} count={rows.length} onAdd={add} />
      <SortableContext
        items={rows.map((r) => dragId(option, null, r.id))}
        strategy={verticalListSortingStrategy}
      >
        <div ref={setNodeRef} className="board-cards">
          {rows.map((row) => (
            <Card key={row.id} id={dragId(option, null, row.id)} row={row} group={property} />
          ))}
          <button className="add-card" onClick={add}>
            <Plus size={13} /> {t('database.board.newCard')}
          </button>
        </div>
      </SortableContext>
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
  return (
    <div
      className={`board-column board-cell${isOver ? ' over' : ''}`}
      data-color={column?.color ?? 'gray'}
    >
      <SortableContext
        items={rows.map((r) => dragId(column, section, r.id))}
        strategy={verticalListSortingStrategy}
      >
        <div ref={setNodeRef} className="board-cards">
          {rows.map((row) => (
            <Card
              key={row.id}
              id={dragId(column, section, row.id)}
              row={row}
              group={group}
              sub={sub}
            />
          ))}
          <button className="add-card" onClick={add}>
            <Plus size={13} /> {t('database.board.newCard')}
          </button>
        </div>
      </SortableContext>
    </div>
  );
}

/** Titre repliable d'une section : option du groupe et nombre de cartes. */
function SectionHeader({
  sub,
  section,
  count,
  open,
}: {
  sub: Property;
  section: SelectOption | null;
  count: number;
  open: boolean;
}) {
  const { view, change } = useDatabase();
  const key = section?.id ?? NONE;
  const toggle = () =>
    change((d) => {
      const current = new Set(view.collapsed ?? []);
      if (current.has(key)) current.delete(key);
      else current.add(key);
      return updateView(d, view.id, { collapsed: [...current] });
    });
  return (
    <button className="card-group board-section-head" aria-expanded={open} onClick={toggle}>
      <ChevronRight size={14} className={open ? 'open' : ''} aria-hidden />
      {section ? <Tag option={section} /> : <span className="faint">{noValueLabel(sub)}</span>}
      <span className="faint">{count}</span>
    </button>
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
    <div className="board grouped">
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
        const open = !collapsed.has(section.option?.id ?? NONE);
        return (
          <section key={section.option?.id ?? NONE} className="board-section">
            <SectionHeader sub={sub} section={section.option} count={section.count} open={open} />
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
    </div>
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

export function BoardView() {
  const { db, view, rows, change } = useDatabase();
  const t = useT();
  const [activeId, setActiveId] = useState<string | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  // Propriétés proposées pour les colonnes : sélections d'abord, puis tout ce qui se groupe.
  const selects = [
    ...db.properties.filter((p) => p.type === 'select'),
    ...db.properties.filter((p) => p.type !== 'select' && p.type !== 'title' && isGroupable(p)),
  ];
  const group = db.properties.find((p) => p.id === view.groupBy && isGroupable(p));
  const sub = db.properties.find(
    (p) => p.id === view.subGroupBy && p.id !== group?.id && isGroupable(p),
  );
  const hideEmpty = !!view.hideEmptyGroups;
  // Colonnes : « Sans … » seulement s'il a des cartes ; les autres aussi si les groupes vides
  // sont masqués (#voir réglages de la vue).
  const columns = useMemo(
    () =>
      group
        ? groupsOf(db, rows, group).filter((c, i) => c.rows.length > 0 || (i > 0 && !hideEmpty))
        : [],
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

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setActiveId(null);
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
    const c = columns.findIndex((x) => (x.option?.id ?? NONE) === col);
    if (c < 0 || col === undefined) return;
    const s = sec === undefined ? -1 : sections.findIndex((x) => (x.option?.id ?? NONE) === sec);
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
      onDragStart={({ active }) => setActiveId(String(active.id))}
      onDragCancel={() => setActiveId(null)}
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
        <div className="board">
          {columns.map((c) => (
            <Column key={columnId(c.option)} property={group} option={c.option} rows={c.rows} />
          ))}
          {hasOptions(group) && <AddColumnButton onClick={addColumn} />}
        </div>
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
