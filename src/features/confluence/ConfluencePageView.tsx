import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { Copy, ExternalLink, RefreshCw, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { isMenuKey, openMenu, openMenuFrom, type MenuItem } from '@/bestiaire/contextMenu';
import { copyLink } from '@/components/LinkCard';
import { describeError } from '@/lib/backend';
import {
  fetchConfluencePage,
  parseConfluenceId,
  resolveConfluence,
  useConfluence,
  type ConfluencePage,
} from '@/lib/confluence';
import { openExternal } from '@/lib/links';
import { ConfluencePageCard } from './ConfluencePageCard';
import { ConfluenceUnavailable } from './ConfluenceUnavailable';
import { followMenuItems, useFollowed } from './followMenu';
import { pageMenuItems } from './pageMenu';
import './confluence.css';
import '@/features/jira/jira.css';

type Status = 'loading' | 'ready' | 'error';

/** Au-delà, une carte affichée est discrètement rechargée à l'ouverture de la page. */
const STALE_AFTER = 10 * 60 * 1000;

/**
 * Bloc « page Confluence », créé en collant l'adresse d'une page d'un site configuré. La
 * dernière version connue de la page est enregistrée dans le document (hors ligne, exports).
 */
export function ConfluencePageView({
  node,
  updateAttributes,
  deleteNode,
  selected,
  editor,
}: NodeViewProps) {
  const reference = String(node.attrs.reference ?? '');
  const siteId = (node.attrs.siteId as string | null) ?? null;
  const status = node.attrs.status as Status;
  const page = node.attrs.page as ConfluencePage | null;
  const ready = useConfluence((s) => s.enabled && s.sites.length > 0);
  const [refreshing, setRefreshing] = useState(false);
  const followed = useFollowed(page);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Page déjà chargée : demande groupée par identifiant avec les autres cartes de la page ;
  // une adresse jamais résolue passe par `resolve`, qui retrouve son site.
  const id = page?.id ?? parseConfluenceId(reference);
  const load = (silent = false) => {
    if (silent) setRefreshing(true);
    (id ? fetchConfluencePage(id, page?.siteId ?? siteId) : resolveConfluence(reference, siteId))
      .then(
        (found) =>
          mounted.current &&
          updateAttributes({
            page: found,
            siteId: found.siteId,
            status: 'ready',
            error: null,
            fetchedAt: Date.now(),
          }),
      )
      .catch(
        (e) => mounted.current && updateAttributes({ status: 'error', error: describeError(e) }),
      )
      .finally(() => mounted.current && setRefreshing(false));
  };

  useEffect(() => {
    if (!reference || !ready) return;
    if (status === 'loading') load();
    else if (status === 'ready' && Date.now() - Number(node.attrs.fetchedAt ?? 0) > STALE_AFTER)
      load(true);
  }, [reference, ready, status === 'loading']);

  const url = page?.url ?? (/^https?:\/\//.test(reference) ? reference : null);
  const extra: MenuItem[] = [
    ...(ready && page ? followMenuItems(page) : []),
    ready && { label: 'Rafraîchir', icon: <RefreshCw size={14} />, onClick: () => load(true) },
    editor.isEditable && {
      label: 'Supprimer',
      icon: <Trash2 size={14} />,
      danger: true,
      onClick: deleteNode,
    },
  ];
  const menuItems = (): MenuItem[] =>
    page
      ? pageMenuItems(page, extra)
      : [
          url && {
            label: 'Ouvrir dans Confluence',
            icon: <ExternalLink size={14} />,
            onClick: () => void openExternal(url),
          },
          ...extra,
        ];

  return (
    <NodeViewWrapper
      className={`jira-block${selected ? ' selected' : ''}`}
      data-drag-handle
      onContextMenu={(e: React.MouseEvent) => openMenu(e, menuItems())}
    >
      {page ? (
        <ConfluencePageCard
          page={page}
          refreshing={refreshing || (status === 'loading' && !!page)}
          badge={followed && <span className="confluence-badge">Suivie</span>}
          onOpen={() => void openExternal(page.url)}
          onKeyDown={(e) => {
            if (!isMenuKey(e)) return;
            e.preventDefault();
            e.stopPropagation();
            openMenuFrom(e.currentTarget, menuItems());
          }}
        />
      ) : status === 'loading' && ready ? (
        <div className="jira-card loading" contentEditable={false}>
          <div className="skeleton title" />
          <div className="skeleton" />
        </div>
      ) : !ready ? (
        <ConfluenceUnavailable what="cette page" />
      ) : null}
      {status === 'error' && (
        <p className="jira-error" contentEditable={false}>
          {page ? 'Mise à jour impossible : ' : `${reference} : `}
          {String(node.attrs.error ?? 'erreur inconnue')}
        </p>
      )}
      <div className="link-block-actions" contentEditable={false}>
        {url && (
          <button
            className="icon-btn small"
            title="Ouvrir dans Confluence"
            onClick={() => void openExternal(url)}
          >
            <ExternalLink size={14} />
          </button>
        )}
        <button
          className="icon-btn small"
          title="Copier l'adresse"
          onClick={() => void copyLink(url ?? reference)}
        >
          <Copy size={14} />
        </button>
        {ready && (
          <button className="icon-btn small" title="Actualiser" onClick={() => load(true)}>
            <RefreshCw size={14} className={refreshing ? 'spin' : ''} />
          </button>
        )}
        <button className="icon-btn small" title="Supprimer" onClick={deleteNode}>
          <Trash2 size={14} />
        </button>
      </div>
    </NodeViewWrapper>
  );
}
