import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { Copy, ExternalLink, RefreshCw, Trash2 } from 'lucide-react';
import { useEffect, useEffectEvent, useRef, useTransition } from 'react';
import { isMenuKey, openMenu, openMenuFrom, type MenuItem } from '@/bestiaire/contextMenu';
import { copyLink } from '@/components/LinkCard';
import { describeError, useT } from '@/i18n';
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
  const t = useT();
  const ready = useConfluence((s) => s.enabled && s.sites.length > 0);
  // Transition asynchrone : `refreshing` vaut vrai tant que la requête dure (voir JiraIssueBlock).
  const [refreshing, startRefresh] = useTransition();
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
    const task = async () => {
      try {
        const found = await (id
          ? fetchConfluencePage(id, page?.siteId ?? siteId)
          : resolveConfluence(reference, siteId));
        if (mounted.current)
          updateAttributes({
            page: found,
            siteId: found.siteId,
            status: 'ready',
            error: null,
            fetchedAt: Date.now(),
          });
      } catch (e) {
        if (mounted.current) updateAttributes({ status: 'error', error: describeError(e) });
      }
    };
    if (silent) startRefresh(task);
    else void task();
  };

  // À charger, ou ancienne : l'événement lit le statut et la date du moment.
  const loadIfNeeded = useEffectEvent(() => {
    if (status === 'loading') load();
    else if (status === 'ready' && Date.now() - Number(node.attrs.fetchedAt ?? 0) > STALE_AFTER)
      load(true);
  });
  const waiting = status === 'loading';
  useEffect(() => {
    if (reference && ready) loadIfNeeded();
  }, [reference, ready, waiting]);

  const url = page?.url ?? (/^https?:\/\//.test(reference) ? reference : null);
  const extra: MenuItem[] = [
    ...(ready && page ? followMenuItems(page) : []),
    ready && {
      label: t('confluence.page.refresh'),
      icon: <RefreshCw size={14} />,
      onClick: () => load(true),
    },
    editor.isEditable && {
      label: t('confluence.page.delete'),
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
            label: t('confluence.page.openInConfluence'),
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
          badge={
            followed && <span className="confluence-badge">{t('confluence.page.followed')}</span>
          }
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
        <ConfluenceUnavailable what={t('confluence.unavailable.page')} />
      ) : null}
      {status === 'error' && (
        <p className="jira-error" contentEditable={false}>
          {page
            ? `${t('connectors.updateFailed')}${String(node.attrs.error ?? t('confluence.page.unknownError'))}`
            : t('common.labelled', {
                label: reference,
                value: String(node.attrs.error ?? t('confluence.page.unknownError')),
              })}
        </p>
      )}
      <div className="link-block-actions" contentEditable={false}>
        {url && (
          <button
            className="icon-btn small"
            title={t('confluence.page.openInConfluence')}
            onClick={() => void openExternal(url)}
          >
            <ExternalLink size={14} />
          </button>
        )}
        <button
          className="icon-btn small"
          title={t('confluence.page.copyAddress')}
          onClick={() => void copyLink(url ?? reference)}
        >
          <Copy size={14} />
        </button>
        {ready && (
          <button
            className="icon-btn small"
            title={t('confluence.page.reload')}
            onClick={() => load(true)}
          >
            <RefreshCw size={14} className={refreshing ? 'spin' : ''} />
          </button>
        )}
        <button className="icon-btn small" title={t('confluence.page.delete')} onClick={deleteNode}>
          <Trash2 size={14} />
        </button>
      </div>
    </NodeViewWrapper>
  );
}
