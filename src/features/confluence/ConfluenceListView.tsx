import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { MoreHorizontal, RefreshCw, Trash2 } from 'lucide-react';
import {
  type KeyboardEvent,
  memo,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  useTransition,
} from 'react';
import {
  isMenuKey,
  openMenu,
  openMenuBelow,
  openMenuFrom,
  type MenuItem,
} from '@/bestiaire/contextMenu';
import { Select } from '@/bestiaire/Select';
import { Segmented } from '@/components/ui';
import { ConnectorMark } from '@/features/connectors/ConnectorMark';
import { describeError, useT } from '@/i18n';
import {
  confluenceList,
  LIST_TITLES,
  useConfluence,
  type ConfluenceListKind,
  type ConfluencePage,
} from '@/lib/confluence';
import { openExternal } from '@/lib/links';
import { relativeTime } from '@/lib/time';
import { ConfluenceUnavailable } from './ConfluenceUnavailable';
import { PageIcon } from './ConfluencePageCard';
import { followMenuItems } from './followMenu';
import { pageMenuItems, spaceLabel } from './pageMenu';
import './confluence.css';
import '@/features/jira/jira.css';

interface ListResult {
  pages: ConfluencePage[];
  truncated: boolean;
  fetchedAt: number;
}

/** Au-delà, la liste est discrètement rechargée à l'ouverture de la page. */
const STALE_AFTER = 10 * 60 * 1000;
/** Hauteur d'une ligne : 44 px sur écran tactile (zone de toucher). */
const rowHeight = () =>
  typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches ? 44 : 36;

/**
 * Ligne d'une page. Astuce React : `memo` ne redessine la ligne que si ses props changent ;
 * `onMenu` est une fonction stable (créée une fois par `useState`), comme un `@Output()` qu'on
 * ne recrée pas à chaque détection de changements en Angular.
 */
const Row = memo(function Row({
  page,
  id,
  active,
  top,
  height,
  onMenu,
}: {
  page: ConfluencePage;
  id: string;
  active: boolean;
  top: number;
  height: number;
  onMenu: (page: ConfluencePage, e: React.MouseEvent) => void;
}) {
  const t = useT();
  return (
    <div
      id={id}
      role="option"
      aria-selected={active}
      className={`confluence-row${active ? ' active' : ''}`}
      style={{ height, transform: `translateY(${top}px)` }}
      onClick={() => void openExternal(page.url)}
      onContextMenu={(e) => onMenu(page, e)}
    >
      <span className="confluence-icon">
        <PageIcon kind={page.kind} size={12} />
      </span>
      <span className="confluence-row-title">{page.title || t('connectors.untitled')}</span>
      <span className="confluence-col-space faint">{spaceLabel(page)}</span>
      <span className="confluence-col-author">{page.author ?? ''}</span>
      <span className="faint">{page.modified ? relativeTime(page.modified) : ''}</span>
    </div>
  );
});

/** Liste virtualisée et navigable au clavier : seules les lignes visibles sont dessinées. */
function PageGrid({
  pages,
  label,
  rowMenu,
}: {
  pages: ConfluencePage[];
  label: string;
  rowMenu: (page: ConfluencePage) => MenuItem[];
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const [baseId] = useState(() => `confluence-${Math.random().toString(36).slice(2, 8)}`);
  const height = useMemo(rowHeight, []);
  const virtualizer = useVirtualizer({
    count: pages.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => height,
    overscan: 8,
  });
  const current = Math.min(active, Math.max(pages.length - 1, 0));
  const menuRef = useRef(rowMenu);
  useEffect(() => {
    menuRef.current = rowMenu;
  });
  const [onMenu] = useState(() => (page: ConfluencePage, e: React.MouseEvent) => {
    e.stopPropagation();
    openMenu(e, menuRef.current(page));
  });

  const move = (index: number) => {
    const next = Math.max(0, Math.min(pages.length - 1, index));
    setActive(next);
    virtualizer.scrollToIndex(next, { align: 'auto' });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const page = pages[current];
    const step = Math.max(1, Math.floor((scrollRef.current?.clientHeight ?? 300) / height) - 1);
    if (e.key === 'ArrowDown') move(current + 1);
    else if (e.key === 'ArrowUp') move(current - 1);
    else if (e.key === 'PageDown') move(current + step);
    else if (e.key === 'PageUp') move(current - step);
    else if (e.key === 'Home') move(0);
    else if (e.key === 'End') move(pages.length - 1);
    else if (e.key === 'Enter' && page) void openExternal(page.url);
    else if (isMenuKey(e) && page)
      openMenuFrom(
        document.getElementById(`${baseId}-${current}`) ?? e.currentTarget,
        rowMenu(page),
      );
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div
      ref={scrollRef}
      className="confluence-grid-body"
      role="listbox"
      aria-label={label}
      tabIndex={0}
      aria-activedescendant={pages.length ? `${baseId}-${current}` : undefined}
      onKeyDown={onKeyDown}
    >
      <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
        {virtualizer.getVirtualItems().map((item) => (
          <Row
            key={`${pages[item.index].siteId}:${pages[item.index].id}`}
            page={pages[item.index]}
            id={`${baseId}-${item.index}`}
            active={item.index === current}
            top={item.start}
            height={item.size}
            onMenu={onMenu}
          />
        ))}
      </div>
    </div>
  );
}

/**
 * Bloc « Pages Confluence » : favorites (« Starred ») ou suivies (« Watched ») de l'utilisateur.
 * Le dernier résultat est enregistré dans le document (affichage hors ligne, exports).
 */
export function ConfluenceListView({
  editor,
  node,
  updateAttributes,
  deleteNode,
  selected,
}: NodeViewProps) {
  const kind = (node.attrs.kind as ConfluenceListKind) === 'watched' ? 'watched' : 'favourites';
  const siteId = (node.attrs.siteId as string | null) ?? null;
  const result = (node.attrs.result as ListResult | null) ?? null;
  const error = (node.attrs.error as string | null) ?? null;
  const t = useT();
  const ready = useConfluence((s) => s.enabled && s.sites.length > 0);
  const sites = useConfluence((s) => s.sites);
  // Transition asynchrone : `loading` vaut vrai tant que la requête dure (voir JiraIssueBlock).
  const [loading, startLoading] = useTransition();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Une seule requête CQL par liste, quel que soit le nombre de pages.
  const load = (from: ConfluenceListKind = kind, site: string | null = siteId) => {
    startLoading(async () => {
      try {
        const list = await confluenceList(from, site);
        if (mounted.current)
          updateAttributes({
            result: { pages: list.pages, truncated: list.truncated, fetchedAt: Date.now() },
            siteId: site ?? list.pages[0]?.siteId ?? null,
            error: null,
          });
      } catch (e) {
        if (mounted.current) updateAttributes({ error: describeError(e) });
      }
    });
  };

  // Jamais chargée, ou ancienne : rechargée, la dernière version reste affichée entre-temps.
  const loadIfStale = useEffectEvent(() => {
    if (!result || Date.now() - result.fetchedAt > STALE_AFTER) load();
  });
  useEffect(() => {
    if (ready) loadIfStale();
  }, [ready, kind, siteId]);

  const title = LIST_TITLES[kind];
  const pages = result?.pages ?? [];
  const blockMenu = (): MenuItem[] => [
    ready && {
      label: t('connectors.refreshList'),
      icon: <RefreshCw size={14} />,
      onClick: () => load(),
    },
    editor.isEditable && '-',
    editor.isEditable && {
      label: t('connectors.deleteBlock'),
      icon: <Trash2 size={14} />,
      danger: true,
      onClick: deleteNode,
    },
  ];

  return (
    <NodeViewWrapper className={`jira-block${selected ? ' selected' : ''}`} data-drag-handle>
      <div className="jira-collection" contentEditable={false}>
        <div className="jira-collection-head">
          <ConnectorMark id="confluence" size={20} />
          <strong>{title}</strong>
          {result && (
            <span className="faint">
              {result.truncated
                ? t('confluence.list.pagesTruncated', { count: pages.length })
                : t('confluence.list.pages', { count: pages.length })}{' '}
              · {relativeTime(new Date(result.fetchedAt).toISOString())}
            </span>
          )}
          <span className="spacer" />
          {ready && editor.isEditable && (
            <Segmented
              value={kind}
              onChange={(next) => updateAttributes({ kind: next, result: null, error: null })}
              options={[
                { value: 'favourites', label: t('confluence.list.favouritesTab') },
                { value: 'watched', label: t('confluence.list.watchedTab') },
              ]}
            />
          )}
          {ready && editor.isEditable && sites.length > 1 && (
            <Select
              value={siteId ?? sites[0].id}
              onChange={(next) => updateAttributes({ siteId: next, result: null, error: null })}
              aria-label={t('confluence.list.site')}
              options={sites.map((s) => ({ value: s.id, label: s.name }))}
            />
          )}
          {ready && (
            <button
              type="button"
              className="icon-btn small"
              title={t('connectors.refreshList')}
              aria-label={t('connectors.refreshList')}
              onClick={() => load()}
            >
              <RefreshCw size={14} className={loading ? 'spin' : ''} />
            </button>
          )}
          <button
            type="button"
            className="icon-btn small"
            title={t('connectors.listOptions')}
            aria-label={t('connectors.listOptions')}
            aria-haspopup="menu"
            onClick={(e) => openMenuBelow(e.currentTarget, blockMenu())}
          >
            <MoreHorizontal size={14} />
          </button>
        </div>
        {!ready && (
          <ConfluenceUnavailable what={t('confluence.unavailable.list')} compact={!!result} />
        )}
        {error && (
          <p className="jira-error">
            {result ? t('connectors.updateFailed') : ''}
            {error}
          </p>
        )}
        {result ? (
          pages.length ? (
            <PageGrid
              pages={pages}
              label={title}
              rowMenu={(page) =>
                pageMenuItems(page, [
                  ...(ready ? followMenuItems(page) : []),
                  ready && {
                    label: t('connectors.refreshList'),
                    icon: <RefreshCw size={14} />,
                    onClick: () => load(),
                  },
                ])
              }
            />
          ) : (
            <p className="jira-empty faint">
              {kind === 'favourites'
                ? t('confluence.list.noFavourites')
                : t('confluence.list.noWatched')}
            </p>
          )
        ) : (
          loading && (
            <div className="jira-card loading">
              <div className="skeleton title" />
              <div className="skeleton" />
            </div>
          )
        )}
        {result?.truncated && (
          <p className="jira-empty faint">
            {t('confluence.list.truncated', { count: pages.length })}
          </p>
        )}
      </div>
    </NodeViewWrapper>
  );
}
