import {
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type KeyboardCoordinateGetter,
} from '@dnd-kit/core';
import { Clock } from 'lucide-react';
import { memo, useCallback, useMemo, useState } from 'react';
import type { ProjectItem } from '@bestiaire/connectors';
import { isMenuKey, openMenu, openMenuFrom } from '@/bestiaire/contextMenu';
import { useT } from '@/i18n';
import { scrollBehavior } from '@/lib/motion';
import { LabelChip } from './IssueBits';
import { ColumnDot, ItemIcon } from './ProjectItemBits';
import { itemLabel, itemMenu, openItem } from './projectItemActions';
import type { ProjectColumn } from './projectsModel';

/** Identifiant dnd-kit de la colonne « sans valeur ». */
const NONE = '__none__';
const columnKey = (id: string | null) => id ?? NONE;

/**
 * Au clavier, ← et → amènent la carte prise au centre de la colonne voisine (les colonnes sont
 * les zones de dépôt), au lieu du petit pas par défaut de dnd-kit.
 */
const columnCoordinates: KeyboardCoordinateGetter = (
  event,
  { context: { droppableRects, collisionRect } },
) => {
  if (!collisionRect || (event.code !== 'ArrowRight' && event.code !== 'ArrowLeft')) return;
  const rects = [...droppableRects.values()].sort((a, b) => a.left - b.left);
  const x = collisionRect.left + collisionRect.width / 2;
  const current = rects.findIndex((r) => x >= r.left && x <= r.left + r.width);
  const next = rects[current + (event.code === 'ArrowRight' ? 1 : -1)];
  if (current < 0 || !next) return;
  event.preventDefault();
  return { x: next.left + (next.width - collisionRect.width) / 2, y: collisionRect.top };
};

/** Contenu d'une carte (aussi dessiné sous le pointeur pendant le glisser). */
function CardContent({ item, pending }: { item: ProjectItem; pending: boolean }) {
  const t = useT();
  return (
    <>
      <span className="gh-card-head">
        <ItemIcon item={item} />
        <span className="gh-project-card-title">
          {item.kind === 'redacted' ? t('github.projects.redacted') : item.title}
        </span>
      </span>
      <span className="gh-card-meta">
        {item.repository && item.number !== null && (
          <span className="faint">
            {item.repository}#{item.number}
          </span>
        )}
        {item.kind === 'draft-issue' && <span className="faint">{t('github.projects.draft')}</span>}
        {item.iteration && <span className="gh-project-chip">{item.iteration}</span>}
        {item.labels.slice(0, 3).map((l) => (
          <LabelChip key={l.name} label={l} />
        ))}
        {item.assignees.length > 0 && (
          <span className="faint">{item.assignees.map((a) => `@${a.login}`).join(', ')}</span>
        )}
        {pending && (
          <span className="gh-pending">
            <Clock size={12} aria-hidden /> {t('github.issues.pending')}
          </span>
        )}
      </span>
    </>
  );
}

interface CardProps {
  item: ProjectItem;
  column: string | null;
  pending: boolean;
  onMenu: (item: ProjectItem, column: string | null, target: HTMLElement | MouseEvent) => void;
  onOpen: (item: ProjectItem) => void;
}

/**
 * Une carte, glissable à la souris, au doigt et au clavier (Espace pour la prendre, flèches,
 * Espace pour la poser). Astuce React : en `memo` avec des fonctions créées par `useCallback`,
 * seule la carte qui change se redessine quand on en déplace une autre.
 */
const Card = memo(function Card({ item, column, pending, onMenu, onOpen }: CardProps) {
  const t = useT();
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: item.id,
    data: { column },
  });
  return (
    <div
      ref={setNodeRef}
      className={`gh-project-card${isDragging ? ' dragging' : ''}${pending ? ' pending' : ''}`}
      {...attributes}
      {...listeners}
      aria-label={itemLabel(item, t)}
      aria-roledescription={t('github.projects.card')}
      onDoubleClick={() => onOpen(item)}
      onContextMenu={(e) => {
        e.preventDefault();
        onMenu(item, column, e.nativeEvent);
      }}
      onKeyDown={(e) => {
        if (isMenuKey(e)) {
          e.preventDefault();
          onMenu(item, column, e.currentTarget);
        } else if (e.key === 'Enter') {
          e.preventDefault();
          onOpen(item);
        } else listeners?.onKeyDown?.(e);
      }}
    >
      <CardContent item={item} pending={pending} />
    </div>
  );
});

function Column({
  column,
  title,
  children,
}: {
  column: ProjectColumn;
  title: string;
  children: React.ReactNode;
}) {
  const t = useT();
  const { setNodeRef, isOver } = useDroppable({ id: columnKey(column.id) });
  return (
    <section
      ref={setNodeRef}
      className={`gh-project-column${isOver ? ' over' : ''}`}
      aria-label={t('github.projects.columnLabel', { name: title, count: column.items.length })}
    >
      <header className="gh-project-column-head">
        <ColumnDot column={column} />
        <span className="gh-project-column-name">{title}</span>
        <span className="faint">{column.items.length}</span>
      </header>
      <div className="gh-project-column-body">{children}</div>
    </section>
  );
}

/**
 * Vue Kanban d'un projet : une colonne par option (ou itération) du champ choisi. Une carte se
 * glisse d'une colonne à l'autre (dnd-kit, souris, doigt, clavier) ou se déplace par son menu
 * (clic droit, touche Menu ou Maj+F10).
 */
export function ProjectKanban({
  columns,
  fieldName,
  pending,
  account,
  onMove,
}: {
  columns: ProjectColumn[];
  fieldName: string;
  pending: ReadonlySet<string>;
  account: string | null;
  onMove: (itemId: string, value: string | null) => void;
}) {
  const t = useT();
  const [active, setActive] = useState<string | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
    // Entrée ouvre la carte : seule Espace prend et pose.
    useSensor(KeyboardSensor, {
      keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space'] },
      coordinateGetter: columnCoordinates,
      scrollBehavior: scrollBehavior(),
    }),
  );
  const byId = useMemo(() => {
    const map = new Map<string, { item: ProjectItem; column: string | null }>();
    for (const c of columns) for (const item of c.items) map.set(item.id, { item, column: c.id });
    return map;
  }, [columns]);
  const titleOf = useCallback(
    (column: ProjectColumn) =>
      column.id === null ? t('github.projects.noValue', { field: fieldName }) : column.name,
    [fieldName, t],
  );

  const onOpen = useCallback((item: ProjectItem) => openItem(item, account), [account]);
  const onMenu = useCallback(
    (item: ProjectItem, column: string | null, target: HTMLElement | MouseEvent) => {
      const items = itemMenu(item, columns, column, {
        t,
        account,
        fieldName,
        onMove: (value) => onMove(item.id, value),
      });
      if (target instanceof HTMLElement) openMenuFrom(target, items);
      else openMenu(target, items);
    },
    [account, columns, fieldName, onMove, t],
  );

  const onDragEnd = ({ active: dragged, over }: DragEndEvent) => {
    setActive(null);
    if (!over) return;
    const from = byId.get(String(dragged.id));
    const to = over.id === NONE ? null : String(over.id);
    if (from && from.column !== to) onMove(from.item.id, to);
  };

  const dragged = active ? byId.get(active) : null;

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={({ active: a }) => setActive(String(a.id))}
      onDragCancel={() => setActive(null)}
      onDragEnd={onDragEnd}
      accessibility={{
        screenReaderInstructions: { draggable: t('github.projects.dragHelp') },
      }}
    >
      <div className="gh-project-board">
        {columns.map((column) => (
          <Column key={columnKey(column.id)} column={column} title={titleOf(column)}>
            {column.items.map((item) => (
              <Card
                key={item.id}
                item={item}
                column={column.id}
                pending={pending.has(item.id)}
                onMenu={onMenu}
                onOpen={onOpen}
              />
            ))}
            {!column.items.length && <p className="gh-project-empty faint">—</p>}
          </Column>
        ))}
      </div>
      <DragOverlay>
        {dragged && (
          <div className="gh-project-card overlay">
            <CardContent item={dragged.item} pending={false} />
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}
