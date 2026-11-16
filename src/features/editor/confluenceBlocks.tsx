import { mergeAttributes, Node } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { lazy, Suspense } from 'react';
import { t } from '@/i18n';
import type { ConfluencePage } from '@/lib/confluence';

// Vues chargées à la demande : une page sans bloc Confluence ne charge pas leur code.
const ConfluenceListView = lazy(() =>
  import('@/features/confluence/ConfluenceListView').then((m) => ({
    default: m.ConfluenceListView,
  })),
);
const ConfluencePageView = lazy(() =>
  import('@/features/confluence/ConfluencePageView').then((m) => ({
    default: m.ConfluencePageView,
  })),
);

const Loading = () => (
  <NodeViewWrapper className="jira-block">
    <div className="jira-card loading" contentEditable={false}>
      <div className="skeleton title" />
      <div className="skeleton" />
    </div>
  </NodeViewWrapper>
);

function LazyListView(props: NodeViewProps) {
  return (
    <Suspense fallback={<Loading />}>
      <ConfluenceListView {...props} />
    </Suspense>
  );
}

function LazyPageView(props: NodeViewProps) {
  return (
    <Suspense fallback={<Loading />}>
      <ConfluencePageView {...props} />
    </Suspense>
  );
}

/**
 * Bloc « Pages Confluence » : favorites ou suivies. Le dernier résultat est enregistré dans le
 * document (affichage hors ligne, exports).
 */
export const ConfluenceListBlock = Node.create({
  name: 'confluenceList',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes() {
    return {
      /** `favourites` ou `watched`. */
      kind: { default: 'favourites' },
      siteId: { default: null },
      /** `{ pages, truncated, fetchedAt }` : dernier résultat connu. */
      result: { default: null },
      error: { default: null },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-confluence-list]' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const pages = (node.attrs.result as { pages: ConfluencePage[] } | null)?.pages ?? [];
    return [
      'div',
      mergeAttributes(HTMLAttributes, { 'data-confluence-list': node.attrs.kind }),
      pages.map((p) => p.title).join('\n') || t('editor.confluence.listFallback'),
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(LazyListView);
  },
});

/** Bloc « page Confluence » : adresse et dernière version connue de la page. */
export const ConfluencePageBlock = Node.create({
  name: 'confluencePage',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes() {
    return {
      reference: { default: '' },
      siteId: { default: null },
      status: { default: 'loading' },
      page: { default: null },
      error: { default: null },
      fetchedAt: { default: null },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'div[data-confluence]',
        getAttrs: (el) => ({
          reference: (el as HTMLElement).getAttribute('data-confluence') ?? '',
        }),
      },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    const page = node.attrs.page as ConfluencePage | null;
    return [
      'div',
      mergeAttributes(HTMLAttributes, { 'data-confluence': page?.url ?? node.attrs.reference }),
      page?.title ?? node.attrs.reference,
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(LazyPageView);
  },
});
