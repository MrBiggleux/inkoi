import { useVirtualizer } from '@tanstack/react-virtual';
import { FolderSearch, LayoutGrid, List, Pencil, Plus } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Select } from '@/bestiaire/Select';
import { EmptyState } from '@/components/Illustration';
import { Segmented } from '@/components/ui';
import { useLocale, useT } from '@/i18n';
import { useNow } from '@/lib/useNow';
import type { PageSummary } from '@/lib/types';
import { useLibrary } from '@/store/library';
import { useSmartFolderPages, useSmartFolders } from '@/store/smartFolders';
import { useWorkspace } from '@/store/workspace';
import { useInScope } from '@/store/spaces';
import { SpaceFilter } from '@/features/spaces/SpaceFilter';
import { Book, BookRow } from './Book';
import {
  bookCover,
  columnsFor,
  LIBRARY_FILTERS,
  pinnedOf,
  recentOf,
  shelve,
  type LibrarySort,
  sortBooks,
} from './model';
import { Thumbnail } from './Thumbnail';
import { useGridKeys } from './useGridKeys';
import './library.css';

/** Dimensions d'un livre (px) : largeur, hauteur de la rangée (couverture et légende), écart. */
const BOOK_WIDTH = 132;
const BOOK_GAP = 28;
const ROW_HEIGHT = 262;
const LIST_ROW = 44;
const RECENTS = 5;

/**
 * Bibliothèque (#84, maquette `a-light-bibliotheque`) : les carnets en étagère, épinglés en
 * tête, puis les miniatures des pages récentes, puis tous les livres en couvertures ou en liste,
 * filtrés par type et triés. La grille est virtualisée (fluide avec des centaines de livres) et
 * se parcourt au clavier. Chargée à la demande (`React.lazy`, voir `App.tsx`).
 */
export default function Library() {
  const t = useT();
  const locale = useLocale();
  const now = useNow();
  const allPages = useWorkspace((s) => s.pages);
  // Filtre « espace » (E1.4) : l'espace affiché ou tous ; sans effet avec un seul espace.
  const inScope = useInScope();
  const pages = useMemo(() => allPages.filter((p) => inScope(p.spaceId)), [allPages, inScope]);
  const create = useWorkspace((s) => s.create);
  const { metas, mode, sort, filter, setMode, setSort, setFilter } = useLibrary();
  // Dossier intelligent choisi (#99) : il remplace le filtre par type.
  const smartId = useLibrary((s) => s.smartFolder);
  const folders = useSmartFolders((s) => s.folders);
  const foldersLoaded = useSmartFolders((s) => s.loaded);
  const smart = folders.find((f) => f.id === smartId);
  const smartPages = useSmartFolderPages(smart);

  useEffect(() => {
    void useLibrary.getState().load();
    if (!useSmartFolders.getState().loaded) void useSmartFolders.getState().load();
    // Carnet en vol (#87) : module chargé d'avance, l'ouverture ne l'attend pas.
    void import('./BookFlight');
  }, []);

  const books = useMemo(
    () =>
      smart
        ? sortBooks(
            (smartPages ?? []).filter((p) => inScope(p.spaceId)),
            sort,
            locale,
            t('common.untitled'),
          )
        : shelve(pages, filter, sort, locale, t('common.untitled')),
    [pages, filter, sort, locale, t, smart, smartPages, inScope],
  );
  // Dossier enregistré disparu (supprimé sur un autre écran) : retour au filtre par type.
  useEffect(() => {
    if (foldersLoaded && smartId && !smart) useLibrary.getState().setSmartFolder(null);
  }, [foldersLoaded, smartId, smart]);
  const pinned = useMemo(() => pinnedOf(books, metas), [books, metas]);
  const recents = useMemo(() => recentOf(pages, RECENTS), [pages]);
  const date = new Date(now).toLocaleDateString(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

  const sorts: { value: LibrarySort; label: string }[] = [
    { value: 'recent', label: t('library.sort.recent') },
    { value: 'title', label: t('library.sort.title') },
    { value: 'kind', label: t('library.sort.kind') },
  ];

  return (
    <div className="library" id="library-scroll">
      <header className="library-head">
        <div>
          <p className="library-date">{date}</p>
          <h1>{t('library.title')}</h1>
        </div>
        <span className="spacer" />
        <Segmented
          value={mode}
          onChange={setMode}
          options={[
            {
              value: 'covers',
              label: (
                <>
                  <LayoutGrid size={14} aria-hidden /> {t('library.mode.covers')}
                </>
              ),
            },
            {
              value: 'list',
              label: (
                <>
                  <List size={14} aria-hidden /> {t('library.mode.list')}
                </>
              ),
            },
          ]}
        />
        <SpaceFilter className="library-sort" />
        <Select<LibrarySort>
          className="library-sort"
          aria-label={t('library.sort.label')}
          value={sort}
          options={sorts.map((s) => ({ ...s, label: t('library.sort.prefix', { sort: s.label }) }))}
          onChange={setSort}
        />
        <button type="button" className="btn primary" onClick={() => void create('notebook')}>
          <Plus size={15} aria-hidden /> {t('library.newNotebook')}
        </button>
      </header>

      <div className="library-filters" role="group" aria-label={t('library.filters.label')}>
        {LIBRARY_FILTERS.map((id) => (
          <button
            key={id}
            type="button"
            className={`chip${!smart && filter === id ? ' on' : ''}`}
            aria-pressed={!smart && filter === id}
            onClick={() => setFilter(id)}
          >
            {t(`library.filters.${id}`)}
          </button>
        ))}
        {folders.map((folder) => (
          <span key={folder.id} className={`smart-chip${smart?.id === folder.id ? ' on' : ''}`}>
            <button
              type="button"
              className={`chip${smart?.id === folder.id ? ' on' : ''}`}
              aria-pressed={smart?.id === folder.id}
              onClick={() => useLibrary.getState().setSmartFolder(folder.id)}
            >
              <FolderSearch size={13} aria-hidden /> {folder.name}
            </button>
            <button
              type="button"
              className="icon-btn small"
              title={t('smartFolders.edit', { name: folder.name })}
              aria-label={t('smartFolders.edit', { name: folder.name })}
              onClick={() => useSmartFolders.getState().edit(folder)}
            >
              <Pencil size={12} aria-hidden />
            </button>
          </span>
        ))}
        <button
          type="button"
          className="chip"
          aria-label={t('smartFolders.createLabel')}
          onClick={() => useSmartFolders.getState().edit('new')}
        >
          <Plus size={13} aria-hidden /> {t('smartFolders.create')}
        </button>
      </div>

      {pinned.length > 0 && (
        <section aria-labelledby="library-pinned">
          <h2 id="library-pinned" className="library-section">
            {t('library.pinned')}
          </h2>
          <Shelf books={pinned} now={now} />
        </section>
      )}

      {!smart && filter === 'all' && recents.length > 0 && (
        <section aria-labelledby="library-recents">
          <h2 id="library-recents" className="library-section">
            {t('library.recents')}
          </h2>
          <div className="recents">
            {recents.map((page) => (
              <button
                key={page.id}
                type="button"
                className="recent"
                onClick={() => useWorkspace.getState().open(page.id)}
              >
                <Thumbnail id={page.id} kind={page.kind} updatedAt={page.updatedAt} />
                <span className="book-title">{page.title || t('common.untitled')}</span>
              </button>
            ))}
          </div>
          <div className="shelf-board" aria-hidden />
        </section>
      )}

      <section aria-labelledby="library-all">
        <h2 id="library-all" className="library-section">
          {smart
            ? t('smartFolders.heading', { name: smart.name, count: books.length })
            : t('library.all', { count: books.length })}
        </h2>
        {smart && smartPages === null ? (
          <p className="hint">{t('smartFolders.searching')}</p>
        ) : books.length === 0 ? (
          smart ? (
            <EmptyState kind="search" title={t('smartFolders.empty')} />
          ) : (
            <EmptyState kind="search" title={t('library.empty')} hint={t('library.emptyHint')} />
          )
        ) : mode === 'covers' ? (
          <BookGrid books={books} now={now} />
        ) : (
          <BookList books={books} now={now} />
        )}
      </section>
    </div>
  );
}

/** Étagère courte (épinglés), sans virtualisation. */
function Shelf({ books, now }: { books: PageSummary[]; now: number }) {
  const metas = useLibrary((s) => s.metas);
  return (
    <>
      <div className="shelf">
        {books.map((page, i) => (
          <Book
            key={page.id}
            page={page}
            cover={bookCover(page.id, metas.get(page.id)?.appearance)}
            pinned
            tabbable
            index={i}
            now={now}
          />
        ))}
      </div>
      <div className="shelf-board" aria-hidden />
    </>
  );
}

/** Décalage de la grille dans la zone de défilement (sections au-dessus d'elle). */
function useScrollMargin(ref: React.RefObject<HTMLElement | null>) {
  const [margin, setMargin] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setMargin(el.offsetTop);
    update();
    const observer = new ResizeObserver(update);
    if (el.parentElement?.parentElement) observer.observe(el.parentElement.parentElement);
    return () => observer.disconnect();
  }, [ref]);
  return margin;
}

const scroller = () => document.getElementById('library-scroll');

/** Toutes les couvertures, en rangées virtualisées. */
function BookGrid({ books, now }: { books: PageSummary[]; now: number }) {
  const metas = useLibrary((s) => s.metas);
  const [width, setWidth] = useState(0);
  const grid = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = grid.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const columns = columnsFor(width || 800, BOOK_WIDTH, BOOK_GAP);
  const rows = Math.ceil(books.length / columns);
  const margin = useScrollMargin(grid);
  const virtualizer = useVirtualizer({
    count: rows,
    getScrollElement: scroller,
    estimateSize: () => ROW_HEIGHT,
    overscan: 3,
    scrollMargin: margin,
  });
  const keys = useGridKeys(books.length, columns, (index) =>
    virtualizer.scrollToIndex(Math.floor(index / columns), { align: 'auto' }),
  );

  return (
    <div
      ref={grid}
      className="book-grid"
      role="grid"
      aria-rowcount={rows}
      style={{ height: virtualizer.getTotalSize() }}
      onKeyDown={keys.onKeyDown}
      onFocus={(e) => {
        const index = Number((e.target as HTMLElement).dataset.index);
        if (Number.isInteger(index)) keys.setFocus(index);
      }}
    >
      {virtualizer.getVirtualItems().map((row) => (
        <div
          key={row.key}
          className="book-grid-row"
          role="row"
          aria-rowindex={row.index + 1}
          style={{ transform: `translateY(${row.start - margin}px)`, height: ROW_HEIGHT }}
        >
          {books.slice(row.index * columns, row.index * columns + columns).map((page, i) => {
            const index = row.index * columns + i;
            const meta = metas.get(page.id);
            return (
              <div key={page.id} role="gridcell">
                <Book
                  page={page}
                  cover={bookCover(page.id, meta?.appearance)}
                  pinned={!!meta?.pinned}
                  tabbable={index === keys.current}
                  index={index}
                  now={now}
                />
              </div>
            );
          })}
          <div className="shelf-board" aria-hidden />
        </div>
      ))}
    </div>
  );
}

/** Tous les livres en liste, virtualisée. */
function BookList({ books, now }: { books: PageSummary[]; now: number }) {
  const metas = useLibrary((s) => s.metas);
  const list = useRef<HTMLDivElement>(null);
  const margin = useScrollMargin(list);
  const virtualizer = useVirtualizer({
    count: books.length,
    getScrollElement: scroller,
    estimateSize: () => LIST_ROW,
    overscan: 10,
    scrollMargin: margin,
  });
  const keys = useGridKeys(books.length, 1, (index) =>
    virtualizer.scrollToIndex(index, { align: 'auto' }),
  );
  return (
    <div
      ref={list}
      className="book-list"
      role="list"
      style={{ height: virtualizer.getTotalSize() }}
      onKeyDown={keys.onKeyDown}
      onFocus={(e) => {
        const index = Number((e.target as HTMLElement).dataset.index);
        if (Number.isInteger(index)) keys.setFocus(index);
      }}
    >
      {virtualizer.getVirtualItems().map((item) => {
        const page = books[item.index];
        return (
          <div
            key={page.id}
            role="listitem"
            className="book-list-item"
            style={{ transform: `translateY(${item.start - margin}px)`, height: LIST_ROW }}
          >
            <BookRow
              page={page}
              pinned={!!metas.get(page.id)?.pinned}
              tabbable={item.index === keys.current}
              index={item.index}
              now={now}
            />
          </div>
        );
      })}
    </div>
  );
}
