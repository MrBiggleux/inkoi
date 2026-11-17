import { mergeAttributes, Node } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import type { Editor } from '@tiptap/core';
import { Copy, ExternalLink, ListRestart, Pencil, RefreshCw, Trash2 } from 'lucide-react';
import { useSearch } from '@/lib/useSearch';
import { useEffect, useEffectEvent, useRef, useState, useTransition } from 'react';
import { copyLink } from '@/components/LinkCard';
import { JiraCard, StatusPill, TypeIcon } from '@/features/jira/JiraCard';
import { JiraUnavailable } from '@/features/jira/JiraUnavailable';
import {
  fetchJiraIssue,
  parseJiraKey,
  resolveJira,
  searchJira,
  useJira,
  type JiraIssue,
} from '@/lib/jira';
import { openExternal } from '@/lib/links';
import { describeError, useT } from '@/i18n';
import { Select } from '@/bestiaire/Select';
import { isMenuKey, openMenu, openMenuFrom, type MenuItem } from '@/bestiaire/contextMenu';

type Status = 'loading' | 'ready' | 'error';

/** Au-delà, un ticket affiché est discrètement rechargé à l'ouverture de la page. */
const STALE_AFTER = 10 * 60 * 1000;

/**
 * Rafraîchissement de chaque bloc affiché, par éditeur : « Rafraîchir les tickets de la page »
 * les appelle tous, et `fetchJiraIssue` regroupe leurs demandes en une requête JQL par site.
 */
const refreshers = new WeakMap<Editor, Set<() => void>>();

function refreshPage(editor: Editor) {
  refreshers.get(editor)?.forEach((refresh) => refresh());
}

/** Saisie d'une clé ou d'une adresse, avec recherche dans Jira (tickets récents si vide). */
function JiraPicker({
  onPick,
  onCancel,
  initial = '',
}: {
  onPick: (reference: string, siteId?: string) => void;
  onCancel: () => void;
  initial?: string;
}) {
  const t = useT();
  const sites = useJira((s) => s.sites);
  const [query, setQuery] = useState(initial);
  const [siteId, setSiteId] = useState(sites[0]?.id ?? '');
  const [active, setActive] = useState(0);
  const isReference = !!parseJiraKey(query) || /^https?:\/\//.test(query.trim());
  // Une adresse se résout d'elle-même à la validation : inutile de la chercher.
  const isUrl = /^https?:\/\//.test(query.trim());
  const {
    items: results,
    error,
    searching,
  } = useSearch(isUrl ? null : `${siteId}\n${query}`, () => searchJira(query, siteId));
  // Nouveaux résultats : la sélection revient au premier (ajustée pendant le rendu).
  const [shownResults, setShownResults] = useState(results);
  if (shownResults !== results) {
    setShownResults(results);
    setActive(0);
  }

  const submit = () => {
    if (results[active] && !isReference) onPick(results[active].key, results[active].siteId);
    else if (isReference) onPick(query.trim(), siteId);
  };

  return (
    <div className="jira-picker" contentEditable={false}>
      <div className="jira-picker-input">
        <TypeIcon name="task" />
        <input
          autoFocus
          value={query}
          placeholder={t('editor.jira.placeholder')}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            // Les touches restent dans le champ au lieu de piloter l'éditeur.
            e.stopPropagation();
            if (e.key === 'ArrowDown') setActive((i) => Math.min(i + 1, results.length - 1));
            else if (e.key === 'ArrowUp') setActive((i) => Math.max(i - 1, 0));
            else if (e.key === 'Enter') submit();
            else if (e.key === 'Escape' || (e.key === 'Backspace' && !query)) onCancel();
          }}
        />
        {sites.length > 1 && (
          <Select
            value={siteId}
            onChange={setSiteId}
            aria-label={t('editor.jira.site')}
            options={sites.map((s) => ({ value: s.id, label: s.name }))}
          />
        )}
      </div>
      <div className="jira-results" role="listbox">
        <p className="jira-results-label">
          {searching
            ? t('editor.jira.searching')
            : query.trim()
              ? isReference
                ? t('editor.jira.enterToShow')
                : t('editor.jira.results')
              : t('editor.jira.recent')}
        </p>
        {error && <p className="jira-error">{error}</p>}
        {results.map((issue, i) => (
          <button
            key={`${issue.siteId}:${issue.key}`}
            role="option"
            aria-selected={i === active}
            className={i === active ? 'active' : ''}
            onMouseEnter={() => setActive(i)}
            onClick={() => onPick(issue.key, issue.siteId)}
          >
            <TypeIcon name={issue.issueType?.name} size={13} />
            <span className="jira-key">{issue.key}</span>
            <span className="jira-result-summary">{issue.summary}</span>
            <StatusPill status={issue.status} />
          </button>
        ))}
        {!searching && !error && !results.length && query.trim() && !isReference && (
          <p className="faint">{t('editor.jira.noResults')}</p>
        )}
      </div>
    </div>
  );
}

function JiraIssueView({ editor, node, updateAttributes, deleteNode, selected }: NodeViewProps) {
  const t = useT();
  const reference = String(node.attrs.reference ?? '');
  const siteId = (node.attrs.siteId as string | null) ?? undefined;
  const status = node.attrs.status as Status;
  const issue = node.attrs.issue as JiraIssue | null;
  const ready = useJira((s) => s.enabled && s.sites.length > 0);
  const [editing, setEditing] = useState(false);
  // Astuce React : une transition asynchrone (React 19) tient `refreshing` à vrai tant que la
  // tâche dure, sans `setState` au début ni à la fin : rien n'est écrit pendant l'effet.
  const [refreshing, startRefresh] = useTransition();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Clé connue (ticket déjà chargé ou clé saisie) : demande groupée avec les autres blocs ;
  // une adresse jamais résolue passe par `resolve`, qui retrouve son site.
  const key = issue?.key ?? parseJiraKey(reference);
  const load = (silent = false) => {
    const task = async () => {
      try {
        const found = await (key ? fetchJiraIssue(key, siteId) : resolveJira(reference, siteId));
        if (mounted.current)
          updateAttributes({
            issue: found,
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

  // Astuce React : `useEffectEvent` lit l'état du moment (statut, date du ticket, dernier `load`)
  // sans en faire des dépendances : l'effet ne se relance qu'au montage et quand la référence ou
  // l'accès changent. C'est aussi ce qui permet de lever « chargement » depuis l'effet.
  const loadIfNeeded = useEffectEvent(() => {
    if (status === 'loading') load();
    // Ticket déjà affiché mais ancien : rechargé en arrière-plan, la carte reste visible.
    else if (status === 'ready' && Date.now() - Number(node.attrs.fetchedAt ?? 0) > STALE_AFTER)
      load(true);
  });
  const waiting = status === 'loading';
  useEffect(() => {
    if (reference && ready) loadIfNeeded();
  }, [reference, ready, waiting]);

  // Astuce React : `load` change à chaque rendu ; la ref garde la dernière version sans
  // réinscrire le bloc à chaque frappe (l'équivalent d'un champ de classe en Angular).
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });
  useEffect(() => {
    if (!reference || !ready) return;
    const set = refreshers.get(editor) ?? new Set<() => void>();
    refreshers.set(editor, set);
    const refresh = () => loadRef.current(true);
    set.add(refresh);
    return () => void set.delete(refresh);
  }, [editor, reference, ready]);

  if (!reference || editing) {
    return (
      <NodeViewWrapper className="jira-block">
        {ready ? (
          <JiraPicker
            initial={editing ? reference : ''}
            onPick={(ref, site) => {
              setEditing(false);
              updateAttributes({
                reference: ref,
                siteId: site ?? null,
                status: 'loading',
                error: null,
              });
            }}
            onCancel={() => (editing ? setEditing(false) : deleteNode())}
          />
        ) : (
          <JiraUnavailable what={t('editor.jira.thisIssue')} />
        )}
      </NodeViewWrapper>
    );
  }

  const url = issue?.url ?? (/^https?:\/\//.test(reference) ? reference : null);

  const menuItems = (): MenuItem[] => {
    const count = refreshers.get(editor)?.size ?? 0;
    return [
      ready && {
        label: t('editor.jira.refreshStatus'),
        icon: <RefreshCw size={14} />,
        onClick: () => load(true),
      },
      ready &&
        count > 1 && {
          label: t('editor.jira.refreshPage', { count }),
          icon: <ListRestart size={14} />,
          onClick: () => refreshPage(editor),
        },
      url && {
        label: t('editor.jira.open'),
        icon: <ExternalLink size={14} />,
        onClick: () => void openExternal(url),
      },
      {
        label: t('editor.jira.copyKey'),
        icon: <Copy size={14} />,
        onClick: () => void copyLink(key ?? reference),
      },
      editor.isEditable && '-',
      ready &&
        editor.isEditable && {
          label: t('editor.jira.change'),
          icon: <Pencil size={14} />,
          onClick: () => setEditing(true),
        },
      editor.isEditable && {
        label: t('editor.actions.delete'),
        icon: <Trash2 size={14} />,
        danger: true,
        onClick: deleteNode,
      },
    ];
  };

  return (
    <NodeViewWrapper
      className={`jira-block${selected ? ' selected' : ''}`}
      data-drag-handle
      onContextMenu={(e: React.MouseEvent) => openMenu(e, menuItems())}
    >
      {issue ? (
        <JiraCard
          issue={issue}
          refreshing={refreshing || (status === 'loading' && !!issue)}
          onOpen={() => url && void openExternal(url)}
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
          <div className="skeleton short" />
        </div>
      ) : !ready ? (
        <JiraUnavailable what={t('editor.jira.thisIssue')} />
      ) : null}
      {status === 'error' && (
        <p className="jira-error" contentEditable={false}>
          {issue ? t('editor.jira.updateFailed') : t('editor.jira.referenceFailed', { reference })}
          {String(node.attrs.error ?? t('editor.jira.unknownError'))}
        </p>
      )}
      <div className="link-block-actions" contentEditable={false}>
        {url && (
          <button
            className="icon-btn small"
            title={t('editor.jira.open')}
            onClick={() => void openExternal(url)}
          >
            <ExternalLink size={14} />
          </button>
        )}
        <button
          className="icon-btn small"
          title={t('editor.jira.copyKey')}
          onClick={() => void copyLink(issue?.key ?? reference)}
        >
          <Copy size={14} />
        </button>
        {ready && (
          <button
            className="icon-btn small"
            title={t('editor.actions.refresh')}
            onClick={() => load(true)}
          >
            <RefreshCw size={14} className={refreshing ? 'spin' : ''} />
          </button>
        )}
        {ready && (
          <button
            className="icon-btn small"
            title={t('editor.jira.change')}
            onClick={() => setEditing(true)}
          >
            <Pencil size={14} />
          </button>
        )}
        <button className="icon-btn small" title={t('editor.actions.delete')} onClick={deleteNode}>
          <Trash2 size={14} />
        </button>
      </div>
    </NodeViewWrapper>
  );
}

/**
 * Bloc « ticket Jira » : référence (clé ou adresse) et dernière version connue du ticket,
 * enregistrée dans le document pour rester lisible hors ligne et dans les exports.
 */
export const JiraIssueBlock = Node.create({
  name: 'jiraIssue',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes() {
    return {
      reference: { default: '' },
      siteId: { default: null },
      status: { default: 'loading' },
      issue: { default: null },
      error: { default: null },
      fetchedAt: { default: null },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'div[data-jira]',
        getAttrs: (el) => ({ reference: (el as HTMLElement).getAttribute('data-jira') ?? '' }),
      },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    const issue = node.attrs.issue as JiraIssue | null;
    const label = issue ? `${issue.key} — ${issue.summary}` : node.attrs.reference;
    return [
      'div',
      mergeAttributes(HTMLAttributes, { 'data-jira': issue?.url ?? node.attrs.reference }),
      label,
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(JiraIssueView);
  },
});
