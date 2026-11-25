import { useVirtualizer } from '@tanstack/react-virtual';
import { Clock } from 'lucide-react';
import { memo, useCallback, useMemo, useRef } from 'react';
import type { ProjectBoard, ProjectField, ProjectItem } from '@bestiaire/connectors';
import { isMenuKey, openMenu, openMenuFrom } from '@/bestiaire/contextMenu';
import { useT } from '@/i18n';
import { LabelChip } from './IssueBits';
import { ColumnDot, ItemIcon } from './ProjectItemBits';
import { itemLabel, itemMenu, openItem } from './projectItemActions';
import { columnsOf, valueOf } from './projectsModel';

const ROW = 40;
const GROUP = 36;

type Line =
  | { kind: 'group'; id: string | null; name: string; color: string | null; count: number }
  | { kind: 'item'; item: ProjectItem };

/**
 * Une ligne. Astuce React : en `memo`, avec des props stables (le champ, la valeur, des
 * fonctions créées une fois par `useCallback`), seule la ligne déplacée se redessine.
 */
const Row = memo(function Row({
  item,
  field,
  current,
  pending,
  onOpen,
  onMenu,
}: {
  item: ProjectItem;
  field: ProjectField | undefined;
  current: string | null;
  pending: boolean;
  onOpen: (item: ProjectItem) => void;
  onMenu: (item: ProjectItem, current: string | null, target: HTMLElement | MouseEvent) => void;
}) {
  const t = useT();
  const option = field?.options.find((o) => o.id === current);
  return (
    <div
      className="gh-project-row"
      role="row"
      tabIndex={0}
      aria-label={itemLabel(item, t)}
      onDoubleClick={() => onOpen(item)}
      onContextMenu={(e) => {
        e.preventDefault();
        onMenu(item, current, e.nativeEvent);
      }}
      onKeyDown={(e) => {
        if (isMenuKey(e)) {
          e.preventDefault();
          onMenu(item, current, e.currentTarget);
        } else if (e.key === 'Enter') {
          e.preventDefault();
          onOpen(item);
        }
      }}
    >
      <span role="cell" className="gh-project-cell title">
        <ItemIcon item={item} />
        <span className="gh-project-card-title">
          {item.kind === 'redacted' ? t('github.projects.redacted') : item.title}
        </span>
        {item.number !== null && <span className="faint">#{item.number}</span>}
        {pending && (
          <Clock size={12} className="gh-pending" aria-label={t('github.issues.pending')} />
        )}
      </span>
      <span role="cell" className="gh-project-cell">
        {option && (
          <>
            <ColumnDot column={option} /> {option.name}
          </>
        )}
      </span>
      <span role="cell" className="gh-project-cell faint">
        {item.iteration}
      </span>
      <span role="cell" className="gh-project-cell faint">
        {item.assignees.map((a) => `@${a.login}`).join(', ')}
      </span>
      <span role="cell" className="gh-project-cell labels">
        {item.labels.slice(0, 2).map((l) => (
          <LabelChip key={l.name} label={l} />
        ))}
      </span>
      <span role="cell" className="gh-project-cell faint">
        {item.repository}
      </span>
    </div>
  );
});

/**
 * Vue Liste d'un projet, virtualisée (@tanstack/react-virtual) : une ligne par élément, la valeur
 * du champ des colonnes, l'itération, les personnes, les étiquettes et le dépôt ; regroupée par le
 * champ de la vue enregistrée s'il y en a un.
 */
export function ProjectTable({
  board,
  items,
  fieldId,
  groupField,
  pending,
  account,
  onMove,
}: {
  board: ProjectBoard;
  items: ProjectItem[];
  fieldId: string | null;
  groupField: string | null;
  pending: ReadonlySet<string>;
  account: string | null;
  onMove: (itemId: string, value: string | null) => void;
}) {
  const t = useT();
  const scroller = useRef<HTMLDivElement>(null);
  const field = board.fields.find((f) => f.id === fieldId);
  const group = board.fields.find((f) => f.id === groupField);
  const fieldName = field?.name ?? '';

  const lines = useMemo<Line[]>(() => {
    if (!group) return items.map((item) => ({ kind: 'item', item }));
    return columnsOf(board, group.id, items)
      .filter((c) => c.items.length > 0)
      .flatMap((c): Line[] => [
        {
          kind: 'group',
          id: c.id,
          name: c.id === null ? t('github.projects.noValue', { field: group.name }) : c.name,
          color: c.color,
          count: c.items.length,
        },
        ...c.items.map((item): Line => ({ kind: 'item', item })),
      ]);
  }, [board, group, items, t]);
  const columns = useMemo(() => columnsOf(board, fieldId), [board, fieldId]);

  const virtualizer = useVirtualizer({
    count: lines.length,
    getScrollElement: () => scroller.current,
    estimateSize: (i) => (lines[i].kind === 'group' ? GROUP : ROW),
    overscan: 12,
  });

  const onOpen = useCallback((item: ProjectItem) => openItem(item, account), [account]);
  const onMenu = useCallback(
    (item: ProjectItem, current: string | null, target: HTMLElement | MouseEvent) => {
      const menu = itemMenu(item, columns, current, {
        t,
        account,
        fieldName,
        onMove: (value) => onMove(item.id, value),
      });
      if (target instanceof HTMLElement) openMenuFrom(target, menu);
      else openMenu(target, menu);
    },
    [account, columns, fieldName, onMove, t],
  );

  return (
    <div className="gh-project-table" role="table" aria-label={board.project.title}>
      <div className="gh-project-row head" role="row">
        <span role="columnheader">{t('github.issues.title')}</span>
        <span role="columnheader">{fieldName}</span>
        <span role="columnheader">{t('github.projects.iteration')}</span>
        <span role="columnheader">{t('github.issues.assignees')}</span>
        <span role="columnheader">{t('github.issues.labels')}</span>
        <span role="columnheader">{t('github.issues.repo')}</span>
      </div>
      <div ref={scroller} className="gh-project-table-body" role="rowgroup">
        <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
          {virtualizer.getVirtualItems().map((v) => {
            const line = lines[v.index];
            const style = { transform: `translateY(${v.start}px)`, height: v.size };
            if (line.kind === 'group')
              return (
                <div key={`g:${line.id}`} className="gh-project-group" role="row" style={style}>
                  <span role="rowheader">
                    <ColumnDot column={line} /> {line.name}{' '}
                    <span className="faint">{line.count}</span>
                  </span>
                </div>
              );
            const { item } = line;
            return (
              <div key={item.id} className="gh-project-line" style={style}>
                <Row
                  item={item}
                  field={field}
                  current={field ? valueOf(board, item, field.id) : null}
                  pending={pending.has(item.id)}
                  onOpen={onOpen}
                  onMenu={onMenu}
                />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
