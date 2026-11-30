import { Maximize2, Plus } from 'lucide-react';
import { formatNumberProperty } from './currency';
import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { useScrollVirtualizer } from './scrollVirtualizer';
import { useStickyScrollbar } from './stickyScrollbar';
import { Popover, useAnchor } from '@/components/Popover';
import { MenuItem } from '@/components/ui';
import { formatValue } from '@/lib/formula';
import { Cell } from './Cell';
import { useDatabase } from './context';
import { rowOpener } from './rowOpener';
import { GroupToggle } from './GroupToggle';
import { groupCells, groupRowKey, noValueLabel, tableItems, viewGroups } from './groups';
import { PropertyIcon } from './icons';
import type { AggregateKind, Property, Row, SelectOption } from './model';
import { addProperty, addRow, aggregate, AGGREGATE_KEYS, aggregatesFor, updateView } from './ops';
import { AddPropertyMenu, PropertyMenu } from './PropertyMenu';
import { useT } from '@/i18n';

/** Hauteur estimée d'une ligne (36 px et sa bordure), mesurée ensuite. */
const ROW_HEIGHT = 37;
/** Hauteur estimée de l'en-tête d'un groupe (44 px, zone de toucher, et sa bordure). */
const GROUP_HEIGHT = 45;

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
  fresh,
  onShown,
  measure,
}: {
  row: Row;
  index: number;
  properties: Property[];
  /** Ligne tout juste créée : elle se signale et son titre s'ouvre en saisie. */
  fresh: boolean;
  onShown: () => void;
  measure: (el: HTMLTableRowElement | null) => void;
}) {
  const { openRow } = useDatabase();
  const t = useT();
  // Astuce React : la valeur initiale d'un état n'est lue qu'au montage. La ligne garde donc son
  // éclat et sa saisie le temps de ce montage seulement ; redessinée plus tard par le défilement,
  // elle ne reprend pas le focus.
  const [created] = useState(fresh);
  useEffect(() => {
    if (fresh) onShown();
  }, [fresh, onShown]);
  return (
    <tr data-index={index} ref={measure} className={created ? 'flash' : undefined}>
      {properties.map((p) => (
        <td key={p.id} className={`col-${p.type}`}>
          <div className="td-inner">
            <Cell row={row} property={p} autoEdit={created && p.type === 'title'} />
            {p.type === 'title' && (
              <button
                className="open-row"
                title={t('database.open')}
                {...rowOpener(openRow, row.id)}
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

/** En-tête d'un groupe : une ligne sur toute la largeur, qui replie ou déplie ses lignes. */
const GroupRow = memo(function GroupRow({
  index,
  property,
  option,
  count,
  open,
  span,
  measure,
}: {
  index: number;
  property: Property;
  option: SelectOption | null;
  count: number;
  open: boolean;
  span: number;
  measure: (el: HTMLTableRowElement | null) => void;
}) {
  return (
    <tr data-index={index} ref={measure} className="db-group">
      <td colSpan={span}>
        <div className="db-group-bar">
          <GroupToggle property={property} option={option} count={count} open={open} />
        </div>
      </td>
    </tr>
  );
});

/** Fin d'un groupe déplié : « Nouvelle ligne », qui reçoit la valeur du groupe. */
const GroupAddRow = memo(function GroupAddRow({
  index,
  property,
  option,
  span,
  onAdd,
  measure,
}: {
  index: number;
  property: Property;
  option: SelectOption | null;
  span: number;
  onAdd: (option: SelectOption | null) => void;
  measure: (el: HTMLTableRowElement | null) => void;
}) {
  const t = useT();
  return (
    <tr data-index={index} ref={measure} className="db-group-add">
      <td colSpan={span}>
        <button
          className="add-row"
          aria-label={t('database.table.newRowIn', {
            name: option?.name ?? noValueLabel(property),
          })}
          onClick={() => onAdd(option)}
        >
          <Plus size={14} /> {t('database.newRow')}
        </button>
      </td>
    </tr>
  );
});

export function TableView() {
  const { db, view, rows, change } = useDatabase();
  const t = useT();
  const addMenu = useAnchor();
  const properties = useMemo(
    () => db.properties.filter((p) => !view.hidden?.includes(p.id)),
    [db.properties, view.hidden],
  );
  // Regroupement (mêmes groupes que le kanban et les cartes, `groups.ts`) : les lignes visibles,
  // déjà filtrées et triées, sont réparties en un passage, puis mises à plat avec l'en-tête et la
  // ligne « Nouvelle ligne » de chaque groupe. Sans regroupement, rien n'est calculé : le tableau
  // lit `rows` tel quel.
  const { property: group, groups } = useMemo(() => viewGroups(db, view, rows), [db, view, rows]);
  const collapsed = useMemo(() => new Set(view.collapsed ?? []), [view.collapsed]);
  const items = useMemo(
    () => (group ? tableItems(groups, collapsed) : null),
    [group, groups, collapsed],
  );
  // Lignes virtualisées dans le défilement de la page (ADR 0007, base de 20 000 lignes) : seules
  // les lignes visibles sont dessinées, deux lignes vides gardent la hauteur des autres. Les
  // en-têtes de groupe sont des éléments de la liste comme les autres.
  // Astuce React : `getItemKey` range les mesures par élément : un tri, un filtre ou un groupe
  // replié ne les mélangent pas. Une ligne à plusieurs étiquettes a une clé par groupe.
  const { listRef, virtualizer, margin } = useScrollVirtualizer<HTMLTableSectionElement>(
    items ? items.length : rows.length,
    (index) => (items?.[index]?.kind === 'group' ? GROUP_HEIGHT : ROW_HEIGHT),
    (index) => (items ? items[index]?.key : rows[index]?.id) ?? String(index),
  );
  const virtualItems = virtualizer.getVirtualItems();
  const total = virtualizer.getTotalSize();
  const before = virtualItems.length ? virtualItems[0].start - margin : 0;
  const after = virtualItems.length
    ? total - (virtualItems[virtualItems.length - 1].end - margin)
    : 0;
  const span = properties.length + 1;

  // Ligne tout juste créée (clé de son élément) : le tableau défile jusqu'à elle et son titre
  // s'ouvre en saisie, pour que le focus ne reste pas sur le bouton ni ne retombe sur la page.
  const [fresh, setFresh] = useState<string | null>(null);
  const clearFresh = useCallback(() => setFresh(null), []);
  const newRow = useCallback(
    (option: SelectOption | null) => {
      let id = '';
      change((d) => {
        const [next, row] = addRow(d, groupCells(group, option));
        id = row.id;
        return next;
      });
      setFresh(group ? groupRowKey(option, id) : id);
    },
    [change, group],
  );
  const freshIndex = useMemo(() => {
    if (fresh === null) return -1;
    return items ? items.findIndex((i) => i.key === fresh) : rows.findIndex((r) => r.id === fresh);
  }, [fresh, items, rows]);
  // Écartée par un filtre de la vue : rien à montrer, ni maintenant ni plus tard.
  // Astuce React : un état corrigé pendant le rendu (et non dans un effet) évite un rendu de trop.
  if (fresh !== null && freshIndex < 0) setFresh(null);
  useEffect(() => {
    if (freshIndex < 0) return;
    // Déjà montée : son champ prend le focus et le navigateur l'amène à l'écran. Sinon (vue triée,
    // ligne loin du bouton), le tableau défile jusqu'à elle.
    if (!virtualizer.getVirtualItems().some((v) => v.index === freshIndex))
      virtualizer.scrollToIndex(freshIndex, { align: 'center' });
  }, [freshIndex, virtualizer]);

  // Barre horizontale relais, collée au bas de la zone visible : la barre native de la table est
  // sous sa dernière ligne, hors de l'écran tant que l'on n'y est pas descendu.
  const {
    scrollRef: tableScrollRef,
    barRef,
    width: scrollWidth,
  } = useStickyScrollbar<HTMLDivElement, HTMLDivElement>();

  return (
    <div className="table-wrap">
      <div className="table-scroll" ref={tableScrollRef}>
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
            {virtualItems.map(({ index }) => {
              const item = items?.[index];
              if (item?.kind === 'group' && group)
                return (
                  <GroupRow
                    key={item.key}
                    index={index}
                    property={group}
                    option={item.option}
                    count={item.count}
                    open={item.open}
                    span={span}
                    measure={virtualizer.measureElement}
                  />
                );
              if (item?.kind === 'add' && group)
                return (
                  <GroupAddRow
                    key={item.key}
                    index={index}
                    property={group}
                    option={item.option}
                    span={span}
                    onAdd={newRow}
                    measure={virtualizer.measureElement}
                  />
                );
              const row = item?.kind === 'row' ? item.row : rows[index];
              const key = item?.key ?? row?.id;
              if (!row || (items && !item)) return null;
              return (
                <TableRow
                  key={key}
                  row={row}
                  index={index}
                  properties={properties}
                  fresh={key === fresh}
                  onShown={clearFresh}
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
        {/* Tableau regroupé : chaque groupe a sa ligne « Nouvelle ligne ». */}
        {(!items || items.length === 0) && (
          <button className="add-row" onClick={() => newRow(null)}>
            <Plus size={14} /> {t('database.newRow')}
          </button>
        )}
      </div>
      {/* Doublure de la barre native, à la souris seulement (database.css) : ni lue par un lecteur
          d'écran, ni atteinte par Tab ; le clavier fait défiler la table elle-même. */}
      <div className="table-hbar" ref={barRef} aria-hidden tabIndex={-1} hidden={!scrollWidth}>
        <div style={{ width: scrollWidth }} />
      </div>
    </div>
  );
}
