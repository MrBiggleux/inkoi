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
import { CheckCircle2, MoreHorizontal, Plus } from 'lucide-react';
import { useState } from 'react';
import { Popover, useAnchor } from '@/components/Popover';
import { Cell } from './Cell';
import { CardCover } from './CardCover';
import { cardImageSource } from './cardImage';
import { useDatabase } from './context';
import { RowPreviewBadges } from './RowPreviewBadges';
import type { Property, Row, SelectOption } from './model';
import { TAG_COLORS } from './model';
import { Tag } from './OptionPicker';
import {
  addOption,
  addProperty,
  addRow,
  deleteOption,
  groupRows,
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

/** Contenu d'une carte : titre puis propriétés visibles et renseignées. */
function CardContent({ row, group }: { row: Row; group: Property }) {
  const { db, view } = useDatabase();
  const t = useT();
  const title = titleProperty(db);
  const shown = db.properties.filter(
    (p) =>
      p.id !== title.id && p.id !== group.id && !view.hidden?.includes(p.id) && hasValue(row, p),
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

function Card({ row, group }: { row: Row; group: Property }) {
  const { openRow } = useDatabase();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: row.id,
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
      <CardContent row={row} group={group} />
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

function Column({
  property,
  option,
  rows,
}: {
  property: Property;
  option: SelectOption | null;
  rows: Row[];
}) {
  const { change, openRow } = useDatabase();
  const t = useT();
  const { setNodeRef, isOver } = useDroppable({ id: columnId(option) });
  const menu = useAnchor();

  const add = () => {
    let id = '';
    change((d) => {
      const [next, row] = addRow(d, { [property.id]: option?.id ?? null });
      id = row.id;
      return next;
    });
    openRow(id);
  };

  return (
    <section
      className={`board-column${isOver ? ' over' : ''}`}
      data-color={option?.color ?? 'gray'}
    >
      <header>
        {option ? <Tag option={option} /> : <span className="tag">{noValueLabel(property)}</span>}
        {option?.done && <CheckCircle2 size={13} className="faint" />}
        <span className="column-count">{rows.length}</span>
        <span className="spacer" />
        {option && (
          <button
            className="icon-btn small"
            title={t('database.board.columnSettings')}
            onClick={menu.toggle}
          >
            <MoreHorizontal size={14} />
          </button>
        )}
        <button className="icon-btn small" title={t('database.board.addCard')} onClick={add}>
          <Plus size={14} />
        </button>
      </header>
      {option && menu.anchor && (
        <ColumnMenu property={property} option={option} anchor={menu.anchor} onClose={menu.close} />
      )}
      <SortableContext items={rows.map((r) => r.id)} strategy={verticalListSortingStrategy}>
        <div ref={setNodeRef} className="board-cards">
          {rows.map((row) => (
            <Card key={row.id} row={row} group={property} />
          ))}
          <button className="add-card" onClick={add}>
            <Plus size={13} /> {t('database.board.newCard')}
          </button>
        </div>
      </SortableContext>
    </section>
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
  const selects = db.properties.filter((p) => p.type === 'select');
  const group = db.properties.find((p) => p.id === view.groupBy && p.type === 'select');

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

  const columns = groupRows(rows, group).filter((c, i) => i > 0 || c.rows.length > 0);
  const activeRow = rows.find((r) => r.id === activeId);

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setActiveId(null);
    if (!over || active.id === over.id) return;
    const overId = String(over.id);
    const target = overId.startsWith('col:')
      ? columns.find((c) => columnId(c.option) === overId)
      : columns.find((c) => c.rows.some((r) => r.id === overId));
    if (!target) return;
    let beforeId: string | null = null;
    if (!overId.startsWith('col:')) {
      const index = target.rows.findIndex((r) => r.id === overId);
      const from = target.rows.findIndex((r) => r.id === active.id);
      // Dans la même colonne, descendre une carte la place après la carte survolée.
      beforeId = from >= 0 && from < index ? (target.rows[index + 1]?.id ?? null) : overId;
    }
    change((d) =>
      moveRow(d, String(active.id), beforeId, {
        propertyId: group.id,
        value: target.option?.id ?? null,
      }),
    );
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={({ active }) => setActiveId(String(active.id))}
      onDragCancel={() => setActiveId(null)}
      onDragEnd={onDragEnd}
    >
      <div className="board">
        {columns.map((c) => (
          <Column key={columnId(c.option)} property={group} option={c.option} rows={c.rows} />
        ))}
        <button
          className="add-column"
          onClick={() =>
            change(
              (d) =>
                addOption(
                  d,
                  group.id,
                  t('database.defaults.columnNumber', {
                    n: String((group.options?.length ?? 0) + 1),
                  }),
                )[0],
            )
          }
        >
          <Plus size={14} /> {t('database.board.addColumn')}
        </button>
      </div>
      <DragOverlay>
        {activeRow && (
          <div className="board-card overlay-card">
            <CardContent row={activeRow} group={group} />
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}
