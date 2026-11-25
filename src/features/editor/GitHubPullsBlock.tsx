import { mergeAttributes, Node } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { PanelRightOpen, RefreshCw, Trash2, WifiOff } from 'lucide-react';
import { useEffect, useEffectEvent, useRef, useState, useTransition } from 'react';
import type { PullRequestLists, RepoPullRequest } from '@bestiaire/connectors';
import { Select } from '@/bestiaire/Select';
import { ConnectorMark } from '@/features/connectors/ConnectorMark';
import { PullRow } from '@/features/github/PullBits';
import {
  cleanOwners,
  itemsOf,
  PULL_LISTS,
  rememberedOwners,
  totalOf,
  type PullList,
} from '@/features/github/pullsModel';
import { describeError, useLocale, useT } from '@/i18n';
import { githubRead, useGitHub } from '@/lib/github';
import { pullListsInput, useGitHubPulls } from '@/store/githubPulls';
import { useUiStore } from '@/store/ui';

/** PR gardées dans le document : de quoi lire le bloc hors ligne, sans l'alourdir. */
export const MAX_BLOCK_PULLS = 15;

/** Au-delà, la liste affichée est discrètement relue à l'ouverture de la page. */
const STALE_AFTER = 10 * 60 * 1000;

/** Dernier résultat enregistré dans le bloc. */
export interface PullsBlockResult {
  items: RepoPullRequest[];
  total: number;
  fetchedAt: number;
  offline: boolean;
}

/** Propriétaires suivis : ceux de la vue Pull requests, sinon le compte lui-même. */
function ownersFor(accountId: string | null): string[] {
  if (!accountId) return [];
  const remembered = rememberedOwners(accountId);
  if (remembered) return remembered;
  const login = useGitHub.getState().accounts.find((a) => a.id === accountId)?.login;
  return login ? cleanOwners([login]) : [];
}

function GitHubPullsView({ node, updateAttributes, deleteNode, editor, selected }: NodeViewProps) {
  const t = useT();
  const locale = useLocale();
  const list = (PULL_LISTS as string[]).includes(node.attrs.list)
    ? (node.attrs.list as PullList)
    : 'review';
  const result = node.attrs.result as PullsBlockResult | null;
  const ready = useGitHub((s) => s.enabled && s.accounts.length > 0);
  const accounts = useGitHub((s) => s.accounts);
  const [loading, startLoading] = useTransition();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [error, setError] = useState<unknown>(null);
  const accountId =
    accounts.find((a) => a.id === node.attrs.accountId)?.id ?? accounts[0]?.id ?? null;

  // Astuce React : un « Effect Event » (`useEffectEvent`) ne s'appelle que depuis un effet. La
  // lecture sert aussi aux clics (liste, Actualiser) : fonction ordinaire, et l'effet passe par
  // `refreshIfStale`, qui lit les dernières valeurs sans devenir une dépendance.
  const load = (which: PullList = list) => {
    if (!ready || !accountId) return;
    // Astuce React 19 : une transition accepte une fonction asynchrone ; `loading` (son
    // `isPending`) reste vrai jusqu'à la fin de la lecture, sans `setState` à la main.
    startLoading(async () => {
      try {
        const read = await githubRead<PullRequestLists>(
          'pull_request_lists',
          pullListsInput(accountId, which === 'watched' ? ownersFor(accountId) : []),
        );
        if (!mounted.current) return;
        setError(null);
        updateAttributes({
          list: which,
          accountId,
          result: {
            items: itemsOf(read.value, which).slice(0, MAX_BLOCK_PULLS),
            total: totalOf(read.value, which),
            fetchedAt: Date.parse(read.fetchedAt) || Date.now(),
            offline: read.offline,
          } satisfies PullsBlockResult,
        });
      } catch (e) {
        if (mounted.current) setError(e);
      }
    });
  };

  // Une lecture à l'ouverture de la page (ou au retour de GitHub dans les réglages) si la copie
  // gardée est ancienne ou hors ligne ; ensuite, le bouton Actualiser.
  const refreshIfStale = useEffectEvent(() => {
    if (!result || result.offline || Date.now() - result.fetchedAt > STALE_AFTER) load();
  });
  useEffect(() => {
    if (ready) refreshIfStale();
  }, [ready]);

  const openView = () => {
    const pulls = useGitHubPulls.getState();
    if (accountId) void pulls.setAccount(accountId);
    pulls.setList(list);
    // Différé : la vue démonte l'éditeur, qui doit d'abord finir de traiter le clic.
    setTimeout(() => useUiStore.getState().showGitHub('pulls'));
  };

  const items = result?.items ?? [];
  const more = (result?.total ?? 0) - items.length;

  return (
    <NodeViewWrapper className={`gh-block gh-pulls-block${selected ? ' selected' : ''}`}>
      <div className="gh-card gh-pulls-card" contentEditable={false}>
        <div className="gh-pulls-head">
          <ConnectorMark id="github" size={28} />
          {ready && editor.isEditable ? (
            <Select
              className="setting-select"
              aria-label={t('editor.githubPulls.list')}
              value={list}
              options={PULL_LISTS.map((id) => ({
                value: id,
                label: t(`github.pulls.lists.${id}`),
              }))}
              onChange={(next) => load(next)}
            />
          ) : (
            <strong>{t(`github.pulls.lists.${list}`)}</strong>
          )}
          {result && <span className="faint">{result.total}</span>}
          <span className="spacer" />
          {result?.offline && (
            <span className="gh-offline">
              <WifiOff size={13} aria-hidden />
              {t('editor.github.offline', {
                date: new Date(result.fetchedAt).toLocaleString(locale, {
                  dateStyle: 'short',
                  timeStyle: 'short',
                }),
              })}
            </span>
          )}
          {!ready && result && <span className="faint">{t('editor.github.lastKnown')}</span>}
        </div>
        {!result && loading && (
          <>
            <div className="skeleton title" />
            <div className="skeleton short" />
          </>
        )}
        {!result && !loading && !ready && (
          <p className="gh-block-note">{t('editor.githubPulls.setup')}</p>
        )}
        {result && !items.length && (
          <p className="gh-block-note">{t(`github.pulls.empty.${list}`)}</p>
        )}
        {items.length > 0 && (
          <ul className="gh-pull-list" aria-label={t(`github.pulls.lists.${list}`)}>
            {items.map((pr) => (
              <PullRow key={pr.id} pr={pr} compact />
            ))}
          </ul>
        )}
        {more > 0 && (
          <button type="button" className="btn ghost small gh-pulls-more" onClick={openView}>
            {t('editor.githubPulls.more', { count: more })}
          </button>
        )}
      </div>
      {error != null && (
        <p className="link-error" contentEditable={false} role="alert">
          {describeError(error)}
        </p>
      )}
      <div className="link-block-actions" contentEditable={false}>
        {ready && (
          <button
            className="icon-btn small"
            title={t('editor.githubPulls.openView')}
            aria-label={t('editor.githubPulls.openView')}
            onClick={openView}
          >
            <PanelRightOpen size={14} />
          </button>
        )}
        {ready && (
          <button
            className="icon-btn small"
            title={t('editor.actions.refresh')}
            aria-label={t('editor.actions.refresh')}
            onClick={() => load()}
          >
            <RefreshCw size={14} className={loading ? 'spin' : ''} />
          </button>
        )}
        {editor.isEditable && (
          <button
            className="icon-btn small"
            title={t('editor.actions.delete')}
            aria-label={t('editor.actions.delete')}
            onClick={deleteNode}
          >
            <Trash2 size={14} />
          </button>
        )}
      </div>
    </NodeViewWrapper>
  );
}

/**
 * Bloc « Pull requests GitHub » (C3.8) : une des quatre listes (à relire, les miennes,
 * assignées, dépôts suivis) du compte, dont les premières PR sont enregistrées dans le document
 * pour rester lisibles hors ligne et dans les exports.
 */
export const GitHubPullsBlock = Node.create({
  name: 'githubPullRequests',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes() {
    return {
      list: { default: 'review' },
      accountId: { default: null },
      /** `{ items, total, fetchedAt, offline }` : dernier résultat connu. */
      result: { default: null },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-github-pulls]' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const items = (node.attrs.result as PullsBlockResult | null)?.items ?? [];
    return [
      'div',
      mergeAttributes(HTMLAttributes, { 'data-github-pulls': String(node.attrs.list) }),
      items.map((pr) => `${pr.repo}#${pr.number} — ${pr.title}`).join('\n') || 'GitHub',
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(GitHubPullsView, {
      // Comme le bloc issue : la liste et les boutons gardent leurs évènements.
      stopEvent: ({ event }) =>
        !event.type.startsWith('drag') &&
        event.type !== 'drop' &&
        event.target instanceof Element &&
        !!event.target.closest('.gh-card, .link-block-actions'),
    });
  },
});
