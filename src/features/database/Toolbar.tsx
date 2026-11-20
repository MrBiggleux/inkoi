import {
  ArrowDownUp,
  CalendarDays,
  Columns3,
  Eye,
  EyeOff,
  Filter,
  GanttChart,
  KanbanSquare,
  LayoutGrid,
  List,
  MoreHorizontal,
  Newspaper,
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
import { cardImageSource } from './cardImage';
import type {
  CardImageSource,
  CardOptions,
  Filter as FilterType,
  FilterOperator,
  View,
  ViewType,
} from './model';
import { addRow, addView, deleteView, importCsvInto, updateView, VIEW_KEYS } from './ops';
import { Select } from '@/bestiaire/Select';
import { t as translate, useT, type MessageKey, type Translate } from '@/i18n';

const VIEW_ICONS: Record<ViewType, typeof Table2> = {
  table: Table2,
  board: KanbanSquare,
  calendar: CalendarDays,
  timeline: GanttChart,
  gallery: LayoutGrid,
  list: List,
  blog: Newspaper,
};
const OPERATORS: Record<FilterOperator, MessageKey> = {
  contains: 'database.operators.contains',
  equals: 'database.operators.equals',
  notEquals: 'database.operators.notEquals',
  greater: 'database.operators.greater',
  less: 'database.operators.less',
  isEmpty: 'database.operators.isEmpty',
  isNotEmpty: 'database.operators.isNotEmpty',
  isChecked: 'database.operators.isChecked',
  isNotChecked: 'database.operators.isNotChecked',
};
/** Conditions des filtres, dans l'ordre de `OPERATORS` et dans la langue de `t`. */
const operatorOptions = (t: Translate) =>
  (Object.keys(OPERATORS) as FilterOperator[]).map((value) => ({
    value,
    label: t(OPERATORS[value]),
  }));

const directions = (t: Translate) => [
  { value: 'asc' as const, label: t('database.toolbar.ascending') },
  { value: 'desc' as const, label: t('database.toolbar.descending') },
];

const NO_VALUE: FilterOperator[] = ['isEmpty', 'isNotEmpty', 'isChecked', 'isNotChecked'];

function ViewTab({ view, active }: { view: View; active: boolean }) {
  const { db, change } = useDatabase();
  const t = useT();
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
        <button
          className="icon-btn small"
          onClick={menu.toggle}
          title={t('database.toolbar.viewSettings')}
        >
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
          label={t('database.toolbar.deleteView')}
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
  const t = useT();
  const filters = view.filters ?? [];
  const set = (next: FilterType[]) => change((d) => updateView(d, view.id, { filters: next }));
  return (
    <Popover
      anchor={anchor}
      onClose={onClose}
      className="padded filters-popover"
      placement="bottom-end"
    >
      <h4>{t('database.toolbar.filters')}</h4>
      {filters.map((f) => (
        <div key={f.id} className="filter-row">
          <Select
            value={f.propertyId}
            aria-label={t('database.toolbar.filteredProperty')}
            onChange={(propertyId) =>
              set(filters.map((x) => (x.id === f.id ? { ...x, propertyId } : x)))
            }
            options={db.properties.map((p) => ({ value: p.id, label: p.name }))}
          />
          <Select
            value={f.operator}
            aria-label={t('database.toolbar.condition')}
            onChange={(operator) =>
              set(filters.map((x) => (x.id === f.id ? { ...x, operator } : x)))
            }
            options={operatorOptions(t)}
          />
          {!NO_VALUE.includes(f.operator) && (
            <input
              className="input"
              placeholder={t('database.toolbar.value')}
              value={f.value ?? ''}
              onChange={(e) =>
                set(filters.map((x) => (x.id === f.id ? { ...x, value: e.target.value } : x)))
              }
            />
          )}
          <button
            className="icon-btn small"
            onClick={() => set(filters.filter((x) => x.id !== f.id))}
            aria-label={t('database.remove')}
          >
            <X size={13} />
          </button>
        </div>
      ))}
      {!filters.length && <p className="faint">{t('database.toolbar.noFilters')}</p>}
      <button
        className="btn small"
        onClick={() =>
          set([
            ...filters,
            { id: uid(), propertyId: db.properties[0].id, operator: 'contains', value: '' },
          ])
        }
      >
        <Plus size={13} /> {t('database.toolbar.addFilter')}
      </button>
    </Popover>
  );
}

function SortsPopover({ anchor, onClose }: { anchor: HTMLElement | null; onClose: () => void }) {
  const { db, view, change } = useDatabase();
  const t = useT();
  const sorts = view.sorts ?? [];
  const set = (next: View['sorts']) => change((d) => updateView(d, view.id, { sorts: next }));
  return (
    <Popover
      anchor={anchor}
      onClose={onClose}
      className="padded filters-popover"
      placement="bottom-end"
    >
      <h4>{t('database.toolbar.sorts')}</h4>
      {sorts.map((s, i) => (
        <div key={i} className="filter-row">
          <Select
            value={s.propertyId}
            aria-label={t('database.toolbar.sortedProperty')}
            onChange={(propertyId) =>
              set(sorts.map((x, j) => (j === i ? { ...x, propertyId } : x)))
            }
            options={db.properties.map((p) => ({ value: p.id, label: p.name }))}
          />
          <Select
            value={s.direction}
            aria-label={t('database.toolbar.order')}
            onChange={(direction) => set(sorts.map((x, j) => (j === i ? { ...x, direction } : x)))}
            options={directions(t)}
          />
          <button
            className="icon-btn small"
            onClick={() => set(sorts.filter((_, j) => j !== i))}
            aria-label={t('database.remove')}
          >
            <X size={13} />
          </button>
        </div>
      ))}
      {!sorts.length && <p className="faint">{t('database.toolbar.manualOrder')}</p>}
      <button
        className="btn small"
        onClick={() => set([...sorts, { propertyId: db.properties[0].id, direction: 'asc' }])}
      >
        <Plus size={13} /> {t('database.toolbar.addSort')}
      </button>
    </Popover>
  );
}

const IMAGE_SOURCES: Exclude<CardImageSource, 'property'>[] = ['auto', 'none', 'content'];
const CARD_SIZES: NonNullable<CardOptions['size']>[] = ['small', 'medium', 'large'];

/** Réglages des vues en cartes (#288) : image, taille, regroupement, date et résumé du blog. */
function CardSettings() {
  const { db, view, change } = useDatabase();
  const t = useT();
  const card = view.card ?? {};
  const setCard = (patch: Partial<CardOptions>) =>
    change((d) => updateView(d, view.id, { card: { ...card, ...patch } }));
  const files = db.properties.filter((p) => p.type === 'files');
  const source = cardImageSource(view);
  const imageValue = source === 'property' ? `property:${card.imageProperty ?? ''}` : source;
  const selects = db.properties.filter((p) => p.type === 'select');
  const dates = db.properties.filter((p) => p.type === 'date');
  const texts = db.properties.filter((p) => p.type === 'text');
  return (
    <div className="card-settings">
      <label className="field padded-field">
        <span>{t('database.cards.image')}</span>
        <Select
          value={imageValue}
          aria-label={t('database.cards.image')}
          onChange={(value) =>
            value.startsWith('property:')
              ? setCard({ image: 'property', imageProperty: value.slice('property:'.length) })
              : setCard({ image: value as CardImageSource })
          }
          options={[
            ...IMAGE_SOURCES.map((value) => ({
              value: value as string,
              label: t(`database.cards.images.${value}`),
            })),
            ...files.map((p) => ({
              value: `property:${p.id}`,
              label: t('database.cards.images.property', { name: p.name }),
            })),
          ]}
        />
      </label>
      {view.type === 'gallery' && (
        <label className="field padded-field">
          <span>{t('database.cards.size')}</span>
          <Select
            value={card.size ?? 'medium'}
            aria-label={t('database.cards.size')}
            onChange={(size) => setCard({ size })}
            options={CARD_SIZES.map((value) => ({
              value,
              label: t(`database.cards.sizes.${value}`),
            }))}
          />
        </label>
      )}
      {source !== 'none' && (
        <div className="padded-field">
          <label className="date-option">
            <input
              type="checkbox"
              checked={card.fit === 'contain'}
              onChange={(e) => setCard({ fit: e.target.checked ? 'contain' : 'cover' })}
            />
            <span>{t('database.cards.fit')}</span>
          </label>
        </div>
      )}
      {view.type !== 'board' && selects.length > 0 && (
        <label className="field padded-field">
          <span>{t('database.cards.groupBy')}</span>
          <Select
            value={view.groupBy ?? ''}
            aria-label={t('database.cards.groupBy')}
            onChange={(groupBy) =>
              change((d) => updateView(d, view.id, { groupBy: groupBy || undefined }))
            }
            options={[
              { value: '', label: t('database.cards.noGroup') },
              ...selects.map((p) => ({ value: p.id, label: p.name })),
            ]}
          />
        </label>
      )}
      {view.type === 'blog' && (
        <>
          <label className="field padded-field">
            <span>{t('database.cards.date')}</span>
            <Select
              value={view.dateProperty ?? ''}
              aria-label={t('database.cards.date')}
              onChange={(dateProperty) =>
                change((d) => updateView(d, view.id, { dateProperty: dateProperty || undefined }))
              }
              options={[
                { value: '', label: t('database.cards.createdAt') },
                ...dates.map((p) => ({ value: p.id, label: p.name })),
              ]}
            />
          </label>
          {texts.length > 0 && (
            <label className="field padded-field">
              <span>{t('database.cards.description')}</span>
              <Select
                value={view.descriptionProperty ?? ''}
                aria-label={t('database.cards.description')}
                onChange={(descriptionProperty) =>
                  change((d) =>
                    updateView(d, view.id, {
                      descriptionProperty: descriptionProperty || undefined,
                    }),
                  )
                }
                options={[
                  { value: '', label: t('database.cards.autoDescription') },
                  ...texts.map((p) => ({ value: p.id, label: p.name })),
                ]}
              />
            </label>
          )}
        </>
      )}
    </div>
  );
}

function FieldsPopover({ anchor, onClose }: { anchor: HTMLElement | null; onClose: () => void }) {
  const { db, view, change } = useDatabase();
  const t = useT();
  const hidden = new Set(view.hidden ?? []);
  const selects = db.properties.filter((p) => p.type === 'select');
  return (
    <Popover anchor={anchor} onClose={onClose} className="fields-popover" placement="bottom-end">
      {view.type === 'board' && selects.length > 0 && (
        <>
          <div className="menu-label">{t('database.toolbar.boardColumns')}</div>
          <div className="padded-field">
            <Select
              value={view.groupBy ?? ''}
              aria-label={t('database.toolbar.grouping')}
              onChange={(groupBy) => change((d) => updateView(d, view.id, { groupBy }))}
              options={selects.map((p) => ({
                value: p.id,
                label: t('database.toolbar.groupBy', { name: p.name }),
              }))}
            />
          </div>
          {/* Sections repliables qui traversent les colonnes (#301). */}
          <div className="menu-label">{t('database.toolbar.boardGroups')}</div>
          <div className="padded-field">
            <Select
              value={view.subGroupBy && view.subGroupBy !== view.groupBy ? view.subGroupBy : ''}
              aria-label={t('database.toolbar.boardGroups')}
              onChange={(subGroupBy) =>
                change((d) => updateView(d, view.id, { subGroupBy: subGroupBy || undefined }))
              }
              options={[
                { value: '', label: t('database.toolbar.noBoardGroups') },
                ...selects
                  .filter((p) => p.id !== view.groupBy)
                  .map((p) => ({ value: p.id, label: p.name })),
              ]}
            />
          </div>
          <MenuSeparator />
        </>
      )}
      {(view.type === 'gallery' ||
        view.type === 'list' ||
        view.type === 'blog' ||
        view.type === 'board') && (
        <>
          <CardSettings />
          <MenuSeparator />
        </>
      )}
      <div className="menu-label">{t('database.toolbar.shownProperties')}</div>
      {db.properties.map((p) => (
        <MenuItem
          key={p.id}
          icon={<PropertyIcon type={p.type} />}
          label={p.name}
          disabled={p.type === 'title'}
          hint={hidden.has(p.id) ? t('database.toolbar.hidden') : undefined}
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
        label={t('database.toolbar.showAll')}
        onClick={() => change((d) => updateView(d, view.id, { hidden: [] }))}
      />
      <MenuItem
        icon={<EyeOff size={14} />}
        label={t('database.toolbar.hideAll')}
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
  const t = useT();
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
    toast(translate('database.toolbar.imported', { count }), 'success');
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
        <button
          className="icon-btn small"
          title={t('database.toolbar.addView')}
          onClick={addViewMenu.toggle}
        >
          <Plus size={14} />
        </button>
        <Popover anchor={addViewMenu.anchor} onClose={addViewMenu.close}>
          {(Object.keys(VIEW_KEYS) as ViewType[]).map((type) => {
            const Icon = VIEW_ICONS[type];
            return (
              <MenuItem
                key={type}
                icon={<Icon size={14} />}
                label={t(VIEW_KEYS[type])}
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
              placeholder={t('database.toolbar.searchPlaceholder')}
              value={search}
              onChange={(e) => onSearch(e.target.value)}
              onBlur={() => !search && setSearching(false)}
            />
          </div>
        ) : (
          <button
            className="icon-btn"
            title={t('database.toolbar.search')}
            onClick={() => setSearching(true)}
          >
            <Search size={15} />
          </button>
        )}
        <button
          className={`btn small ghost${view.filters?.length ? ' on' : ''}`}
          onClick={filters.toggle}
        >
          <Filter size={14} /> {t('database.toolbar.filter')}
          {view.filters?.length ? ` · ${view.filters.length}` : ''}
        </button>
        <button
          className={`btn small ghost${view.sorts?.length ? ' on' : ''}`}
          onClick={sorts.toggle}
        >
          <ArrowDownUp size={14} /> {t('database.toolbar.sort')}
          {view.sorts?.length ? ` · ${view.sorts.length}` : ''}
        </button>
        <button className="btn small ghost" onClick={fields.toggle}>
          <Columns3 size={14} /> {t('database.toolbar.fields')}
        </button>
        <button className="icon-btn" title={t('database.toolbar.importCsv')} onClick={importCsv}>
          <Upload size={15} />
        </button>
        <button className="btn small primary" onClick={newRow}>
          <Plus size={14} /> {t('database.toolbar.new')}
        </button>
      </div>
      {filters.anchor && <FiltersPopover anchor={filters.anchor} onClose={filters.close} />}
      {sorts.anchor && <SortsPopover anchor={sorts.anchor} onClose={sorts.close} />}
      {fields.anchor && <FieldsPopover anchor={fields.anchor} onClose={fields.close} />}
    </div>
  );
}
