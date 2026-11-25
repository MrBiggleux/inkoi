import { mergeAttributes, Node } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import {
  Clock,
  Copy,
  ExternalLink,
  MessageSquare,
  PanelRightOpen,
  Pencil,
  RefreshCw,
  Trash2,
  WifiOff,
} from 'lucide-react';
import { useEffect, useEffectEvent, useMemo, useRef, useState, useTransition } from 'react';
import type { Issue, IssueDetail } from '@bestiaire/connectors';
import { isMenuKey, openMenu, openMenuFrom, type MenuItem } from '@/bestiaire/contextMenu';
import { copyLink } from '@/components/LinkCard';
import { ConnectorMark } from '@/features/connectors/ConnectorMark';
import { LabelChip, StateIcon } from '@/features/github/IssueBits';
import { accountFor, formatIssueRef, parseIssueRef } from '@/features/github/issueRef';
import { pendingNumbers } from '@/features/github/issuesModel';
import { describeError, useLocale, useT } from '@/i18n';
import { githubRead, useGitHub } from '@/lib/github';
import { openExternal } from '@/lib/links';
import { useGitHubIssues } from '@/store/githubIssues';
import { useUiStore } from '@/store/ui';

type Status = 'loading' | 'ready' | 'error';

/** Au-delà, une issue affichée est discrètement relue à l'ouverture de la page. */
const STALE_AFTER = 10 * 60 * 1000;

/** Saisie d'une référence `owner/repo#123` ou d'une adresse d'issue. */
function IssueRefInput({
  initial,
  onPick,
  onCancel,
}: {
  initial: string;
  onPick: (reference: string, accountId: string) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const [text, setText] = useState(initial);
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    const ref = parseIssueRef(text);
    if (!ref) return setError(t('editor.github.invalid'));
    const account = accountFor(ref, useGitHub.getState().accounts);
    if (!account) return setError(t('editor.github.noAccount', { host: ref.host ?? '' }));
    onPick(formatIssueRef(ref), account.id);
  };

  return (
    <div className="gh-ref-input" contentEditable={false}>
      <ConnectorMark id="github" size={18} />
      <input
        className="input"
        autoFocus
        value={text}
        aria-label={t('editor.github.placeholder')}
        placeholder={t('editor.github.placeholder')}
        aria-invalid={error !== null}
        onChange={(e) => {
          setText(e.target.value);
          setError(null);
        }}
        onKeyDown={(e) => {
          // Les touches restent dans le champ au lieu de piloter l'éditeur.
          e.stopPropagation();
          if (e.key === 'Enter') {
            e.preventDefault();
            submit();
          } else if (e.key === 'Escape' || (e.key === 'Backspace' && !text)) onCancel();
        }}
      />
      <button type="button" className="btn small primary" onClick={submit}>
        {t('editor.github.show')}
      </button>
      {error && (
        <p className="link-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function GitHubIssueView({ editor, node, updateAttributes, deleteNode, selected }: NodeViewProps) {
  const t = useT();
  const locale = useLocale();
  const reference = String(node.attrs.reference ?? '');
  const status = node.attrs.status as Status;
  const issue = node.attrs.issue as Issue | null;
  const offline = node.attrs.offline === true;
  const fetchedAt = Number(node.attrs.fetchedAt ?? 0);
  const ready = useGitHub((s) => s.enabled && s.accounts.length > 0);
  const accounts = useGitHub((s) => s.accounts);
  const outbox = useGitHub((s) => s.outbox);
  const [editing, setEditing] = useState(false);
  // Astuce React : une transition asynchrone (React 19) tient `refreshing` à vrai tant que la
  // lecture dure, sans `setState` au début ni à la fin.
  const [refreshing, startRefresh] = useTransition();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const ref = useMemo(() => parseIssueRef(reference), [reference]);
  // Le compte enregistré dans le bloc ; s'il a été retiré, celui qui sert l'hôte.
  const accountId =
    accounts.find((a) => a.id === node.attrs.accountId)?.id ??
    (ref ? accountFor(ref, accounts)?.id : undefined);
  const pending = useMemo(
    () => !!ref && pendingNumbers(outbox, ref.repo).has(ref.number),
    [outbox, ref],
  );

  // Lecture gardée (C3.2) : sans réseau, la dernière réponse du cache revient, marquée
  // `offline` ; le bloc garde en plus sa propre copie, lisible même sans cache.
  const load = (silent = false) => {
    if (!ref) return;
    const task = async () => {
      try {
        const read = await githubRead<IssueDetail>('issue', {
          ...(accountId ? { accountId } : {}),
          repo: ref.repo,
          number: ref.number,
        });
        if (mounted.current)
          updateAttributes({
            issue: read.value.issue,
            accountId: accountId ?? null,
            status: 'ready',
            error: null,
            offline: read.offline,
            fetchedAt: Date.parse(read.fetchedAt) || Date.now(),
          });
      } catch (e) {
        if (mounted.current) updateAttributes({ status: 'error', error: describeError(e) });
      }
    };
    if (silent) startRefresh(task);
    else void task();
  };

  // Astuce React : `useEffectEvent` lit l'état du moment (statut, date) sans en faire des
  // dépendances : l'effet ne se relance qu'au montage et quand la référence ou l'accès changent.
  const loadIfNeeded = useEffectEvent(() => {
    if (status === 'loading') load();
    else if (status === 'ready' && (offline || Date.now() - fetchedAt > STALE_AFTER)) load(true);
  });
  const waiting = status === 'loading';
  useEffect(() => {
    if (reference && ready) loadIfNeeded();
  }, [reference, ready, waiting]);

  if (!reference || editing) {
    return (
      <NodeViewWrapper className="gh-block">
        {ready ? (
          <IssueRefInput
            initial={editing ? reference : ''}
            onPick={(next, account) => {
              setEditing(false);
              updateAttributes({
                reference: next,
                accountId: account,
                issue: next === reference ? issue : null,
                status: 'loading',
                error: null,
              });
            }}
            onCancel={() => (editing ? setEditing(false) : deleteNode())}
          />
        ) : (
          <p className="gh-block-note" contentEditable={false}>
            {t('editor.github.unavailable')}
          </p>
        )}
      </NodeViewWrapper>
    );
  }

  const url = issue?.url ?? null;
  const reveal = () => {
    if (!ref || !accountId) return;
    const { repo, number } = ref;
    // Changer de vue démonte l'éditeur : attendre que ProseMirror ait fini de traiter le clic.
    setTimeout(() => {
      useUiStore.getState().showGitHub();
      void useGitHubIssues.getState().reveal(accountId, repo, number);
    });
  };

  const menuItems = (): MenuItem[] => [
    ready && {
      label: t('editor.github.openInInkoi'),
      icon: <PanelRightOpen size={14} />,
      onClick: reveal,
    },
    url && {
      label: t('github.issues.openOnGitHub'),
      icon: <ExternalLink size={14} />,
      onClick: () => void openExternal(url),
    },
    ready && {
      label: t('editor.actions.refresh'),
      icon: <RefreshCw size={14} />,
      onClick: () => load(true),
    },
    {
      label: t('editor.github.copyRef'),
      icon: <Copy size={14} />,
      onClick: () => void copyLink(url ?? reference),
    },
    editor.isEditable && '-',
    ready &&
      editor.isEditable && {
        label: t('editor.github.change'),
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

  const stateText = !issue
    ? ''
    : issue.state === 'open'
      ? t('github.issues.state.open')
      : issue.stateReason === 'not-planned'
        ? t('github.issues.state.notPlanned')
        : t('github.issues.state.closed');

  return (
    <NodeViewWrapper
      className={`gh-block link-block${selected ? ' selected' : ''}`}
      data-drag-handle
      onContextMenu={(e: React.MouseEvent) => openMenu(e, menuItems())}
    >
      {issue ? (
        <div
          className={`gh-card ${issue.state}${refreshing ? ' refreshing' : ''}`}
          contentEditable={false}
          role="button"
          tabIndex={0}
          aria-label={`${reference} · ${issue.title} · ${stateText}`}
          onClick={ready ? reveal : undefined}
          onKeyDown={(e) => {
            if (isMenuKey(e)) {
              e.preventDefault();
              e.stopPropagation();
              openMenuFrom(e.currentTarget, menuItems());
            } else if (e.key === 'Enter' && ready) {
              e.preventDefault();
              reveal();
            }
          }}
        >
          <span className="gh-card-head">
            <StateIcon issue={issue} />
            <span className="gh-card-title">{issue.title}</span>
          </span>
          <span className="gh-card-meta">
            <span className="faint">
              {reference} · {stateText}
            </span>
            {issue.labels.map((l) => (
              <LabelChip key={l.name} label={l} />
            ))}
            {issue.assignees.length > 0 && (
              <span className="faint">{issue.assignees.map((a) => `@${a.login}`).join(', ')}</span>
            )}
            {issue.comments > 0 && (
              <span
                className="faint gh-card-comments"
                aria-label={t('github.issues.comments', { count: issue.comments })}
              >
                <MessageSquare size={12} aria-hidden /> {issue.comments}
              </span>
            )}
          </span>
          {(offline || pending || !ready) && (
            <span className="gh-card-meta">
              {offline && fetchedAt > 0 && (
                <span className="gh-offline">
                  <WifiOff size={12} aria-hidden />
                  {t('editor.github.offline', {
                    date: new Date(fetchedAt).toLocaleString(locale, {
                      dateStyle: 'short',
                      timeStyle: 'short',
                    }),
                  })}
                </span>
              )}
              {pending && (
                <span className="gh-pending">
                  <Clock size={12} aria-hidden /> {t('github.issues.pending')}
                </span>
              )}
              {!ready && <span className="faint">{t('editor.github.lastKnown')}</span>}
            </span>
          )}
        </div>
      ) : status === 'loading' && ready ? (
        <div className="gh-card loading" contentEditable={false}>
          <div className="skeleton title" />
          <div className="skeleton short" />
        </div>
      ) : (
        <p className="gh-block-note" contentEditable={false}>
          {ready ? reference : t('editor.github.unavailable')}
        </p>
      )}
      {status === 'error' && (
        <p className="link-error" contentEditable={false}>
          {issue
            ? t('editor.github.updateFailed')
            : t('editor.github.referenceFailed', { reference })}
          {String(node.attrs.error ?? '')}
        </p>
      )}
      <div className="link-block-actions" contentEditable={false}>
        {ready && (
          <button
            className="icon-btn small"
            title={t('editor.github.openInInkoi')}
            aria-label={t('editor.github.openInInkoi')}
            onClick={reveal}
          >
            <PanelRightOpen size={14} />
          </button>
        )}
        {url && (
          <button
            className="icon-btn small"
            title={t('github.issues.openOnGitHub')}
            aria-label={t('github.issues.openOnGitHub')}
            onClick={() => void openExternal(url)}
          >
            <ExternalLink size={14} />
          </button>
        )}
        {ready && (
          <button
            className="icon-btn small"
            title={t('editor.actions.refresh')}
            aria-label={t('editor.actions.refresh')}
            onClick={() => load(true)}
          >
            <RefreshCw size={14} className={refreshing ? 'spin' : ''} />
          </button>
        )}
        {ready && editor.isEditable && (
          <button
            className="icon-btn small"
            title={t('editor.github.change')}
            aria-label={t('editor.github.change')}
            onClick={() => setEditing(true)}
          >
            <Pencil size={14} />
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
 * Bloc « issue GitHub » : référence `owner/repo#n`, compte, et dernière version connue de
 * l'issue, enregistrée dans le document pour rester lisible hors ligne et dans les exports.
 */
export const GitHubIssueBlock = Node.create({
  name: 'githubIssue',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes() {
    return {
      reference: { default: '' },
      accountId: { default: null },
      status: { default: 'loading' },
      issue: { default: null },
      error: { default: null },
      offline: { default: false },
      fetchedAt: { default: null },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'div[data-github-issue]',
        getAttrs: (el) => {
          const ref = parseIssueRef((el as HTMLElement).getAttribute('data-github-issue') ?? '');
          return ref ? { reference: formatIssueRef(ref) } : false;
        },
      },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    const issue = node.attrs.issue as Issue | null;
    const label = issue ? `${node.attrs.reference} — ${issue.title}` : node.attrs.reference;
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-github-issue': issue?.url ?? node.attrs.reference,
      }),
      label,
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(GitHubIssueView, {
      // Clic sur la carte : il ouvre la vue Issues, qui démonte l'éditeur. ProseMirror ne traite
      // pas les évènements de la carte, du champ et des boutons (sinon il sélectionne le bloc et
      // ses menus relisent un éditeur déjà démonté) ; le glisser-déposer du bloc reste à lui.
      stopEvent: ({ event }) =>
        !event.type.startsWith('drag') &&
        event.type !== 'drop' &&
        event.target instanceof Element &&
        !!event.target.closest('.gh-card, .gh-ref-input, .link-block-actions'),
    });
  },
});
