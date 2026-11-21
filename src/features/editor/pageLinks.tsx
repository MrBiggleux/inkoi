import { Extension, mergeAttributes, Node, type Editor, type Range } from '@tiptap/core';
import { PluginKey } from '@tiptap/pm/state';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import Suggestion from '@tiptap/suggestion';
import { ArrowUpRight, CornerDownRight, FilePlus2 } from 'lucide-react';
import { useEffect } from 'react';
import { PageIcon } from '@/components/PageIcon';
import { coverStyle } from '@/features/cover/covers';
import { describeError, t, useT } from '@/i18n';
import type { PageSummary } from '@/lib/types';
import { toast } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import { useBacklinkSources } from './backlinks';
import { floatingMenu, normalize, type MenuChoice } from './floatingMenu';
import { columnsOf } from './pageDisplay';
import { usePagePreview } from './pagePreview';

// --- Page en cours ------------------------------------------------------------------------------

/** Identifiant de la page éditée, pour créer des sous-pages depuis l'éditeur. */
export const PageContext = Extension.create<{ pageId: string | null }, { pageId: string | null }>({
  name: 'pageContext',
  addOptions: () => ({ pageId: null }),
  addStorage() {
    return { pageId: this.options.pageId };
  },
});

export const currentPageId = (editor: Editor): string | null =>
  (editor.storage as unknown as Record<string, { pageId?: string | null }>).pageContext?.pageId ??
  null;

/** Titre affiché d'une page, avec un repli si elle n'a pas de nom. */
const titleOf = (page: PageSummary | undefined) =>
  page ? page.title || t('editor.untitled') : t('editor.pages.deleted');

/** Lien cliquable vers une page, à jour de son titre et de son icône. */
function PageChip({ pageId, block = false }: { pageId: string; block?: boolean }) {
  // Astuce React : le hook abonne la puce à la langue ; elle est redessinée quand elle change.
  const t = useT();
  const page = useWorkspace((s) => s.pages.find((p) => p.id === pageId));
  const open = useWorkspace((s) => s.open);
  return (
    <span
      className={`page-chip${block ? ' block' : ''}${page ? '' : ' missing'}`}
      role="link"
      tabIndex={0}
      title={
        page ? t('editor.pages.open', { title: titleOf(page) }) : t('editor.pages.deletedTitle')
      }
      onClick={() => page && open(page.id)}
      onKeyDown={(e) => e.key === 'Enter' && page && open(page.id)}
    >
      {page ? (
        <PageIcon kind={page.kind} icon={page.icon} size={block ? 18 : 14} />
      ) : (
        <ArrowUpRight size={14} />
      )}
      <span className="page-chip-title">{titleOf(page)}</span>
    </span>
  );
}

// --- Sous-page (bloc) ---------------------------------------------------------------------------

/**
 * Garde dans le document le titre actuel de la page liée : les exports (Markdown, PDF…)
 * l'affichent sans avoir besoin de l'arborescence.
 */
function useSyncedTitle(
  node: NodeViewProps['node'],
  updateAttributes: NodeViewProps['updateAttributes'],
) {
  const title = useWorkspace((s) => s.pages.find((p) => p.id === node.attrs.pageId)?.title);
  useEffect(() => {
    if (title !== undefined && title !== node.attrs.title) updateAttributes({ title });
  }, [title, node.attrs.title, updateAttributes]);
}

/** Carte d'une page (#317) : couverture, icône, titre et début du texte. */
function PageCard({ pageId }: { pageId: string }) {
  const t = useT();
  const page = useWorkspace((s) => s.pages.find((p) => p.id === pageId));
  const open = useWorkspace((s) => s.open);
  const preview = usePagePreview(pageId, page?.updatedAt, !!page);
  return (
    <div
      className={`page-card${page ? '' : ' missing'}`}
      role="link"
      tabIndex={0}
      title={
        page ? t('editor.pages.open', { title: titleOf(page) }) : t('editor.pages.deletedTitle')
      }
      onClick={() => page && open(page.id)}
      onKeyDown={(e) => e.key === 'Enter' && page && open(page.id)}
    >
      {preview?.cover && <div className="page-card-cover" style={coverStyle(preview.cover)} />}
      <div className="page-card-body">
        <div className="page-card-title">
          {page ? (
            <PageIcon kind={page.kind} icon={page.icon} size={18} />
          ) : (
            <ArrowUpRight size={16} />
          )}
          <span>{titleOf(page)}</span>
        </div>
        {preview?.excerpt && <p className="page-card-excerpt">{preview.excerpt}</p>}
      </div>
    </div>
  );
}

function PageLinkView({ node, updateAttributes, selected }: NodeViewProps) {
  useSyncedTitle(node, updateAttributes);
  const card = node.attrs.display === 'card';
  return (
    <NodeViewWrapper
      className={`page-link-block${card ? ' as-card' : ''}${selected ? ' selected' : ''}`}
      data-drag-handle
      contentEditable={false}
    >
      {card ? (
        <PageCard pageId={node.attrs.pageId} />
      ) : (
        <PageChip pageId={node.attrs.pageId} block />
      )}
    </NodeViewWrapper>
  );
}

/** Bloc « page » : une sous-page (ou toute autre page) affichée comme une ligne ou une carte. */
export const PageLinkBlock = Node.create({
  name: 'pageLink',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes: () => ({
    pageId: { default: null },
    title: { default: '' },
    display: {
      default: 'link',
      parseHTML: (el) => (el.getAttribute('data-display') === 'card' ? 'card' : 'link'),
      renderHTML: (a) => (a.display === 'card' ? { 'data-display': 'card' } : {}),
    },
    columns: {
      default: 1,
      parseHTML: (el) => columnsOf(el.getAttribute('data-card-columns')),
      renderHTML: (a) =>
        columnsOf(a.columns) > 1 ? { 'data-card-columns': columnsOf(a.columns) } : {},
    },
  }),
  parseHTML: () => [
    {
      tag: 'div[data-page-link]',
      getAttrs: (el) => ({ pageId: el.getAttribute('data-page-link') }),
    },
  ],
  renderHTML: ({ node, HTMLAttributes }) => [
    'div',
    mergeAttributes(HTMLAttributes, { 'data-page-link': node.attrs.pageId }),
    node.attrs.title || t('editor.pages.fallback'),
  ],
  addNodeView() {
    // Les attributs posés sur l'enveloppe extérieure placent les cartes en grille (editor.css).
    return ReactNodeViewRenderer(PageLinkView, {
      attrs: ({ node }) => ({
        'data-display': node.attrs.display === 'card' ? 'card' : 'link',
        'data-card-columns': String(columnsOf(node.attrs.columns)),
      }),
    });
  },
});

/** Crée une sous-page de la page éditée, insère son lien, enregistre puis l'ouvre. */
export async function createSubpage(editor: Editor, range?: Range, title = '') {
  const parentId = currentPageId(editor);
  const { create, update, open } = useWorkspace.getState();
  try {
    const child = await create('document', parentId, { title }, { open: false });
    const chain = editor.chain().focus();
    (range ? chain.deleteRange(range) : chain)
      .insertContent({ type: 'pageLink', attrs: { pageId: child.id, title } })
      .run();
    // Enregistré tout de suite : l'éditeur va se fermer en ouvrant la sous-page.
    if (parentId) await update(parentId, { content: editor.getJSON() });
    open(child.id);
  } catch (e) {
    toast(t('editor.pages.subpageFailed', { error: describeError(e) }), 'error');
  }
}

// --- Mention d'une page (en ligne, « [[ ») ------------------------------------------------------

function PageMentionView({ node, updateAttributes }: NodeViewProps) {
  useSyncedTitle(node, updateAttributes);
  return (
    <NodeViewWrapper as="span" className="page-mention">
      <PageChip pageId={node.attrs.pageId} />
    </NodeViewWrapper>
  );
}

interface PageChoice extends MenuChoice {
  pageId?: string;
  create?: string;
}

/** Pages proposées pour « [[ » : titre ou chemin correspondant, les plus récentes d'abord. */
export function pageChoices(
  pages: PageSummary[],
  query: string,
  currentId: string | null,
): PageChoice[] {
  const q = normalize(query.trim());
  const found: PageChoice[] = pages
    .filter((p) => p.id !== currentId && normalize(p.title || t('editor.untitled')).includes(q))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 8)
    .map((p) => ({
      key: p.id,
      pageId: p.id,
      title: p.title || t('editor.untitled'),
      hint: pages.find((parent) => parent.id === p.parentId)?.title,
      icon: <PageIcon kind={p.kind} icon={p.icon} size={16} />,
      group: t('editor.pages.group'),
    }));
  if (query.trim()) {
    found.push({
      key: 'create',
      create: query.trim(),
      title: t('editor.pages.create', { title: query.trim() }),
      hint: t('editor.pages.createHint'),
      icon: <FilePlus2 size={16} />,
      group: t('editor.pages.newGroup'),
    });
  }
  return found;
}

/** Mention d'une page dans le texte, insérée avec « [[ » ou la commande « / Lien vers une page ». */
export const PageMention = Node.create({
  name: 'pageMention',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes: () => ({ pageId: { default: null }, title: { default: '' } }),
  parseHTML: () => [
    {
      tag: 'span[data-page-mention]',
      getAttrs: (el) => ({
        pageId: el.getAttribute('data-page-mention'),
        title: el.textContent ?? '',
      }),
    },
  ],
  renderHTML: ({ node, HTMLAttributes }) => [
    'span',
    mergeAttributes(HTMLAttributes, { 'data-page-mention': node.attrs.pageId }),
    node.attrs.title || t('editor.pages.fallback'),
  ],
  renderText: ({ node }) => `[[${node.attrs.title || t('editor.pages.fallback')}]]`,

  addNodeView() {
    return ReactNodeViewRenderer(PageMentionView);
  },

  addProseMirrorPlugins() {
    return [
      Suggestion<PageChoice, PageChoice>({
        editor: this.editor,
        pluginKey: new PluginKey('pageMentionSuggestion'),
        char: '[[',
        allowSpaces: true,
        items: ({ query, editor }) =>
          pageChoices(useWorkspace.getState().pages, query, currentPageId(editor)),
        command: ({ editor, range, props }) => {
          if (props.create) {
            void createMentionedPage(editor, range, props.create);
            return;
          }
          const title =
            useWorkspace.getState().pages.find((p) => p.id === props.pageId)?.title ?? '';
          editor
            .chain()
            .focus()
            .deleteRange(range)
            .insertContent([
              { type: 'pageMention', attrs: { pageId: props.pageId, title } },
              { type: 'text', text: ' ' },
            ])
            .run();
        },
        render: floatingMenu<PageChoice>(() => t('editor.pages.empty')),
      }),
    ];
  },
});

/** « Créer “Titre” » depuis « [[ » : nouvelle sous-page, mentionnée sans quitter la page en cours. */
export async function createMentionedPage(editor: Editor, range: Range, title: string) {
  const { create } = useWorkspace.getState();
  const page = await create('document', currentPageId(editor), { title }, { open: false });
  editor
    .chain()
    .focus()
    .deleteRange(range)
    .insertContent([
      { type: 'pageMention', attrs: { pageId: page.id, title } },
      { type: 'text', text: ' ' },
    ])
    .run();
}

// --- Rétroliens ---------------------------------------------------------------------------------

/** Pages qui mentionnent celle-ci, affichées sous le document (« Rétroliens »). */
export function Backlinks({ pageId }: { pageId: string }) {
  const t = useT();
  const sources = useBacklinkSources(pageId);
  if (!sources?.length) return null;
  return (
    <section className="backlinks" contentEditable={false}>
      <h4>
        <CornerDownRight size={13} /> {t('editor.pages.backlinks', { count: sources.length })}
      </h4>
      <div className="backlinks-list">
        {sources.map((id) => (
          <PageChip key={id} pageId={id} />
        ))}
      </div>
    </section>
  );
}

export const pageLinkExtensions = [PageLinkBlock, PageMention];
