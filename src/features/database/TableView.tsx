import { Maximize2, Plus } from 'lucide-react';
import { formatNumberProperty } from './currency';
import { memo, useMemo, useState } from 'react';
import { useScrollVirtualizer } from './scrollVirtualizer';
import { Popover, useAnchor } from '@/components/Popover';
import { MenuItem } from '@/components/ui';
import { formatValue } from '@/lib/formula';
import { Cell } from './Cell';
import { useDatabase } from './context';
import { PropertyIcon } from './icons';
import type { AggregateKind, Property, Row } from './model';
import { addProperty, addRow, aggregate, AGGREGATE_KEYS, aggregatesFor, updateView } from './ops';
import { AddPropertyMenu, PropertyMenu } from './PropertyMenu';
import { useT } from '@/i18n';

/** Hauteur estimée d'une ligne (36 px et sa bordure), mesurée ensuite. */
const ROW_HEIGHT = 37;

// Astuce React : `memo` (comme `OnPush` d'Angular) saute le rendu quand les props n'ont pas
// changé ; le contexte de la base, lui, redessine quand la base change.
const HeaderCell = memo(function HeaderCell({ property }: { property: Property }) {
  const menu = useAnchor();
  return (
    <th className={`col-${property.type}`}>
      <button className="th-button" onClick={menu.toggle}>
        <PropertyIcon type={property.type} />
        <span>{property.name}</span>
      </button>
      {menu.anchor && (
        <PropertyMenu property={property} anchor={menu.anchor} onClose={menu.close} />
      )}
    </th>
  );
});

/** Pied de colonne : calcule sur toutes les lignes, jamais redessiné par le défilement. */
const AggregateCell = memo(function AggregateCell({ property }: { property: Property }) {
  const { db, view, rows, change } = useDatabase();
  const t = useT();
  const menu = useAnchor();
  const kind = view.aggregates?.[property.id] ?? 'none';
  const result = aggregate(db, rows, property, kind);
  const shown =
    result === null
      ? ''
      : kind === 'count' || kind === 'filled' || kind === 'checked'
        ? String(result)
        : property.type === 'number' && typeof result === 'number'
          ? formatNumberProperty(result, property)
          : formatValue(result, 'auto');

  const choose = (next: AggregateKind) => {
    change((d) =>
      updateView(d, view.id, { aggregates: { ...view.aggregates, [property.id]: next } }),
    );
    menu.close();
  };

  return (
    <td className={`aggregate${kind === 'none' ? ' aggregate-none' : ''}`}>
      <button onClick={menu.toggle}>
        {kind === 'none' ? (
          t('database.aggregates.compute')
        ) : (
          <>
            <span className="faint">{t(AGGREGATE_KEYS[kind])}</span> {shown}
          </>
        )}
      </button>
      <Popover anchor={menu.anchor} onClose={menu.close} placement="top-start">
        {aggregatesFor(property).map((k) => (
          <MenuItem
            key={k}
            label={t(AGGREGATE_KEYS[k])}
            active={k === kind}
            onClick={() => choose(k)}
          />
        ))}
      </Popover>
    </td>
  );
});

/** Une ligne du tableau ; seules les lignes visibles sont montées. */
const TableRow = memo(function TableRow({
  row,
  index,
  properties,
  flash,
  measure,
}: {
  row: Row;
  index: number;
  properties: Property[];
  flash: boolean;
  measure: (el: HTMLTableRowElement | null) => void;
}) {
  const { openRow } = useDatabase();
  const t = useT();
  return (
    <tr data-index={index} ref={measure} className={flash ? 'flash' : undefined}>
      {properties.map((p) => (
        <td key={p.id} className={`col-${p.type}`}>
          <div className="td-inner">
            <Cell row={row} property={p} />
            {p.type === 'title' && (
              <button
                className="open-row"
                title={t('database.open')}
                onClick={() => openRow(row.id)}
              >
                <Maximize2 size={12} /> {t('database.open')}
              </button>
            )}
          </div>
        </td>
      ))}
      <td />
    </tr>
  );
});

export function TableView() {
  const { db, view, rows, change } = useDatabase();
  const t = useT();
  const addMenu = useAnchor();
  const [flash, setFlash] = useState<string | null>(null);
  const properties = useMemo(
    () => db.properties.filter((p) => !view.hidden?.includes(p.id)),
    [db.properties, view.hidden],
  );
  // Lignes virtualisées dans le défilement de la page (ADR 0007, base de 20 000 lignes) : seules
  // les lignes visibles sont dessinées, deux lignes vides gardent la hauteur des autres.
  // Astuce React : `getItemKey` range les mesures par ligne, un tri ou un filtre ne les mélange pas.
  const { listRef, virtualizer, margin } = useScrollVirtualizer<HTMLTableSectionElement>(
    rows.length,
    () => ROW_HEIGHT,
    (index) => rows[index]?.id ?? String(index),
  );
  const items = virtualizer.getVirtualItems();
  const total = virtualizer.getTotalSize();
  const before = items.length ? items[0].start - margin : 0;
  const after = items.length ? total - (items[items.length - 1].end - margin) : 0;
  const span = properties.length + 1;

  const newRow = () => {
    let id = '';
    change((d) => {
      const [next, row] = addRow(d);
      id = row.id;
      return next;
    });
    setFlash(id);
  };

  return (
    <div className="table-wrap">
      <table className="db-table">
        <thead>
          <tr>
            {properties.map((p) => (
              <HeaderCell key={p.id} property={p} />
            ))}
            <th className="col-add">
              <button
                className="icon-btn small"
                title={t('database.table.addProperty')}
                onClick={addMenu.toggle}
              >
                <Plus size={14} />
              </button>
              <AddPropertyMenu
                anchor={addMenu.anchor}
                onClose={addMenu.close}
                onAdd={(type) =>
                  change(
                    (d) =>
                      addProperty(d, type, undefined, {
                        // Relation : vers la base elle-même d'abord (réglable ensuite).
                        ...(type === 'relation' && { relation: {} }),
                        ...(type === 'rollup' && {
                          rollup: {
                            relationId: d.properties.find((p) => p.type === 'relation')?.id ?? '',
                            fn: 'count' as const,
                          },
                        }),
                      })[0],
                  )
                }
              />
            </th>
          </tr>
        </thead>
        <tbody ref={listRef}>
          {before > 0 && (
            <tr className="db-spacer" aria-hidden>
              <td colSpan={span} style={{ height: before }} />
            </tr>
          )}
          {items.map((item) => {
            const row = rows[item.index];
            return (
              <TableRow
                key={row.id}
                row={row}
                index={item.index}
                properties={properties}
                flash={row.id === flash}
                measure={virtualizer.measureElement}
              />
            );
          })}
          {after > 0 && (
            <tr className="db-spacer" aria-hidden>
              <td colSpan={span} style={{ height: after }} />
            </tr>
          )}
        </tbody>
        <tfoot>
          <tr>
            {properties.map((p) => (
              <AggregateCell key={p.id} property={p} />
            ))}
            <td />
          </tr>
        </tfoot>
      </table>
      <button className="add-row" onClick={newRow}>
        <Plus size={14} /> {t('database.newRow')}
      </button>
    </div>
  );
}
