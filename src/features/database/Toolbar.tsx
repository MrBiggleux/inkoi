import {
  ArrowDownUp,
  CalendarDays,
  Columns3,
  Eye,
  EyeOff,
  Filter,
  KanbanSquare,
  MoreHorizontal,
  Plus,
  Search,
  Table2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { Popover, useAnchor } from '@/components/Popover';
import { MenuItem, MenuSeparator } from '@/components/ui';
import { pickTextFile } from '@/lib/files';
import { uid } from '@/lib/id';
import { toast } from '@/store/toasts';
import { useDatabase } from './context';
import { PropertyIcon } from './icons';
import type { Filter as FilterType, FilterOperator, View, ViewType } from './model';
import { addRow, addView, deleteView, importCsvInto, updateView } from './ops';

const VIEW_ICONS: Record<ViewType, typeof Table2> = {
  table: Table2,
  board: KanbanSquare,
  calendar: CalendarDays,
};
const VIEW_LABELS: Record<ViewType, string> = {
  table: 'Tableau',
  board: 'Kanban',
  calendar: 'Calendrier',
};

const OPERATORS: Record<FilterOperator, string> = {
  contains: 'contient',
  equals: 'est',
  notEquals: "n'est pas",
  greater: 'supérieur à',
  less: 'inférieur à',
  isEmpty: 'est vide',
  isNotEmpty: "n'est pas vide",
  isChecked: 'est coché',
  isNotChecked: "n'est pas coché",
};
const NO_VALUE: FilterOperator[] = ['isEmpty', 'isNotEmpty', 'isChecked', 'isNotChecked'];

function ViewTab({ view, active }: { view: View; active: boolean }) {
  const { db, change } = useDatabase();
  const menu = useAnchor();
  const Icon = VIEW_ICONS[view.type];
  return (
    <div className={`view-tab${active ? ' active' : ''}`}>
      <button
        onClick={() => change((d) => ({ ...d, activeViewId: view.id }))}
        onDoubleClick={menu.open}
      >
        <Icon size={14} /> {view.name}
      </button>
      {active && (
        <button className="icon-btn small" onClick={menu.toggle} title="Réglages de la vue">
          <MoreHorizontal size={13} />
        </button>
      )}
      <Popover anchor={menu.anchor} onClose={menu.close} className="padded">
        <input
          className="input"
          autoFocus
          defaultValue={view.name}
          onBlur={(e) =>
            e.target.value.trim() &&
            change((d) => updateView(d, view.id, { name: e.target.value.trim() }))
          }
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        <div style={{ height: 6 }} />
        <MenuItem
          icon={<Trash2 size={14} />}
          label="Supprimer la vue"
          danger
          disabled={db.views.length <= 1}
          onClick={() => {
            change((d) => deleteView(d, view.id));
            menu.close();
          }}
        />
      </Popover>
    </div>
  );
}

function FiltersPopover({ anchor, onClose }: { anchor: HTMLElement | null; onClose: () => void }) {
  const { db, view, change } = useDatabase();
  const filters = view.filters ?? [];
  const set = (next: FilterType[]) => change((d) => updateView(d, view.id, { filters: next }));
  return (
    <Popover
      anchor={anchor}
      onClose={onClose}
      className="padded filters-popover"
      placement="bottom-end"
    >
      <h4>Filtres</h4>
      {filters.map((f) => (
        <div key={f.id} className="filter-row">
          {/* eslint-disable-next-line no-restricted-syntax -- <select> natif, remplacé par <Select> de la suite (#69) */}
          <select
            className="select"
            value={f.propertyId}
            onChange={(e) =>
              set(filters.map((x) => (x.id === f.id ? { ...x, propertyId: e.target.value } : x)))
            }
          >
            {db.properties.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          {/* eslint-disable-next-line no-restricted-syntax -- <select> natif, remplacé par <Select> de la suite (#69) */}
          <select
            className="select"
            value={f.operator}
            onChange={(e) =>
              set(
                filters.map((x) =>
                  x.id === f.id ? { ...x, operator: e.target.value as FilterOperator } : x,
                ),
              )
            }
          >
            {Object.entries(OPERATORS).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
          {!NO_VALUE.includes(f.operator) && (
            <input
              className="input"
              placeholder="Valeur"
              value={f.value ?? ''}
              onChange={(e) =>
                set(filters.map((x) => (x.id === f.id ? { ...x, value: e.target.value } : x)))
              }
            />
          )}
          <button
            className="icon-btn small"
            onClick={() => set(filters.filter((x) => x.id !== f.id))}
            aria-label="Retirer"
          >
            <X size={13} />
          </button>
        </div>
      ))}
      {!filters.length && <p className="faint">Aucun filtre : toutes les lignes sont affichées.</p>}
      <button
        className="btn small"
        onClick={() =>
          set([
            ...filters,
            { id: uid(), propertyId: db.properties[0].id, operator: 'contains', value: '' },
          ])
        }
      >
        <Plus size={13} /> Ajouter un filtre
      </button>
    </Popover>
  );
}

function SortsPopover({ anchor, onClose }: { anchor: HTMLElement | null; onClose: () => void }) {
  const { db, view, change } = useDatabase();
  const sorts = view.sorts ?? [];
  const set = (next: View['sorts']) => change((d) => updateView(d, view.id, { sorts: next }));
  return (
    <Popover
      anchor={anchor}
      onClose={onClose}
      className="padded filters-popover"
      placement="bottom-end"
    >
      <h4>Tri</h4>
      {sorts.map((s, i) => (
        <div key={i} className="filter-row">
          {/* eslint-disable-next-line no-restricted-syntax -- <select> natif, remplacé par <Select> de la suite (#69) */}
          <select
            className="select"
            value={s.propertyId}
            onChange={(e) =>
              set(sorts.map((x, j) => (j === i ? { ...x, propertyId: e.target.value } : x)))
            }
          >
            {db.properties.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          {/* eslint-disable-next-line no-restricted-syntax -- <select> natif, remplacé par <Select> de la suite (#69) */}
          <select
            className="select"
            value={s.direction}
            onChange={(e) =>
              set(
                sorts.map((x, j) =>
                  j === i ? { ...x, direction: e.target.value as 'asc' | 'desc' } : x,
                ),
              )
            }
          >
            <option value="asc">Croissant</option>
            <option value="desc">Décroissant</option>
          </select>
          <button
            className="icon-btn small"
            onClick={() => set(sorts.filter((_, j) => j !== i))}
            aria-label="Retirer"
          >
            <X size={13} />
          </button>
        </div>
      ))}
      {!sorts.length && <p className="faint">Ordre manuel (glisser-déposer dans le kanban).</p>}
      <button
        className="btn small"
        onClick={() => set([...sorts, { propertyId: db.properties[0].id, direction: 'asc' }])}
      >
        <Plus size={13} /> Ajouter un tri
      </button>
    </Popover>
  );
}

function FieldsPopover({ anchor, onClose }: { anchor: HTMLElement | null; onClose: () => void }) {
  const { db, view, change } = useDatabase();
  const hidden = new Set(view.hidden ?? []);
  const selects = db.properties.filter((p) => p.type === 'select');
  return (
    <Popover anchor={anchor} onClose={onClose} className="fields-popover" placement="bottom-end">
      {view.type === 'board' && selects.length > 0 && (
        <>
          <div className="menu-label">Colonnes du kanban</div>
          <div className="padded-field">
            {/* eslint-disable-next-line no-restricted-syntax -- <select> natif, remplacé par <Select> de la suite (#69) */}
            <select
              className="select"
              value={view.groupBy ?? ''}
              onChange={(e) => change((d) => updateView(d, view.id, { groupBy: e.target.value }))}
            >
              {selects.map((p) => (
                <option key={p.id} value={p.id}>
                  Grouper par « {p.name} »
                </option>
              ))}
            </select>
          </div>
          <MenuSeparator />
        </>
      )}
      <div className="menu-label">Propriétés affichées</div>
      {db.properties.map((p) => (
        <MenuItem
          key={p.id}
          icon={<PropertyIcon type={p.type} />}
          label={p.name}
          disabled={p.type === 'title'}
          hint={hidden.has(p.id) ? 'masquée' : undefined}
          onClick={() => {
            const next = new Set(hidden);
            if (next.has(p.id)) next.delete(p.id);
            else next.add(p.id);
            change((d) => updateView(d, view.id, { hidden: [...next] }));
          }}
          active={false}
        />
      ))}
      <MenuSeparator />
      <MenuItem
        icon={<Eye size={14} />}
        label="Tout afficher"
        onClick={() => change((d) => updateView(d, view.id, { hidden: [] }))}
      />
      <MenuItem
        icon={<EyeOff size={14} />}
        label="Tout masquer"
        onClick={() =>
          change((d) =>
            updateView(d, view.id, {
              hidden: d.properties.filter((p) => p.type !== 'title').map((p) => p.id),
            }),
          )
        }
      />
    </Popover>
  );
}

export function Toolbar({
  search,
  onSearch,
}: {
  search: string;
  onSearch: (value: string) => void;
}) {
  const { db, view, change, openRow } = useDatabase();
  const addViewMenu = useAnchor();
  const filters = useAnchor();
  const sorts = useAnchor();
  const fields = useAnchor();
  const [searching, setSearching] = useState(!!search);

  const importCsv = async () => {
    const file = await pickTextFile('.csv,text/csv');
    if (!file) return;
    let count = 0;
    change((d) => {
      const [next, imported] = importCsvInto(d, file.text);
      count = imported;
      return next;
    });
    toast(`${count} ligne${count > 1 ? 's' : ''} importée${count > 1 ? 's' : ''}`, 'success');
  };

  const newRow = () => {
    let id = '';
    change((d) => {
      const [next, row] = addRow(d);
      id = row.id;
      return next;
    });
    openRow(id);
  };

  return (
    <div className="db-toolbar">
      <div className="view-tabs">
        {db.views.map((v) => (
          <ViewTab key={v.id} view={v} active={v.id === view.id} />
        ))}
        <button className="icon-btn small" title="Ajouter une vue" onClick={addViewMenu.toggle}>
          <Plus size={14} />
        </button>
        <Popover anchor={addViewMenu.anchor} onClose={addViewMenu.close}>
          {(Object.keys(VIEW_LABELS) as ViewType[]).map((type) => {
            const Icon = VIEW_ICONS[type];
            return (
              <MenuItem
                key={type}
                icon={<Icon size={14} />}
                label={VIEW_LABELS[type]}
                onClick={() => {
                  change((d) => addView(d, type));
                  addViewMenu.close();
                }}
              />
            );
          })}
        </Popover>
      </div>
      <div className="db-actions">
        {searching ? (
          <div className="search db-search">
            <Search size={14} />
            <input
              className="input"
              autoFocus
              placeholder="Rechercher…"
              value={search}
              onChange={(e) => onSearch(e.target.value)}
              onBlur={() => !search && setSearching(false)}
            />
          </div>
        ) : (
          <button className="icon-btn" title="Rechercher" onClick={() => setSearching(true)}>
            <Search size={15} />
          </button>
        )}
        <button
          className={`btn small ghost${view.filters?.length ? ' on' : ''}`}
          onClick={filters.toggle}
        >
          <Filter size={14} /> Filtrer{view.filters?.length ? ` · ${view.filters.length}` : ''}
        </button>
        <button
          className={`btn small ghost${view.sorts?.length ? ' on' : ''}`}
          onClick={sorts.toggle}
        >
          <ArrowDownUp size={14} /> Trier{view.sorts?.length ? ` · ${view.sorts.length}` : ''}
        </button>
        <button className="btn small ghost" onClick={fields.toggle}>
          <Columns3 size={14} /> Champs
        </button>
        <button className="icon-btn" title="Importer un CSV" onClick={importCsv}>
          <Upload size={15} />
        </button>
        <button className="btn small primary" onClick={newRow}>
          <Plus size={14} /> Nouveau
        </button>
      </div>
      {filters.anchor && <FiltersPopover anchor={filters.anchor} onClose={filters.close} />}
      {sorts.anchor && <SortsPopover anchor={sorts.anchor} onClose={sorts.close} />}
      {fields.anchor && <FieldsPopover anchor={fields.anchor} onClose={fields.close} />}
    </div>
  );
}
