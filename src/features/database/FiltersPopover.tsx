import { FolderPlus, Plus, X } from 'lucide-react';
import { Popover } from '@/components/Popover';
import { Select } from '@/bestiaire/Select';
import { useT, type MessageKey, type Translate } from '@/i18n';
import { uid } from '@/lib/id';
import { useDatabase } from './context';
import {
  isFilterGroup,
  type Filter,
  type FilterItem,
  type FilterMode,
  type FilterOperator,
  type Property,
} from './model';
import { updateView } from './ops';
import { isRelativeDate, PERIODS, RELATIVE_DATES } from './relativeDates';

const OPERATORS: Record<FilterOperator, MessageKey> = {
  contains: 'database.operators.contains',
  notContains: 'database.operators.notContains',
  equals: 'database.operators.equals',
  notEquals: 'database.operators.notEquals',
  greater: 'database.operators.greater',
  less: 'database.operators.less',
  atLeast: 'database.operators.atLeast',
  atMost: 'database.operators.atMost',
  onOrAfter: 'database.operators.onOrAfter',
  onOrBefore: 'database.operators.onOrBefore',
  sameDay: 'database.operators.sameDay',
  within: 'database.operators.within',
  isEmpty: 'database.operators.isEmpty',
  isNotEmpty: 'database.operators.isNotEmpty',
  isChecked: 'database.operators.isChecked',
  isNotChecked: 'database.operators.isNotChecked',
};
const DATE_ONLY: FilterOperator[] = ['onOrAfter', 'onOrBefore', 'sameDay', 'within'];
const NUMBER_ONLY: FilterOperator[] = ['atLeast', 'atMost'];
const DATE_VALUE: FilterOperator[] = ['greater', 'less', 'onOrAfter', 'onOrBefore', 'sameDay'];
const NO_VALUE: FilterOperator[] = ['isEmpty', 'isNotEmpty', 'isChecked', 'isNotChecked'];
/** Profondeur maximale des groupes (comme Notion : un groupe peut en contenir un autre). */
const MAX_DEPTH = 2;
const EXACT = 'exact';

/** Conditions proposées pour une propriété (celles des dates seulement pour une date). */
const operatorOptions = (t: Translate, property: Property | undefined) =>
  (Object.keys(OPERATORS) as FilterOperator[])
    .filter((op) => property?.type === 'date' || !DATE_ONLY.includes(op))
    .filter((op) => property?.type === 'number' || !NUMBER_ONLY.includes(op))
    .map((value) => ({ value, label: t(OPERATORS[value]) }));

const modeOptions = (t: Translate) => [
  { value: 'and' as const, label: t('database.filters.and') },
  { value: 'or' as const, label: t('database.filters.or') },
];

/** Applique `fn` à l'élément `id`, à toute profondeur (`null` le retire). */
function updateItem(
  items: FilterItem[],
  id: string,
  fn: (item: FilterItem) => FilterItem | null,
): FilterItem[] {
  return items.flatMap((item) => {
    if (item.id === id) {
      const next = fn(item);
      return next ? [next] : [];
    }
    return isFilterGroup(item) ? [{ ...item, filters: updateItem(item.filters, id, fn) }] : [item];
  });
}

/**
 * Filtres d'une vue : conditions et groupes imbriqués, combinés par « et » ou par « ou » (repris
 * de Notion), avec des dates précises ou relatives (« aujourd'hui », « il y a une semaine »…) et
 * des périodes (« cette semaine », « le mois écoulé »…).
 */
export function FiltersPopover({
  anchor,
  onClose,
}: {
  anchor: HTMLElement | null;
  onClose: () => void;
}) {
  const { view, change } = useDatabase();
  const t = useT();
  const filters = view.filters ?? [];
  const set = (next: FilterItem[]) => change((d) => updateView(d, view.id, { filters: next }));
  const setMode = (filterMode: FilterMode) =>
    change((d) => updateView(d, view.id, { filterMode: filterMode === 'or' ? 'or' : undefined }));
  return (
    <Popover
      anchor={anchor}
      onClose={onClose}
      className="padded filters-popover"
      placement="bottom-end"
    >
      <h4>{t('database.toolbar.filters')}</h4>
      <FilterList
        items={filters}
        mode={view.filterMode ?? 'and'}
        depth={0}
        onItems={set}
        onMode={setMode}
        update={(id, fn) => set(updateItem(filters, id, fn))}
      />
      {!filters.length && <p className="faint">{t('database.toolbar.noFilters')}</p>}
    </Popover>
  );
}

function FilterList({
  items,
  mode,
  depth,
  onItems,
  onMode,
  update,
}: {
  items: FilterItem[];
  mode: FilterMode;
  depth: number;
  onItems: (items: FilterItem[]) => void;
  onMode: (mode: FilterMode) => void;
  update: (id: string, fn: (item: FilterItem) => FilterItem | null) => void;
}) {
  const { db } = useDatabase();
  const t = useT();
  const newFilter = (): Filter => ({
    id: uid(),
    propertyId: db.properties[0].id,
    operator: 'contains',
    value: '',
  });
  return (
    <div className="filter-list">
      {items.length > 1 && (
        <div className="filter-mode">
          <Select<FilterMode>
            value={mode}
            aria-label={t('database.filters.mode')}
            onChange={onMode}
            options={modeOptions(t)}
          />
        </div>
      )}
      {items.map((item) =>
        isFilterGroup(item) ? (
          <div
            key={item.id}
            className="filter-group"
            role="group"
            aria-label={t('database.filters.group')}
          >
            <div className="filter-group-head">
              <span className="faint">{t('database.filters.group')}</span>
              <button
                className="icon-btn small"
                onClick={() => update(item.id, () => null)}
                aria-label={t('database.filters.removeGroup')}
                title={t('database.filters.removeGroup')}
              >
                <X size={13} />
              </button>
            </div>
            <FilterList
              items={item.filters}
              mode={item.mode}
              depth={depth + 1}
              onItems={(filters) => update(item.id, (g) => ({ ...g, filters }) as FilterItem)}
              onMode={(m) => update(item.id, (g) => ({ ...g, mode: m }) as FilterItem)}
              update={update}
            />
          </div>
        ) : (
          <FilterRow key={item.id} filter={item} update={update} />
        ),
      )}
      <div className="filter-actions">
        <button className="btn small" onClick={() => onItems([...items, newFilter()])}>
          <Plus size={13} /> {t('database.toolbar.addFilter')}
        </button>
        {depth < MAX_DEPTH && (
          <button
            className="btn small"
            onClick={() =>
              onItems([...items, { id: uid(), mode: 'or', filters: [newFilter(), newFilter()] }])
            }
          >
            <FolderPlus size={13} /> {t('database.filters.addGroup')}
          </button>
        )}
      </div>
    </div>
  );
}

function FilterRow({
  filter,
  update,
}: {
  filter: Filter;
  update: (id: string, fn: (item: FilterItem) => FilterItem | null) => void;
}) {
  const { db } = useDatabase();
  const t = useT();
  const property = db.properties.find((p) => p.id === filter.propertyId);
  const set = (patch: Partial<Filter>) =>
    update(filter.id, (x) => ({ ...(x as Filter), ...patch }));
  const isDate = property?.type === 'date';
  return (
    <div className="filter-row">
      <Select
        value={filter.propertyId}
        aria-label={t('database.toolbar.filteredProperty')}
        onChange={(propertyId) => {
          const next = db.properties.find((p) => p.id === propertyId);
          // Une condition de date (ou de nombre) n'a pas de sens pour une autre propriété.
          const keep =
            (next?.type === 'date' || !DATE_ONLY.includes(filter.operator)) &&
            (next?.type === 'number' || !NUMBER_ONLY.includes(filter.operator));
          set(keep ? { propertyId } : { propertyId, operator: 'contains', value: '' });
        }}
        options={db.properties.map((p) => ({ value: p.id, label: p.name }))}
      />
      <Select
        value={filter.operator}
        aria-label={t('database.toolbar.condition')}
        onChange={(operator) =>
          set(
            operator === 'within'
              ? { operator, value: PERIODS[0] }
              : filter.operator === 'within'
                ? { operator, value: 'today' }
                : { operator },
          )
        }
        options={operatorOptions(t, property)}
      />
      {filter.operator === 'within' ? (
        <Select
          value={filter.value ?? PERIODS[0]}
          aria-label={t('database.filters.period')}
          onChange={(value) => set({ value })}
          options={PERIODS.map((p) => ({ value: p, label: t(`database.filters.periods.${p}`) }))}
        />
      ) : isDate && DATE_VALUE.includes(filter.operator) ? (
        <DateValue value={filter.value ?? ''} onChange={(value) => set({ value })} />
      ) : (
        !NO_VALUE.includes(filter.operator) && (
          <input
            className="input"
            placeholder={t('database.toolbar.value')}
            aria-label={t('database.toolbar.value')}
            value={filter.value ?? ''}
            onChange={(e) => set({ value: e.target.value })}
          />
        )
      )}
      <button
        className="icon-btn small"
        onClick={() => update(filter.id, () => null)}
        aria-label={t('database.remove')}
      >
        <X size={13} />
      </button>
    </div>
  );
}

/** Valeur d'un filtre de date : date relative, ou date précise choisie au calendrier. */
function DateValue({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const t = useT();
  const relative = isRelativeDate(value);
  return (
    <>
      <Select<string>
        value={relative ? value : EXACT}
        aria-label={t('database.filters.date')}
        onChange={(v) => onChange(v === EXACT ? '' : v)}
        options={[
          ...RELATIVE_DATES.map((d) => ({ value: d, label: t(`database.filters.dates.${d}`) })),
          { value: EXACT, label: t('database.filters.dates.exact') },
        ]}
      />
      {!relative && (
        <input
          className="input"
          type="date"
          aria-label={t('database.filters.dates.exact')}
          value={value.slice(0, 10)}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </>
  );
}
