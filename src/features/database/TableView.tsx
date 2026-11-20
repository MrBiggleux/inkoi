import { Maximize2, Plus } from 'lucide-react';
import { formatNumberProperty } from './currency';
import { useState } from 'react';
import { Popover, useAnchor } from '@/components/Popover';
import { MenuItem } from '@/components/ui';
import { formatValue } from '@/lib/formula';
import { Cell } from './Cell';
import { useDatabase } from './context';
import { PropertyIcon } from './icons';
import type { AggregateKind, Property } from './model';
import { addProperty, addRow, aggregate, AGGREGATE_KEYS, aggregatesFor, updateView } from './ops';
import { AddPropertyMenu, PropertyMenu } from './PropertyMenu';
import { useT } from '@/i18n';

function HeaderCell({ property }: { property: Property }) {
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
}

function AggregateCell({ property }: { property: Property }) {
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
}

export function TableView() {
  const { db, view, rows, change, openRow } = useDatabase();
  const t = useT();
  const addMenu = useAnchor();
  const [flash, setFlash] = useState<string | null>(null);
  const properties = db.properties.filter((p) => !view.hidden?.includes(p.id));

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
                onAdd={(type) => change((d) => addProperty(d, type)[0])}
              />
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className={row.id === flash ? 'flash' : undefined}>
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
          ))}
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
