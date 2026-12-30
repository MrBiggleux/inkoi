/* eslint-disable react-refresh/only-export-components */
// Bloc « aperçu de lien » tel que publié dans la 0.2.0-beta.1 (`origin/main` à 05bfa145), sans
// disposition ni textes du site : l'appareil resté sur une version d'avant, monté avec sa vue dans
// `linkPreview.test.tsx`. Copie fidèle, à ne pas corriger : seul le nom exporté change.

import { mergeAttributes, Node } from '@tiptap/core';
import { githubIssueIn } from '@/features/github/issueRef';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { Copy, ExternalLink, Frame, Link2, Link2Off, RefreshCw, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { copyLink, LinkCard } from '@/components/LinkCard';
import { toEmbed } from '@/lib/embed';
import { confluenceReferenceIn } from '@/lib/confluence';
import { jiraReferenceIn } from '@/lib/jira';
import { basicPreview, fetchLinkPreview, openExternal, toUrl, type LinkPreview } from '@/lib/links';
import { useT } from '@/i18n';

type Status = 'loading' | 'ready' | 'error';

const PREVIEW_ATTRS = ['title', 'description', 'image', 'siteName', 'favicon', 'kind'] as const;

function EmptyLink({
  onSubmit,
  onCancel,
}: {
  onSubmit: (url: string) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const [value, setValue] = useState('');
  const url = toUrl(value);
  return (
    <div className="link-empty" contentEditable={false}>
      <Link2 size={16} />
      <input
        autoFocus
        value={value}
        placeholder={t('editor.links.placeholder')}
        onChange={(e) => setValue(e.target.value)}
        // Les touches restent dans le champ au lieu de piloter l'éditeur.
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter' && url) onSubmit(url);
          if (e.key === 'Escape' || (e.key === 'Backspace' && !value)) onCancel();
        }}
      />
      <button className="btn small primary" disabled={!url} onClick={() => url && onSubmit(url)}>
        {t('editor.links.createPreview')}
      </button>
    </div>
  );
}

/** Vue du bloc : saisie de l'adresse, chargement, puis carte enrichie et ses actions. */
function LinkPreviewView({
  node,
  updateAttributes,
  deleteNode,
  editor,
  getPos,
  selected,
}: NodeViewProps) {
  const t = useT();
  const url = String(node.attrs.url ?? '');
  const status = node.attrs.status as Status;

  useEffect(() => {
    if (!url || status !== 'loading') return;
    let cancelled = false;
    fetchLinkPreview(url)
      .then((preview) => !cancelled && updateAttributes({ ...pick(preview), status: 'ready' }))
      .catch(() => !cancelled && updateAttributes({ ...pick(basicPreview(url)), status: 'error' }));
    return () => {
      cancelled = true;
    };
  }, [url, status, updateAttributes]);

  if (!url) {
    return (
      <NodeViewWrapper className="link-block">
        <EmptyLink
          onSubmit={(value) => updateAttributes({ url: value, status: 'loading' })}
          onCancel={deleteNode}
        />
      </NodeViewWrapper>
    );
  }

  const preview: LinkPreview = {
    url,
    ...Object.fromEntries(PREVIEW_ATTRS.map((key) => [key, node.attrs[key]])),
  };

  /** Remplace le bloc par un simple lien dans un paragraphe. */
  const toInlineLink = () => {
    const pos = getPos();
    if (typeof pos !== 'number') return;
    editor
      .chain()
      .focus()
      .insertContentAt(
        { from: pos, to: pos + node.nodeSize },
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: preview.title || url,
              marks: [{ type: 'link', attrs: { href: url } }],
            },
          ],
        },
      )
      .run();
  };

  return (
    <NodeViewWrapper className={`link-block${selected ? ' selected' : ''}`} data-drag-handle>
      <LinkCard
        preview={preview}
        loading={status === 'loading'}
        onOpen={() => void openExternal(url)}
      />
      <div className="link-block-actions" contentEditable={false}>
        <button
          className="icon-btn small"
          title={t('editor.actions.open')}
          onClick={() => void openExternal(url)}
        >
          <ExternalLink size={14} />
        </button>
        <button
          className="icon-btn small"
          title={t('editor.actions.copyLink')}
          onClick={() => void copyLink(url)}
        >
          <Copy size={14} />
        </button>
        <button
          className="icon-btn small"
          title={t('editor.links.refreshPreview')}
          onClick={() => {
            void fetchLinkPreview(url, true).catch(() => undefined);
            updateAttributes({ status: 'loading' });
          }}
        >
          <RefreshCw size={14} />
        </button>
        {toEmbed(url) && (
          <button
            className="icon-btn small"
            title={t('editor.links.embedPlayer', { provider: toEmbed(url)!.provider })}
            onClick={() => {
              const pos = getPos();
              if (typeof pos === 'number')
                editor
                  .chain()
                  .focus()
                  .insertContentAt(
                    { from: pos, to: pos + node.nodeSize },
                    { type: 'embed', attrs: { url } },
                  )
                  .run();
            }}
          >
            <Frame size={14} />
          </button>
        )}
        <button
          className="icon-btn small"
          title={t('editor.links.toInline')}
          onClick={toInlineLink}
        >
          <Link2Off size={14} />
        </button>
        <button className="icon-btn small" title={t('editor.actions.delete')} onClick={deleteNode}>
          <Trash2 size={14} />
        </button>
      </div>
      {status === 'error' && <p className="link-error">{t('editor.links.unavailable')}</p>}
    </NodeViewWrapper>
  );
}

const pick = (preview: LinkPreview) => ({
  url: preview.url,
  ...Object.fromEntries(PREVIEW_ATTRS.map((key) => [key, preview[key] ?? null])),
});

/** Remplace la ligne vide du curseur par un bloc, suivi d'un paragraphe où continuer à écrire. */
function insertBlock(view: EditorView, block: PMNode) {
  const { state } = view;
  const { $from } = state.selection;
  const start = $from.before();
  const tr = state.tr.replaceWith(start, $from.after(), [
    block,
    state.schema.nodes.paragraph.create(),
  ]);
  tr.setSelection(TextSelection.near(tr.doc.resolve(start + block.nodeSize + 1)));
  view.dispatch(tr.scrollIntoView());
}

/**
 * Bloc « aperçu de lien » (signet) : titre, description et image de la page,
 * enregistrés dans le document pour rester affichables hors-ligne.
 */
export const LinkPreviewBlockBefore = Node.create({
  name: 'linkPreview',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes() {
    return {
      url: { default: '' },
      status: { default: 'loading' },
      ...Object.fromEntries(PREVIEW_ATTRS.map((key) => [key, { default: null }])),
    };
  },

  parseHTML() {
    return [
      {
        tag: 'div[data-link-preview]',
        getAttrs: (el) => ({ url: (el as HTMLElement).getAttribute('data-url') ?? '' }),
      },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, { 'data-link-preview': '', 'data-url': node.attrs.url }),
      node.attrs.title ?? node.attrs.url,
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(LinkPreviewView);
  },

  addProseMirrorPlugins() {
    const type = this.type;
    return [
      new Plugin({
        key: new PluginKey('linkPaste'),
        props: {
          // Coller une adresse : aperçu dans une ligne vide, lien sur une sélection, lien dans le texte sinon.
          // Une adresse de ticket d'un site Jira configuré, ou une clé seule (PROJ-123), donne une carte Jira ;
          // une adresse de page d'un site Confluence configuré, une carte de la page ; une adresse
          // d'issue ou `owner/repo#n` d'un compte GitHub configuré, une carte de l'issue.
          handlePaste: (view, event) => {
            const text = event.clipboardData?.getData('text/plain') ?? '';
            const { state } = view;
            const { $from, empty, from, to } = state.selection;
            const parent = $from.parent;
            const emptyLine =
              empty &&
              parent.type.name === 'paragraph' &&
              parent.content.size === 0 &&
              $from.depth === 1;
            const jira = jiraReferenceIn(text);
            if (jira && emptyLine && state.schema.nodes.jiraIssue) {
              insertBlock(
                view,
                state.schema.nodes.jiraIssue.create({ reference: jira, status: 'loading' }),
              );
              return true;
            }
            const github = githubIssueIn(text);
            if (github && emptyLine && state.schema.nodes.githubIssue) {
              insertBlock(
                view,
                state.schema.nodes.githubIssue.create({ ...github, status: 'loading' }),
              );
              return true;
            }
            const confluence = confluenceReferenceIn(text);
            if (confluence && emptyLine && state.schema.nodes.confluencePage) {
              insertBlock(
                view,
                state.schema.nodes.confluencePage.create({
                  reference: confluence,
                  status: 'loading',
                }),
              );
              return true;
            }
            const url = toUrl(text);
            const linkMark = view.state.schema.marks.link;
            if (!url || !linkMark) return false;
            const mark = linkMark.create({ href: url });
            if (!empty) {
              view.dispatch(state.tr.addMark(from, to, mark));
              return true;
            }
            if (emptyLine) {
              insertBlock(view, type.create({ url, status: 'loading' }));
              return true;
            }
            view.dispatch(
              state.tr.replaceSelectionWith(state.schema.text(text.trim(), [mark]), false),
            );
            return true;
          },
        },
      }),
    ];
  },
});
