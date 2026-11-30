import { Check, FolderPlus, LayoutGrid, List, Palette, Pin, Plus } from 'lucide-react';
import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import type { MenuItem } from '@/bestiaire/contextMenu';
import { Select } from '@/bestiaire/Select';
import { EmptyState } from '@/components/Illustration';
import { PageIcon } from '@/components/PageIcon';
import { isImageIcon } from '@/lib/pageIcon';
import { Popover, useAnchor } from '@/components/Popover';
import { Segmented } from '@/components/ui';
import { Book, BookRow } from '@/features/library/Book';
import { bookCover, columnsFor } from '@/features/library/model';
import { useGridKeys } from '@/features/library/useGridKeys';
import { BOOK_COVERS, type BookCoverId } from '@/features/theme/contentColors';
import { t as translate, useLocale, useT } from '@/i18n';
import { useNow } from '@/lib/useNow';
import type { Page, PageSummary } from '@/lib/types';
import { useLibrary } from '@/store/library';
import { childrenOf, useWorkspace } from '@/store/workspace';
import { NewPageMenu } from '@/app/NewPageMenu';
import {
  arrange,
  folderCounts,
  folderPalette,
  folderSettings,
  FOLDER_SORTS,
  type FolderSort,
  type FolderView as FolderViewMode,
} from './model';
import '@/features/library/library.css';
import './folders.css';
import { newTabEntry, openFrom, opener, openPage } from '@/app/pageOpener';

/** Largeur d'une case de la grille et écart (px) : une pochette ou un livre. */
const CELL = 150;
const GAP = 24;

/**
 * Contenu d'un dossier (#86, maquette `a-light-dossier`) : sous-dossiers en pochettes de leur
 * couleur, carnets et pages en couvertures, ou tout en liste ; tri choisi, épinglés d'abord. Les
 * réglages sont ceux du dossier (`page_meta`, synchronisés) ; l'icône et la bannière, celles de la
 * page. Chargé à la demande (`React.lazy` dans `PageView.tsx`).
 */
export default function FolderView({ page }: { page: Page }) {
  const t = useT();
  const locale = useLocale();
  const now = useNow();
  const pages = useWorkspace((s) => s.pages);
  const create = useWorkspace((s) => s.create);
  const metas = useLibrary((s) => s.metas);
  const loaded = useLibrary((s) => s.loaded);
  const setFolder = useLibrary((s) => s.setFolder);
  const addMenu = useAnchor();
  const colorMenu = useAnchor();

  useEffect(() => {
    if (!loaded) void useLibrary.getState().load();
  }, [loaded]);

  const settings = folderSettings(metas.get(page.id)?.appearance);
  const palette = folderPalette(page.id, settings);
  const counts = useMemo(() => folderCounts(pages, page.id), [pages, page.id]);
  const items = useMemo(
    () => arrange(childrenOf(pages, page.id), settings, metas, locale, t('common.untitled')),
    // `settings` est recalculé à chaque rendu : ses champs suffisent comme dépendances.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pages, page.id, settings.sort, settings.pinnedFirst, metas, locale, t],
  );

  const sorts = FOLDER_SORTS.map((value) => ({
    value,
    label: t('shell.folderView.sort.prefix', { sort: t(`shell.folderView.sort.${value}`) }),
  }));
  const swatch = (c: (typeof BOOK_COVERS)[number]) =>
    ({ '--book': c.base, '--book-shade': c.shade, '--book-label': c.label }) as CSSProperties;

  return (
    <div
      className="folder-view"
      style={{ '--folder': palette.base, '--folder-shade': palette.shade } as CSSProperties}
    >
      <div className="folder-toolbar">
        <span className="muted">
          {t('shell.folderView.summary', {
            folders: t('shell.folderView.folders', { count: counts.folders }),
            items: t('shell.folderView.items', { count: counts.items }),
          })}
        </span>
        <div className="spacer" />
        <button
          type="button"
          className="btn folder-color-btn"
          aria-label={t('shell.folderView.color')}
          title={t('shell.folderView.color')}
          aria-haspopup="dialog"
          aria-expanded={!!colorMenu.anchor}
          onClick={colorMenu.toggle}
        >
          <span className="folder-dot" aria-hidden />
          <Palette size={15} aria-hidden />
        </button>
        <Popover anchor={colorMenu.anchor} onClose={colorMenu.close} className="folder-colors">
          <div role="radiogroup" aria-label={t('shell.folderView.color')}>
            <button
              type="button"
              role="radio"
              aria-checked={settings.color === null}
              className="folder-color-auto chip"
              onClick={() => void setFolder(page.id, { color: null })}
            >
              {settings.color === null && <Check size={13} aria-hidden />}
              {t('shell.folderView.colorAuto')}
            </button>
            <div className="folder-swatches">
              {BOOK_COVERS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  role="radio"
                  aria-checked={settings.color === c.id}
                  aria-label={t(`library.cover.colors.${c.id as BookCoverId}`)}
                  title={t(`library.cover.colors.${c.id as BookCoverId}`)}
                  className="cover-swatch"
                  style={swatch(c)}
                  onClick={() => void setFolder(page.id, { color: c.id })}
                >
                  {settings.color === c.id && <Check size={14} aria-hidden />}
                </button>
              ))}
            </div>
          </div>
        </Popover>
        <Segmented<FolderViewMode>
          value={settings.view}
          onChange={(view) => void setFolder(page.id, { view })}
          options={[
            {
              value: 'grid',
              label: (
                <>
                  <LayoutGrid size={14} aria-hidden /> {t('shell.folderView.view.grid')}
                </>
              ),
            },
            {
              value: 'list',
              label: (
                <>
                  <List size={14} aria-hidden /> {t('shell.folderView.view.list')}
                </>
              ),
            },
          ]}
        />
        <Select<FolderSort>
          className="library-sort"
          aria-label={t('shell.folderView.sort.label')}
          value={settings.sort}
          options={sorts}
          onChange={(sort) => void setFolder(page.id, { sort })}
        />
        <button
          type="button"
          className={`chip${settings.pinnedFirst ? ' on' : ''}`}
          aria-pressed={settings.pinnedFirst}
          onClick={() => void setFolder(page.id, { pinnedFirst: !settings.pinnedFirst })}
        >
          <Pin size={13} aria-hidden /> {t('shell.folderView.pinnedFirst')}
        </button>
        <button type="button" className="btn" onClick={() => void create('folder', page.id)}>
          <FolderPlus size={15} aria-hidden /> {t('shell.folderView.subfolder')}
        </button>
        <button type="button" className="btn primary" onClick={addMenu.toggle}>
          <Plus size={15} aria-hidden /> {t('shell.folderView.add')}
        </button>
        <NewPageMenu anchor={addMenu.anchor} onClose={addMenu.close} parentId={page.id} />
      </div>

      {items.length === 0 ? (
        <EmptyState
          kind="folder"
          title={t('shell.folderView.empty')}
          hint={t('shell.folderView.emptyHint')}
        />
      ) : settings.view === 'grid' ? (
        <FolderGrid items={items} pages={pages} now={now} />
      ) : (
        <FolderList items={items} now={now} />
      )}
    </div>
  );
}

/** Pochettes et couvertures, en grille parcourue au clavier. */
function FolderGrid({
  items,
  pages,
  now,
}: {
  items: PageSummary[];
  pages: PageSummary[];
  now: number;
}) {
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
  const columns = columnsFor(width || 800, CELL, GAP);
  // Un parcours par sous-dossier affiché, recalculé seulement quand les pages changent.
  const counts = useMemo(
    () =>
      new Map(
        items
          .filter((p) => p.kind === 'folder')
          .map((p) => [p.id, folderCounts(pages, p.id).items]),
      ),
    [items, pages],
  );
  const keys = useGridKeys(items.length, columns, () => {});
  return (
    <div
      ref={grid}
      className="folder-grid"
      role="list"
      style={{ gridTemplateColumns: `repeat(${columns}, ${CELL}px)`, gap: `32px ${GAP}px` }}
      onKeyDown={keys.onKeyDown}
      onFocus={(e) => {
        const index = Number((e.target as HTMLElement).dataset.index);
        if (Number.isInteger(index)) keys.setFocus(index);
      }}
    >
      {items.map((page, index) => {
        const meta = metas.get(page.id);
        return (
          <div
            key={page.id}
            role="listitem"
            className="folder-cell"
            style={{ '--i': Math.min(index, 12) } as CSSProperties}
          >
            {page.kind === 'folder' ? (
              <Sleeve
                page={page}
                appearance={meta?.appearance}
                count={counts.get(page.id) ?? 0}
                pinned={!!meta?.pinned}
                tabbable={index === keys.current}
                index={index}
              />
            ) : (
              <Book
                page={page}
                cover={bookCover(page.id, meta?.appearance)}
                pinned={!!meta?.pinned}
                tabbable={index === keys.current}
                index={index}
                now={now}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Tout le contenu en liste. */
function FolderList({ items, now }: { items: PageSummary[]; now: number }) {
  const metas = useLibrary((s) => s.metas);
  const keys = useGridKeys(items.length, 1, () => {});
  return (
    <div
      className="book-list folder-list"
      role="list"
      onKeyDown={keys.onKeyDown}
      onFocus={(e) => {
        const index = Number((e.target as HTMLElement).dataset.index);
        if (Number.isInteger(index)) keys.setFocus(index);
      }}
    >
      {items.map((page, index) => (
        <div key={page.id} role="listitem">
          <BookRow
            page={page}
            pinned={!!metas.get(page.id)?.pinned}
            tabbable={index === keys.current}
            index={index}
            now={now}
          />
        </div>
      ))}
    </div>
  );
}

/** Ouvre la pochette ici, ou dans un nouvel onglet (#518). */
const openSleeve = (page: PageSummary) => (newTab: boolean) => openPage(page.id, newTab);

/**
 * Menu d'une pochette (clic droit, appui long, Maj+F10) : l'ouvrir, ici ou dans un nouvel onglet,
 * l'épingler dans ce dossier.
 */
function sleeveMenu(page: PageSummary, pinned: boolean): MenuItem[] {
  return [
    {
      label: translate('shell.folderView.open'),
      onClick: () => openFrom(openSleeve(page), false),
    },
    newTabEntry(openSleeve(page)),
    {
      label: pinned ? translate('shell.folderView.unpin') : translate('shell.folderView.pin'),
      icon: <Pin size={14} />,
      onClick: () => void useLibrary.getState().togglePin(page.id),
    },
  ];
}

interface SleeveProps {
  page: PageSummary;
  appearance: unknown;
  count: number;
  pinned: boolean;
  tabbable: boolean;
  index: number;
}

/**
 * Sous-dossier en pochette de sa couleur : onglet, icône ou emoji, étiquette au titre et
 * nombre d'éléments. Astuce React : `memo` + props simples, comme les livres.
 */
const Sleeve = memo(function Sleeve({
  page,
  appearance,
  count,
  pinned,
  tabbable,
  index,
}: SleeveProps) {
  const palette = folderPalette(page.id, folderSettings(appearance));
  const title = page.title || translate('common.untitled');
  const items = translate('shell.folderView.items', { count });
  const style = {
    '--book': palette.base,
    '--book-shade': palette.shade,
    '--book-label': palette.label,
    '--book-ink': palette.ink,
  } as CSSProperties;
  return (
    <button
      type="button"
      className="sleeve"
      data-index={index}
      tabIndex={tabbable ? 0 : -1}
      aria-label={`${title}, ${items}${pinned ? `, ${translate('shell.folderView.pinned')}` : ''}`}
      // Clic : ici ; Ctrl / ⌘ + clic, clic du milieu, Ctrl / ⌘ + Entrée : dans un nouvel onglet ;
      // clic droit, appui long, touche Menu : son menu (#518).
      {...opener(openSleeve(page), { menu: () => sleeveMenu(page, pinned) })}
    >
      <span className="sleeve-shape" style={style} aria-hidden>
        <span className="sleeve-tab" />
        <span className="sleeve-paper" />
        <span className="sleeve-front">
          <span className="sleeve-icon">
            {isImageIcon(page.icon) ? (
              <PageIcon kind="folder" icon={page.icon} size={28} />
            ) : (
              page.icon || <PageIcon kind="folder" size={18} />
            )}
          </span>
          {pinned && (
            <span className="book-pin">
              <Pin size={12} />
            </span>
          )}
          <span className="sleeve-label">
            <strong>{title}</strong>
            <small>{items}</small>
          </span>
        </span>
      </span>
    </button>
  );
});
