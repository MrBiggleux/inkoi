import { useVirtualizer } from '@tanstack/react-virtual';
import { keepsColumns } from './columns';
import { ChevronRight, Plus } from 'lucide-react';
import {
  memo,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { useT } from '@/i18n';
import { Cell } from './Cell';
import { CardCover } from './CardCover';
import { useDatabase } from './context';
import type { DatabaseContent, Property, Row, SelectOption, View } from './model';
import { Tag } from './OptionPicker';
import { groupsOf, groupValue, isGroupable } from './groups';
import { addRow, updateView } from './ops';
import { RowPreviewBadges } from './RowPreviewBadges';
import { cellText, formatDate, titleProperty } from './values';

/**
 * Vues en cartes d'une base (#288) : Galerie (cartes en grille), Liste (une ligne par page) et
 * Blog (image d'un côté ; titre, date, résumé et premières lignes de l'autre). Toutes trois
 * virtualisées dans le défilement de la page : seules les cartes visibles sont dessinées (et
 * chargent, au besoin, la première image de leur contenu).
 */

const NONE = 'none';

/** Largeur minimale des cartes de la galerie et hauteur de leur image, par taille. */
const CARD_SIZES = {
  small: { width: 180, image: 110 },
  medium: { width: 240, image: 150 },
  large: { width: 320, image: 200 },
} as const;
const GAP = 16;

/** Défilement de la page qui contient la vue (ou du document, à défaut). */
function scrollParent(el: HTMLElement | null): HTMLElement | null {
  let node = el?.parentElement ?? null;
  while (node) {
    const { overflowY } = getComputedStyle(node);
    if (overflowY === 'auto' || overflowY === 'scroll') return node;
    node = node.parentElement;
  }
  return (document.scrollingElement as HTMLElement | null) ?? null;
}

/**
 * Liste virtualisée dans le défilement de la page : la position de la liste dans ce défilement
 * (`scrollMargin`) est mesurée à l'affichage et quand la page change de taille.
 */
function useScrollVirtualizer(
  count: number,
  estimate: (index: number) => number,
  key: (index: number) => string,
) {
  const listRef = useRef<HTMLDivElement>(null);
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const [margin, setMargin] = useState(0);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const list = listRef.current;
    const parent = scrollParent(list);
    setScroller(parent);
    if (!list || !parent) return;
    const measure = () => {
      const top =
        list.getBoundingClientRect().top - parent.getBoundingClientRect().top + parent.scrollTop;
      setMargin(Math.round(top));
      setWidth(list.clientWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    observer.observe(parent);
    return () => observer.disconnect();
  }, []);
  // Astuce React : `useVirtualizer` se recalcule à chaque rendu ; ses options sont lues à jour.
  const virtualizer = useVirtualizer({
    count,
    getScrollElement: () => scroller,
    estimateSize: estimate,
    // Mesures rangées par élément (et non par position) : replier un groupe ne les décale pas.
    getItemKey: key,
    overscan: 4,
    scrollMargin: margin,
  });
  return { listRef, virtualizer, width, margin };
}

/** Lignes regroupées par la sélection de la vue (ou un seul groupe sans titre). */
function useGroups(db: DatabaseContent, view: View, rows: Row[]) {
  return useMemo(() => {
    const property = db.properties.find((p) => p.id === view.groupBy && isGroupable(p));
    if (!property) return { property: null, groups: [{ option: null, rows }] };
    // « Sans … » seulement s'il a des lignes ; les autres aussi si les groupes vides sont masqués.
    const hide = !!view.hideEmptyGroups;
    return {
      property,
      groups: groupsOf(db, rows, property).filter((g) => g.rows.length || (g.option && !hide)),
    };
  }, [db, view.groupBy, view.hideEmptyGroups, rows]);
}

type Item =
  | { kind: 'group'; key: string; option: SelectOption | null; count: number; open: boolean }
  | { kind: 'rows'; key: string; rows: Row[]; option: SelectOption | null; last: boolean };

/** Éléments à faire défiler : titres de groupes puis lignes de `columns` cartes. */
function layoutItems(
  groups: { option: SelectOption | null; rows: Row[] }[],
  grouped: boolean,
  collapsed: Set<string>,
  columns: number,
): Item[] {
  const items: Item[] = [];
  for (const group of groups) {
    const key = group.option?.id ?? NONE;
    const open = !collapsed.has(key);
    if (grouped)
      items.push({ kind: 'group', key, option: group.option, count: group.rows.length, open });
    if (!open) continue;
    // Une case de plus : « Nouvelle page » à la fin du groupe.
    const slots = group.rows.length + 1;
    for (let start = 0; start < slots; start += columns) {
      items.push({
        kind: 'rows',
        key: `${key}:${start}`,
        rows: group.rows.slice(start, start + columns),
        option: group.option,
        last: start + columns >= slots,
      });
    }
  }
  return items;
}

const onActivate = (action: () => void) => (e: KeyboardEvent) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    action();
  }
};

/** Propriétés affichées d'une carte : visibles dans la vue et renseignées. */
function shownProperties(db: DatabaseContent, view: View, row: Row, skip: (string | undefined)[]) {
  const title = titleProperty(db);
  return db.properties.filter(
    (p) =>
      p.id !== title.id &&
      !skip.includes(p.id) &&
      !view.hidden?.includes(p.id) &&
      (p.type === 'formula' || cellText(db, row, p) !== ''),
  );
}

function RowTitle({ db, row }: { db: DatabaseContent; row: Row }) {
  const t = useT();
  const title = String(row.cells[titleProperty(db).id] ?? '');
  return <>{title || <span className="faint">{t('database.untitled')}</span>}</>;
}

const GalleryCard = memo(function GalleryCard({
  row,
  view,
  imageHeight,
}: {
  row: Row;
  view: View;
  imageHeight: number;
}) {
  const { db, openRow } = useDatabase();
  const showImage = (view.card?.image ?? 'auto') !== 'none';
  const props = shownProperties(db, view, row, [view.groupBy]);
  return (
    <div
      className="gallery-card"
      role="button"
      tabIndex={0}
      onClick={() => openRow(row.id)}
      onKeyDown={onActivate(() => openRow(row.id))}
    >
      {showImage && <CardCover row={row} view={view} height={imageHeight} />}
      <div className="gallery-card-body">
        <div className="card-title">
          <RowTitle db={db} row={row} />
        </div>
        {props.length > 0 && (
          <div className="card-props">
            {props.map((p) => (
              <Cell key={p.id} row={row} property={p} variant="compact" />
            ))}
          </div>
        )}
        <RowPreviewBadges preview={row.preview} />
      </div>
    </div>
  );
});

function NewCard({ option, className }: { option: SelectOption | null; className: string }) {
  const { db, view, change, openRow } = useDatabase();
  const t = useT();
  const create = () => {
    let id = '';
    const property = db.properties.find((p) => p.id === view.groupBy && isGroupable(p));
    change((d) => {
      const [next, row] = addRow(
        d,
        property && option ? { [property.id]: groupValue(property, option.id) } : {},
      );
      id = row.id;
      return next;
    });
    openRow(id);
  };
  return (
    <button className={className} onClick={create}>
      <Plus size={14} /> {t('database.newPage')}
    </button>
  );
}

function GroupHeader({
  item,
  property,
}: {
  item: Extract<Item, { kind: 'group' }>;
  property: Property;
}) {
  const { view, change } = useDatabase();
  const t = useT();
  const toggle = () =>
    change((d) => {
      const current = new Set(view.collapsed ?? []);
      if (current.has(item.key)) current.delete(item.key);
      else current.add(item.key);
      return updateView(d, view.id, { collapsed: [...current] });
    });
  return (
    <button className="card-group" aria-expanded={item.open} onClick={toggle}>
      <ChevronRight size={14} className={item.open ? 'open' : ''} aria-hidden />
      {item.option ? (
        <Tag option={item.option} />
      ) : (
        <span className="faint">
          {t('database.board.noValue', { name: property.name.toLowerCase() })}
        </span>
      )}
      <span className="faint">{item.count}</span>
    </button>
  );
}

/** Corps commun des trois vues : groupes repliables, éléments virtualisés. */
function VirtualCards({
  columns,
  estimate,
  className,
  renderRows,
}: {
  columns: (width: number) => number;
  estimate: number;
  className: string;
  renderRows: (item: Extract<Item, { kind: 'rows' }>, columns: number) => ReactNode;
}) {
  const { db, view, rows } = useDatabase();
  const { property, groups } = useGroups(db, view, rows);
  const collapsed = useMemo(() => new Set(view.collapsed ?? []), [view.collapsed]);
  const [count, setCount] = useState(1);
  const items = useMemo(
    () => layoutItems(groups, !!property, collapsed, count),
    [groups, property, collapsed, count],
  );
  const { listRef, virtualizer, width, margin } = useScrollVirtualizer(
    items.length,
    (i) => (items[i]?.kind === 'group' ? 44 : estimate),
    (i) => items[i]?.key ?? String(i),
  );
  // Le nombre de colonnes ne change que si la largeur l'impose vraiment : la largeur d'une barre
  // de défilement près, le nombre actuel est gardé. Sans cette marge, une barre qui apparaît puis
  // disparaît ferait alterner les colonnes sans fin.
  if (width && !keepsColumns(count, columns, width)) setCount(Math.max(1, columns(width)));
  return (
    <div ref={listRef} className={className} style={{ height: virtualizer.getTotalSize() }}>
      {virtualizer.getVirtualItems().map((virtual) => {
        const item = items[virtual.index];
        if (!item) return null;
        const style: CSSProperties = { transform: `translateY(${virtual.start - margin}px)` };
        return (
          <div
            key={item.key}
            ref={virtualizer.measureElement}
            data-index={virtual.index}
            className="card-slot"
            style={style}
          >
            {item.kind === 'group' && property ? (
              <GroupHeader item={item} property={property} />
            ) : item.kind === 'rows' ? (
              renderRows(item, count)
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

export function GalleryView() {
  const { view } = useDatabase();
  const size = CARD_SIZES[view.card?.size ?? 'medium'];
  const showImage = (view.card?.image ?? 'auto') !== 'none';
  return (
    <VirtualCards
      className="gallery-view"
      estimate={(showImage ? size.image : 0) + 110 + GAP}
      columns={(width) => Math.floor((width + GAP) / (size.width + GAP))}
      renderRows={(item, columns) => (
        <div
          className="gallery-row"
          style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
        >
          {item.rows.map((row) => (
            <GalleryCard key={row.id} row={row} view={view} imageHeight={size.image} />
          ))}
          {item.last && <NewCard option={item.option} className="gallery-new" />}
        </div>
      )}
    />
  );
}

const ListRow = memo(function ListRow({ row, view }: { row: Row; view: View }) {
  const { db, openRow } = useDatabase();
  const showImage = (view.card?.image ?? 'none') !== 'none';
  const props = shownProperties(db, view, row, [view.groupBy]);
  return (
    <div
      className="list-row"
      role="button"
      tabIndex={0}
      onClick={() => openRow(row.id)}
      onKeyDown={onActivate(() => openRow(row.id))}
    >
      {showImage && <CardCover row={row} view={view} className="list-thumb" />}
      <span className="list-title">
        <RowTitle db={db} row={row} />
      </span>
      <span className="list-props">
        {props.map((p) => (
          <Cell key={p.id} row={row} property={p} variant="compact" />
        ))}
      </span>
    </div>
  );
});

export function ListView() {
  const { view } = useDatabase();
  return (
    <VirtualCards
      className="list-view"
      estimate={40}
      columns={() => 1}
      renderRows={(item) => (
        <>
          {item.rows.map((row) => (
            <ListRow key={row.id} row={row} view={view} />
          ))}
          {item.last && <NewCard option={item.option} className="list-new" />}
        </>
      )}
    />
  );
}

/** Résumé d'un billet : la propriété choisie, sinon une propriété nommée « Description »… */
function descriptionProperty(db: DatabaseContent, view: View): Property | undefined {
  const texts = db.properties.filter((p) => p.type === 'text');
  return (
    texts.find((p) => p.id === view.descriptionProperty) ??
    texts.find((p) => /^(description|resume|résumé|summary|opis|sažetak)$/i.test(p.name.trim()))
  );
}

const BlogPost = memo(function BlogPost({ row, view }: { row: Row; view: View }) {
  const { db, openRow } = useDatabase();
  const showImage = (view.card?.image ?? 'auto') !== 'none';
  const dateProperty = db.properties.find((p) => p.id === view.dateProperty && p.type === 'date');
  const rawDate = dateProperty ? row.cells[dateProperty.id] : row.createdAt;
  const date =
    typeof rawDate === 'string' && rawDate
      ? formatDate(rawDate.length > 16 ? rawDate.slice(0, 10) : rawDate)
      : '';
  const description = descriptionProperty(db, view);
  const summary = description ? cellText(db, row, description) : '';
  const excerpt = row.preview?.text;
  return (
    <article
      className="blog-post"
      role="button"
      tabIndex={0}
      onClick={() => openRow(row.id)}
      onKeyDown={onActivate(() => openRow(row.id))}
    >
      {showImage && <CardCover row={row} view={view} className="blog-cover" hideEmpty />}
      <div className="blog-body">
        <h3 className="blog-title">
          <RowTitle db={db} row={row} />
        </h3>
        {date && <time className="blog-date faint">{date}</time>}
        {summary && <p className="blog-summary">{summary}</p>}
        {excerpt && excerpt !== summary && <p className="blog-excerpt faint">{excerpt}</p>}
      </div>
    </article>
  );
});

export function BlogView() {
  const { view } = useDatabase();
  return (
    <VirtualCards
      className="blog-view"
      estimate={196}
      columns={() => 1}
      renderRows={(item) => (
        <>
          {item.rows.map((row) => (
            <BlogPost key={row.id} row={row} view={view} />
          ))}
          {item.last && <NewCard option={item.option} className="list-new" />}
        </>
      )}
    />
  );
}
