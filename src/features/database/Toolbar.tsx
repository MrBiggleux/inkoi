import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  horizontalListSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  ArrowDownUp,
  ArrowLeft,
  ArrowRight,
  Copy,
  CalendarDays,
  ClipboardList,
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
  Rows3,
  Search,
  ShoppingCart,
  Globe,
  BookOpen,
  Table2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Popover, useAnchor } from '@/components/Popover';
import { MenuItem, MenuSeparator } from '@/components/ui';
import { readRowLayout } from '@/features/recipes/model';
import { useKitchen } from '@/features/recipes/kitchen';
import { WebRecipeDialog } from '@/features/recipes/WebRecipeDialog';
import { RecipeBookDialog } from '@/features/recipes/RecipeBookDialog';
import { pickTextFile } from '@/lib/files';
import { toast } from '@/store/toasts';
import { useDatabase } from './context';
import { PropertyIcon } from './icons';
import { cardImageSource } from './cardImage';
import type { CardImageSource, CardOptions, DatabaseContent, View, ViewType } from './model';
import { FiltersPopover } from './FiltersPopover';
import { titleProperty } from './values';
import { groupProperty, isGroupable } from './groups';
import {
  addRow,
  addView,
  countFilters,
  deleteView,
  duplicateView,
  importCsvInto,
  moveView,
  updateView,
  VIEW_KEYS,
} from './ops';
import { Select } from '@/bestiaire/Select';
import { t as translate, useT, type Translate } from '@/i18n';

const VIEW_ICONS: Record<ViewType, typeof Table2> = {
  table: Table2,
  board: KanbanSquare,
  calendar: CalendarDays,
  timeline: GanttChart,
  gallery: LayoutGrid,
  list: List,
  blog: Newspaper,
  form: ClipboardList,
};
const directions = (t: Translate) => [
  { value: 'asc' as const, label: t('database.toolbar.ascending') },
  { value: 'desc' as const, label: t('database.toolbar.descending') },
];

/**
 * Onglet d'une vue : un clic l'ouvre ; glissé, il change de place (comme Notion) ; clic droit, la
 * touche Menu ou « … » ouvrent son menu (renommer, dupliquer, déplacer, supprimer).
 */
function ViewTab({ view, active, index }: { view: View; active: boolean; index: number }) {
  const { db, change } = useDatabase();
  const t = useT();
  const menu = useAnchor();
  const Icon = VIEW_ICONS[view.type];
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: view.id,
  });
  const run = (fn: (d: DatabaseContent) => DatabaseContent) => {
    change(fn);
    menu.close();
  };
  // L'onglet de la vue affichée reste visible quand la barre manque de place : ses onglets
  // défilent, et seule leur bande défile ici (jamais la page).
  const tab = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const strip = tab.current?.parentElement;
    if (!active || !tab.current || !strip) return;
    const own = tab.current.getBoundingClientRect();
    const bounds = strip.getBoundingClientRect();
    if (own.left < bounds.left) strip.scrollLeft -= bounds.left - own.left;
    else if (own.right > bounds.right) strip.scrollLeft += own.right - bounds.right;
  }, [active]);
  return (
    <div
      ref={(el) => {
        setNodeRef(el);
        tab.current = el;
      }}
      className={`view-tab${active ? ' active' : ''}${isDragging ? ' dragging' : ''}`}
      style={{ transform: CSS.Translate.toString(transform), transition }}
    >
      <button
        {...attributes}
        {...listeners}
        // Le bouton reste un bouton (et non un « bouton glissable ») pour les lecteurs d'écran.
        role="tab"
        aria-selected={active}
        onClick={() => change((d) => ({ ...d, activeViewId: view.id }))}
        onDoubleClick={menu.open}
        onContextMenu={(e) => {
          e.preventDefault();
          menu.open(e);
        }}
      >
        <Icon size={14} /> {view.name}
      </button>
      {active && (
        <button
          className="icon-btn small"
          onClick={menu.toggle}
          title={t('database.toolbar.viewSettings')}
          aria-label={t('database.toolbar.viewSettings')}
        >
          <MoreHorizontal size={13} />
        </button>
      )}
      <Popover anchor={menu.anchor} onClose={menu.close} className="padded view-menu">
        <input
          className="input"
          autoFocus
          aria-label={t('database.toolbar.viewName')}
          defaultValue={view.name}
          onBlur={(e) =>
            e.target.value.trim() &&
            change((d) => updateView(d, view.id, { name: e.target.value.trim() }))
          }
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        <div style={{ height: 6 }} />
        <MenuItem
          icon={<Copy size={14} />}
          label={t('database.toolbar.duplicateView')}
          onClick={() => run((d) => duplicateView(d, view.id))}
        />
        <MenuItem
          icon={<ArrowLeft size={14} />}
          label={t('database.toolbar.moveViewLeft')}
          disabled={index === 0}
          onClick={() => run((d) => moveView(d, view.id, index - 1))}
        />
        <MenuItem
          icon={<ArrowRight size={14} />}
          label={t('database.toolbar.moveViewRight')}
          disabled={index === db.views.length - 1}
          onClick={() => run((d) => moveView(d, view.id, index + 1))}
        />
        <MenuSeparator />
        <MenuItem
          icon={<Trash2 size={14} />}
          label={t('database.toolbar.deleteView')}
          danger
          disabled={db.views.length <= 1}
          onClick={() => run((d) => deleteView(d, view.id))}
        />
      </Popover>
    </div>
  );
}

/** Onglets des vues, à réordonner par glisser-déposer (souris, toucher ou clavier). */
function ViewTabs({ children }: { children: ReactNode }) {
  const { db, change } = useDatabase();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const index = db.views.findIndex((v) => v.id === over.id);
    change((d) => moveView(d, String(active.id), index));
  };
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={db.views.map((v) => v.id)} strategy={horizontalListSortingStrategy}>
        {children}
      </SortableContext>
    </DndContext>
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
      {view.type !== 'board' && <GroupBySetting />}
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

/**
 * « Regrouper par » d'une vue en lignes (galerie, liste, blog, tableau) : une propriété qui s'y
 * prête ou aucune, puis « Masquer les groupes vides ».
 */
function GroupBySetting() {
  const { db, view, change } = useDatabase();
  const t = useT();
  const groupables = db.properties.filter(isGroupable);
  // Propriété supprimée ou qui ne se regroupe plus : la vue n'est pas regroupée.
  const current = groupProperty(db, view);
  if (!groupables.length) return null;
  return (
    <>
      <label className="field padded-field">
        <span>{t('database.cards.groupBy')}</span>
        <Select
          value={current?.id ?? ''}
          aria-label={t('database.cards.groupBy')}
          onChange={(groupBy) =>
            change((d) => updateView(d, view.id, { groupBy: groupBy || undefined }))
          }
          options={[
            { value: '', label: t('database.cards.noGroup') },
            ...groupables.map((p) => ({ value: p.id, label: p.name })),
          ]}
        />
      </label>
      {current && <HideEmptyGroups />}
    </>
  );
}

/**
 * Regroupement des lignes du tableau, ouvert par « Grouper ». Le focus entre dans la fenêtre à
 * l'ouverture et revient au bouton à la fermeture : elle s'utilise au clavier seul.
 */
function GroupPopover({ anchor, onClose }: { anchor: HTMLElement; onClose: () => void }) {
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    body.current?.querySelector<HTMLElement>('button, input')?.focus();
  }, []);
  return (
    <Popover
      anchor={anchor}
      onClose={() => {
        // Clic ailleurs : l'élément cliqué reprend le focus juste après.
        anchor.focus();
        onClose();
      }}
      className="fields-popover"
      placement="bottom-end"
    >
      <div ref={body}>
        <GroupBySetting />
      </div>
    </Popover>
  );
}

/** Réglage « Masquer les groupes vides » de la vue (kanban, galerie, liste, tableau). */
function HideEmptyGroups() {
  const { view, change } = useDatabase();
  const t = useT();
  return (
    <div className="padded-field">
      <label className="date-option">
        <input
          type="checkbox"
          checked={!!view.hideEmptyGroups}
          onChange={(e) =>
            change((d) =>
              updateView(d, view.id, { hideEmptyGroups: e.target.checked || undefined }),
            )
          }
        />
        <span>{t('database.groups.hideEmpty')}</span>
      </label>
    </div>
  );
}

function FieldsPopover({ anchor, onClose }: { anchor: HTMLElement | null; onClose: () => void }) {
  const { db, view, change } = useDatabase();
  const t = useT();
  const hidden = new Set(view.hidden ?? []);
  // Groupes sur toute propriété qui s'y prête (sélection, étiquettes, case, texte, lien…).
  const selects = db.properties.filter(isGroupable);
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
          <HideEmptyGroups />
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
  const { pageId, db, rows, view, change, openRow } = useDatabase();
  const recipeBook = readRowLayout(db) !== null;
  const addViewMenu = useAnchor();
  const filters = useAnchor();
  const sorts = useAnchor();
  const group = useAnchor();
  const fields = useAnchor();
  // Tableau : propriété qui regroupe les lignes (le kanban et les cartes le règlent dans « Champs »).
  const grouped = view.type === 'table' ? groupProperty(db, view) : undefined;
  const [searching, setSearching] = useState(!!search);
  const [webImport, setWebImport] = useState(false);
  const [bookPdf, setBookPdf] = useState(false);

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
        <ViewTabs>
          {db.views.map((v, i) => (
            <ViewTab key={v.id} view={v} index={i} active={v.id === view.id} />
          ))}
        </ViewTabs>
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
          className={`btn small ghost${countFilters(view.filters) ? ' on' : ''}`}
          onClick={filters.toggle}
        >
          <Filter size={14} /> {t('database.toolbar.filter')}
          {countFilters(view.filters) ? ` · ${countFilters(view.filters)}` : ''}
        </button>
        <button
          className={`btn small ghost${view.sorts?.length ? ' on' : ''}`}
          onClick={sorts.toggle}
        >
          <ArrowDownUp size={14} /> {t('database.toolbar.sort')}
          {view.sorts?.length ? ` · ${view.sorts.length}` : ''}
        </button>
        {view.type === 'table' && db.properties.some(isGroupable) && (
          <button
            className={`btn small ghost${grouped ? ' on' : ''}`}
            title={grouped ? t('database.toolbar.groupBy', { name: grouped.name }) : undefined}
            onClick={group.toggle}
          >
            <Rows3 size={14} /> {t('database.toolbar.group')}
          </button>
        )}
        <button className="btn small ghost" onClick={fields.toggle}>
          <Columns3 size={14} /> {t('database.toolbar.fields')}
        </button>
        {recipeBook && (
          <button
            className="btn small ghost"
            onClick={() => {
              // Les recettes dans l'ordre de la vue (filtres et tris compris).
              const title = titleProperty(db);
              useKitchen.getState().shop(
                pageId,
                rows.map((r) => ({ id: r.id, title: String(r.cells[title.id] ?? '') })),
              );
            }}
          >
            <ShoppingCart size={14} /> {t('recipes.shopping.open')}
          </button>
        )}
        {recipeBook && (
          <button
            className="icon-btn"
            title={t('recipes.web.open')}
            aria-label={t('recipes.web.open')}
            onClick={() => setWebImport(true)}
          >
            <Globe size={15} />
          </button>
        )}
        {recipeBook && (
          <button
            className="icon-btn"
            title={t('recipes.book.open')}
            aria-label={t('recipes.book.open')}
            onClick={() => setBookPdf(true)}
          >
            <BookOpen size={15} />
          </button>
        )}
        <button className="icon-btn" title={t('database.toolbar.importCsv')} onClick={importCsv}>
          <Upload size={15} />
        </button>
        <button className="btn small primary" onClick={newRow}>
          <Plus size={14} /> {t('database.toolbar.new')}
        </button>
      </div>
      {filters.anchor && <FiltersPopover anchor={filters.anchor} onClose={filters.close} />}
      {sorts.anchor && <SortsPopover anchor={sorts.anchor} onClose={sorts.close} />}
      {group.anchor && <GroupPopover anchor={group.anchor} onClose={group.close} />}
      {fields.anchor && <FieldsPopover anchor={fields.anchor} onClose={fields.close} />}
      {webImport && <WebRecipeDialog open onClose={() => setWebImport(false)} />}
      {bookPdf && <RecipeBookDialog open onClose={() => setBookPdf(false)} />}
    </div>
  );
}
