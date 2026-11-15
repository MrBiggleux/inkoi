import { Extension, mergeAttributes, Node, type Editor, type Range } from '@tiptap/core';
import { PluginKey } from '@tiptap/pm/state';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import Suggestion from '@tiptap/suggestion';
import { ArrowUpRight, CornerDownRight, FilePlus2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { PageIcon } from '@/components/PageIcon';
import { describeError, t, useT } from '@/i18n';
import { backend } from '@/lib/backend';
import type { PageSummary } from '@/lib/types';
import { toast } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import { floatingMenu, normalize, type MenuChoice } from './floatingMenu';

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

function PageLinkView({ node, updateAttributes, selected }: NodeViewProps) {
  useSyncedTitle(node, updateAttributes);
  return (
    <NodeViewWrapper
      className={`page-link-block${selected ? ' selected' : ''}`}
      data-drag-handle
      contentEditable={false}
    >
      <PageChip pageId={node.attrs.pageId} block />
    </NodeViewWrapper>
  );
}

/** Bloc « page » : une sous-page (ou toute autre page) affichée comme une ligne cliquable. */
export const PageLinkBlock = Node.create({
  name: 'pageLink',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes: () => ({ pageId: { default: null }, title: { default: '' } }),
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
    return ReactNodeViewRenderer(PageLinkView);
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

/** Identifiants des pages citées par un document (mentions et blocs « page »). */
export function linkedPageIds(content: unknown): Set<string> {
  const ids = new Set<string>();
  const visit = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    const n = node as { type?: string; attrs?: { pageId?: unknown }; content?: unknown[] };
    if ((n.type === 'pageMention' || n.type === 'pageLink') && typeof n.attrs?.pageId === 'string')
      ids.add(n.attrs.pageId);
    n.content?.forEach(visit);
  };
  visit(content);
  return ids;
}

/** Pages qui mentionnent celle-ci, affichées sous le document (« Rétroliens »). */
export function Backlinks({ pageId }: { pageId: string }) {
  const t = useT();
  const pages = useWorkspace((s) => s.pages);
  const [sources, setSources] = useState<string[] | null>(null);
  const documents = pages.filter((p) => p.kind === 'document' && p.id !== pageId);
  // Recalculé quand une page change (ajout, renommage, modification).
  const stamp = documents.map((p) => p.updatedAt).join();

  useEffect(() => {
    let cancelled = false;
    void Promise.all(documents.map((p) => backend.getPage(p.id).catch(() => null))).then(
      (loaded) => {
        if (cancelled) return;
        setSources(
          loaded.filter((p) => p && linkedPageIds(p.content).has(pageId)).map((p) => p!.id),
        );
      },
    );
    return () => {
      cancelled = true;
    };
    // `documents` est dérivé de `pages` : `stamp` suffit à détecter un changement.
  }, [pageId, stamp]);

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
