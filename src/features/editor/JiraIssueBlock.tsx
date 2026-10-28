import { mergeAttributes, Node } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { Copy, ExternalLink, Pencil, RefreshCw, Settings, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { copyLink } from '@/components/LinkCard';
import { JiraCard, StatusPill, TypeIcon } from '@/features/jira/JiraCard';
import { connectorsAvailable } from '@/lib/connectors';
import { parseJiraKey, resolveJira, searchJira, useJira, type JiraIssue } from '@/lib/jira';
import { openExternal } from '@/lib/links';
import { useUiStore } from '@/store/ui';
import { describeError } from '@/lib/backend';

type Status = 'loading' | 'ready' | 'error';

/** Au-delà, un ticket affiché est discrètement rechargé à l'ouverture de la page. */
const STALE_AFTER = 10 * 60 * 1000;

/** Explique comment rendre Jira disponible (application, activation, site). */
function JiraUnavailable() {
  const openSettings = useUiStore((s) => s.openSettings);
  const enabled = useJira((s) => s.enabled);
  return (
    <div className="jira-notice" contentEditable={false}>
      <TypeIcon name="task" />
      <span>
        {!connectorsAvailable
          ? "Les tickets Jira s'affichent dans l'application de bureau et mobile."
          : !enabled
            ? 'Activez le connecteur Jira pour afficher ce ticket.'
            : 'Ajoutez votre site Jira (Cloud ou auto-hébergé) pour afficher ce ticket.'}
      </span>
      {connectorsAvailable && (
        <button className="btn small" onClick={() => openSettings('connectors')}>
          <Settings size={13} /> Réglages
        </button>
      )}
    </div>
  );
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
  const sites = useJira((s) => s.sites);
  const [query, setQuery] = useState(initial);
  const [siteId, setSiteId] = useState(sites[0]?.id ?? '');
  const [results, setResults] = useState<JiraIssue[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const isReference = !!parseJiraKey(query) || /^https?:\/\//.test(query.trim());

  useEffect(() => {
    // Une adresse se résout d'elle-même à la validation : inutile de la chercher.
    if (/^https?:\/\//.test(query.trim())) return setResults([]);
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(() => {
      searchJira(query, siteId)
        .then((found) => !cancelled && (setResults(found), setError(null), setActive(0)))
        .catch((e) => !cancelled && (setResults([]), setError(describeError(e))))
        .finally(() => !cancelled && setSearching(false));
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, siteId]);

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
          placeholder="Clé (PROJ-123), adresse du ticket ou recherche…"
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
          // eslint-disable-next-line no-restricted-syntax -- <select> natif, remplacé par <Select> de la suite (#69)
          <select
            className="select"
            value={siteId}
            onChange={(e) => setSiteId(e.target.value)}
            aria-label="Site Jira"
          >
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="jira-results" role="listbox">
        <p className="jira-results-label">
          {searching
            ? 'Recherche…'
            : query.trim()
              ? isReference
                ? 'Entrée pour afficher ce ticket'
                : 'Résultats'
              : 'Consultés récemment'}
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
          <p className="faint">Aucun ticket trouvé.</p>
        )}
      </div>
    </div>
  );
}

function JiraIssueView({ node, updateAttributes, deleteNode, selected }: NodeViewProps) {
  const reference = String(node.attrs.reference ?? '');
  const siteId = (node.attrs.siteId as string | null) ?? undefined;
  const status = node.attrs.status as Status;
  const issue = node.attrs.issue as JiraIssue | null;
  const ready = useJira((s) => s.enabled && s.sites.length > 0);
  const [editing, setEditing] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = (silent = false) => {
    if (silent) setRefreshing(true);
    resolveJira(reference, siteId)
      .then(
        (found) =>
          mounted.current &&
          updateAttributes({
            issue: found,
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
    // Ticket déjà affiché mais ancien : rechargé en arrière-plan, la carte reste visible.
    else if (status === 'ready' && Date.now() - Number(node.attrs.fetchedAt ?? 0) > STALE_AFTER)
      load(true);
    // Uniquement au montage et quand la référence change.
  }, [reference, ready, status === 'loading']);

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
          <JiraUnavailable />
        )}
      </NodeViewWrapper>
    );
  }

  const url = issue?.url ?? (/^https?:\/\//.test(reference) ? reference : null);

  return (
    <NodeViewWrapper className={`jira-block${selected ? ' selected' : ''}`} data-drag-handle>
      {issue ? (
        <JiraCard
          issue={issue}
          refreshing={refreshing || (status === 'loading' && !!issue)}
          onOpen={() => url && void openExternal(url)}
        />
      ) : status === 'loading' && ready ? (
        <div className="jira-card loading" contentEditable={false}>
          <div className="skeleton title" />
          <div className="skeleton" />
          <div className="skeleton short" />
        </div>
      ) : !ready ? (
        <JiraUnavailable />
      ) : null}
      {status === 'error' && (
        <p className="jira-error" contentEditable={false}>
          {issue ? 'Mise à jour impossible : ' : `${reference} : `}
          {String(node.attrs.error ?? 'erreur inconnue')}
        </p>
      )}
      <div className="link-block-actions" contentEditable={false}>
        {url && (
          <button
            className="icon-btn small"
            title="Ouvrir dans Jira"
            onClick={() => void openExternal(url)}
          >
            <ExternalLink size={14} />
          </button>
        )}
        <button
          className="icon-btn small"
          title="Copier la clé"
          onClick={() => void copyLink(issue?.key ?? reference)}
        >
          <Copy size={14} />
        </button>
        {ready && (
          <button className="icon-btn small" title="Actualiser" onClick={() => load(true)}>
            <RefreshCw size={14} className={refreshing ? 'spin' : ''} />
          </button>
        )}
        {ready && (
          <button
            className="icon-btn small"
            title="Changer de ticket"
            onClick={() => setEditing(true)}
          >
            <Pencil size={14} />
          </button>
        )}
        <button className="icon-btn small" title="Supprimer" onClick={deleteNode}>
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
