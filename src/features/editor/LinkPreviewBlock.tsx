import { mergeAttributes, Node } from '@tiptap/core';
import { githubIssueIn } from '@/features/github/issueRef';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import {
  Copy,
  ExternalLink,
  Frame,
  Link2,
  Link2Off,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { copyLink, LinkCard } from '@/components/LinkCard';
import { toEmbed } from '@/lib/embed';
import { confluenceReferenceIn } from '@/lib/confluence';
import { jiraReferenceIn } from '@/lib/jira';
import { fetchLinkPreview, knownPreview, openExternal, toUrl, type LinkPreview } from '@/lib/links';
import { useLayout } from '@/store/layout';
import { isDecoration } from './blockFormat';
import {
  linkLayoutOf,
  lostSiteTexts,
  PREVIEW_PENDING,
  shownTexts,
  wantsPreview,
  withPreview,
} from '@/lib/linkLayout';
import { LinkPlayer } from './LinkPlayer';
import { linkPreviewToParagraph } from './linkLayout';
import { useRetrySignal } from './retrySignal';
import { useEditable } from './useEditable';
import { useOnScreen } from './useOnScreen';
import { useT } from '@/i18n';

/** `pending` : aperçu à charger (`@/lib/linkLayout`) ; `loading` : le même, écrit avant ce lot. */
type Status = 'loading' | 'pending' | 'ready' | 'error';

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
  const ref = useRef<HTMLDivElement>(null);
  const selectedAtPress = useRef(false);
  // L'éditeur est-il modifiable, à l'instant ? Une action de l'IA, « Alléger » ou une version
  // affichée le rendent non modifiable : rien ne s'y charge ni ne s'y écrit, et la carte repart
  // d'elle-même quand il le redevient (la réponse vient alors du cache).
  const editable = useEditable(editor);
  // Aperçu à charger (`pending`, `loading` d'une version d'avant, ou notes du site retirées par
  // elle) : quand le bloc arrive à l'écran, et seulement dans un éditeur modifiable (rien ne
  // s'écrit dans une page en lecture seule ou une version affichée).
  const toLoad = editable && !!url && (wantsPreview(status) || lostSiteTexts(node.attrs));
  const visible = useOnScreen(ref, toLoad);
  // Actualisation demandée sur cet appareil : un état local, jamais écrit dans le document (une
  // version d'avant prendrait un `loading` synchronisé pour un ordre de recharger, et remplacerait
  // alors le titre saisi par celui du site).
  const [refreshing, setRefreshing] = useState(false);
  // Échecs, eux aussi locaux : hors ligne, la carte garde son état et montre ce qu'elle a (titre
  // importé, domaine) ; elle retente à son prochain passage à l'écran (`fetchLinkPreview` espace les
  // essais), au retour du réseau ou sur la fenêtre (`useRetrySignal`). Seule une
  // actualisation demandée dit, ici, que la page n'a pas pu être lue (pour cette adresse).
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const [refreshFailedUrl, setRefreshFailedUrl] = useState<string | null>(null);
  // Adresse dont une première tentative s'est conclue (ou dont l'issue est déjà connue de
  // `links.ts` : réponse en cache, échec récent).
  const [settledUrl, setSettledUrl] = useState(() => (knownPreview(url) ? url : null));
  const retry = useRetrySignal(toLoad && failedUrl === url && !refreshing);
  // Décoration Focus ou Bloc (`blockFormat.ts`) : posée sur l'enveloppe du bloc dans le document,
  // comme sur un paragraphe, pour que des blocs voisins décorés pareil forment un seul ensemble.
  const decoration = isDecoration(node.attrs.decoration);
  useLayoutEffect(() => {
    const outer = ref.current?.parentElement;
    if (!outer) return;
    if (decoration) outer.setAttribute('data-decoration', decoration);
    else outer.removeAttribute('data-decoration');
  }, [decoration, url]);
  // Une tentative par passage à l'écran, par signal de nouvel essai ou par actualisation : l'effet
  // ne repart que quand l'un d'eux change.
  // Rien, pas même une actualisation demandée, dans un éditeur non modifiable : elle reprend quand
  // il le redevient.
  const load = !!url && editable && (refreshing || (toLoad && visible));
  // Squelette : pendant une actualisation demandée, ou pendant la première tentative d'un aperçu à
  // charger qui n'a encore rien à montrer ; une carte qui a un titre ou une image les garde.
  const hasContent = !!(shownTexts(node.attrs).title || node.attrs.image);
  const skeleton =
    refreshing || (load && wantsPreview(status) && !hasContent && settledUrl !== url);

  useEffect(() => {
    if (!load) return;
    let cancelled = false;
    fetchLinkPreview(url, refreshing)
      .then((preview) => {
        // Éditeur devenu non modifiable entre-temps : l'effet est annulé, rien n'est écrit, et la
        // carte repart quand il redevient modifiable.
        if (cancelled) return;
        setSettledUrl(url);
        setRefreshing(false);
        updateAttributes({ ...withPreview(preview), status: 'ready' });
        setFailedUrl(null);
        setRefreshFailedUrl(null);
      })
      .catch(() => {
        if (cancelled) return;
        setSettledUrl(url);
        setFailedUrl(url);
        if (refreshing) setRefreshFailedUrl(url);
        setRefreshing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [load, url, refreshing, retry, updateAttributes, editor]);

  if (!url) {
    return (
      <NodeViewWrapper className="link-block">
        <EmptyLink
          onSubmit={(value) => updateAttributes({ url: value, status: PREVIEW_PENDING })}
          onCancel={deleteNode}
        />
      </NodeViewWrapper>
    );
  }

  const preview: LinkPreview = {
    url,
    ...Object.fromEntries(PREVIEW_ATTRS.map((key) => [key, node.attrs[key]])),
    ...shownTexts(node.attrs),
  };
  const layout = linkLayoutOf(node.attrs);
  const embed = toEmbed(url);

  const select = () => {
    const pos = getPos();
    if (typeof pos === 'number') editor.chain().focus().setNodeSelection(pos).run();
  };
  /** Sélectionne le bloc et ouvre l'onglet Format, où se règlent disposition et textes. */
  const showFormat = () => {
    select();
    useLayout.getState().show('format');
  };
  // Écran tactile : pas de survol pour montrer les actions ; un premier toucher sélectionne la
  // carte (ses actions paraissent dessous), le suivant l'ouvre. La sélection se lit au toucher :
  // ProseMirror sélectionne le bloc avant le clic.
  const open = () => {
    const touch = editable && window.matchMedia?.('(hover: none)').matches;
    if (touch && !selectedAtPress.current) select();
    else void openExternal(url);
  };

  return (
    <NodeViewWrapper
      ref={ref}
      className={`link-block layout-${layout}${selected ? ' selected' : ''}`}
      data-drag-handle
      onPointerDown={() => {
        selectedAtPress.current = selected;
      }}
    >
      {layout === 'player' && embed ? (
        <LinkPlayer preview={preview} embed={embed} />
      ) : (
        <LinkCard
          preview={preview}
          loading={skeleton}
          look={layout === 'player' ? undefined : layout}
          onOpen={open}
        />
      )}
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
        {editable && (
          <>
            <button
              className="icon-btn small"
              title={t('editor.links.refreshPreview')}
              disabled={refreshing}
              onClick={() => setRefreshing(true)}
            >
              <RefreshCw size={14} />
            </button>
            {embed && layout !== 'player' && (
              <button
                className="icon-btn small"
                title={t('editor.links.embedPlayer', { provider: embed.provider })}
                onClick={() => updateAttributes({ layout: 'player' })}
              >
                <Frame size={14} />
              </button>
            )}
            <button
              className="icon-btn small"
              title={t('editor.links.format')}
              aria-label={t('editor.links.format')}
              onClick={showFormat}
            >
              <SlidersHorizontal size={14} />
            </button>
            <button
              className="icon-btn small"
              title={t('editor.links.toInline')}
              onClick={() => {
                const pos = getPos();
                if (typeof pos !== 'number') return;
                editor.chain().setNodeSelection(pos).run();
                linkPreviewToParagraph(editor);
              }}
            >
              <Link2Off size={14} />
            </button>
            <button
              className="icon-btn small"
              title={t('editor.actions.delete')}
              onClick={deleteNode}
            >
              <Trash2 size={14} />
            </button>
          </>
        )}
      </div>
      {/* `error` : écrit par une version d'avant ce lot ; celle-ci ne l'écrit plus. */}
      {(status === 'error' || refreshFailedUrl === url) && (
        <p className="link-error">{t('editor.links.unavailable')}</p>
      )}
    </NodeViewWrapper>
  );
}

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
export const LinkPreviewBlock = Node.create({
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
      // Disposition choisie (`linkLayout.ts`) ; `null` : celle d'avant ce choix.
      layout: { default: null },
      // Derniers titre et description reçus du site : un texte qui en diffère a été saisi.
      siteTitle: { default: null },
      siteDescription: { default: null },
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
            // Ligne vide de la page ou d'un conteneur (encadré, bloc dépliant, citation, colonne,
            // cellule, suite d'un élément de liste) : là où le schéma accepte la carte à la place
            // du paragraphe. Pas la première ligne d'un élément de liste, qui reste un paragraphe :
            // l'adresse y devient un lien dans le texte.
            const index = $from.depth > 0 ? $from.index($from.depth - 1) : 0;
            const emptyLine =
              empty &&
              parent.type.name === 'paragraph' &&
              parent.content.size === 0 &&
              $from.depth > 0 &&
              $from.node($from.depth - 1).canReplaceWith(index, index + 1, type);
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
              insertBlock(view, type.create({ url, status: PREVIEW_PENDING }));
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
