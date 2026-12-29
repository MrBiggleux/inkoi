import { keepsColumns } from './columns';
import { Plus } from 'lucide-react';
import { memo, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { useT } from '@/i18n';
import { Cell } from './Cell';
import { CardCover } from './CardCover';
import { useDatabase } from './context';
import { rowOpener } from './rowOpener';
import { GroupToggle } from './GroupToggle';
import { groupCells, groupKey, groupProperty, viewGroups } from './groups';
import type { DatabaseContent, Property, Row, SelectOption, View } from './model';
import { addRow } from './ops';
import { RowIcon } from './RowIcon';
import { RowPreviewBadges } from './RowPreviewBadges';
import { useScrollVirtualizer } from './scrollVirtualizer';
import { cellText, formatDate, titleProperty } from './values';

/**
 * Vues en cartes d'une base (#288) : Galerie (cartes en grille), Liste (une ligne par page) et
 * Blog (image d'un côté ; titre, date, résumé, premières lignes et propriétés de l'autre). Toutes
 * trois virtualisées dans le défilement de la page : seules les cartes visibles sont dessinées
 * (et chargent, au besoin, la première image de leur contenu).
 */

/** Largeur minimale des cartes de la galerie et hauteur de leur image, par taille. */
const CARD_SIZES = {
  small: { width: 180, image: 110 },
  medium: { width: 240, image: 150 },
  large: { width: 320, image: 200 },
} as const;
const GAP = 16;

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
    const key = groupKey(group.option);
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
  return (
    <>
      <RowIcon icon={row.icon} />
      {title || <span className="faint">{t('database.untitled')}</span>}
    </>
  );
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
      // Entrée ou Espace ouvrent la fiche, comme un clic ; avec Ctrl / ⌘, un nouvel onglet.
      {...rowOpener(openRow, row.id, { keys: true })}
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
    const property = groupProperty(db, view);
    change((d) => {
      const [next, row] = addRow(d, groupCells(property, option));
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
  // Mêmes groupes que le kanban et le tableau (`groups.ts`).
  const { property, groups } = useMemo(() => viewGroups(db, view, rows), [db, view, rows]);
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
              <GroupToggle
                property={property}
                option={item.option}
                count={item.count}
                open={item.open}
              />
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
      // Entrée ou Espace ouvrent la fiche, comme un clic ; avec Ctrl / ⌘, un nouvel onglet.
      {...rowOpener(openRow, row.id, { keys: true })}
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
  // Propriétés affichées de la vue, comme sur une carte de la galerie : sans la date ni le résumé,
  // que le billet montre déjà à leur place.
  const props = shownProperties(db, view, row, [view.groupBy, dateProperty?.id, description?.id]);
  return (
    <article
      className="blog-post"
      role="button"
      tabIndex={0}
      // Entrée ou Espace ouvrent la fiche, comme un clic ; avec Ctrl / ⌘, un nouvel onglet.
      {...rowOpener(openRow, row.id, { keys: true })}
    >
      {showImage && <CardCover row={row} view={view} className="blog-cover" hideEmpty />}
      <div className="blog-body">
        <h3 className="blog-title">
          <RowTitle db={db} row={row} />
        </h3>
        {date && <time className="blog-date faint">{date}</time>}
        {summary && <p className="blog-summary">{summary}</p>}
        {excerpt && excerpt !== summary && <p className="blog-excerpt faint">{excerpt}</p>}
        {props.length > 0 && (
          <div className="card-props">
            {props.map((p) => (
              <Cell key={p.id} row={row} property={p} variant="compact" />
            ))}
          </div>
        )}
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
