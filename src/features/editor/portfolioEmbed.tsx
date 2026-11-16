import { mergeAttributes, Node } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { PortfolioEmbedView } from '@/features/portfolio/PortfolioEmbedView';

/** Portfolio existant (images, vidéos, liens…) affiché au milieu d'un document. */
export const PortfolioEmbed = Node.create({
  name: 'portfolioView',
  group: 'block',
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      pageId: { default: null },
      /** Type d'éléments affichés seulement (`image`…), ou tous. */
      kind: { default: null },
      limit: { default: 12 },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'div[data-type="portfolio-view"]',
        getAttrs: (el) => ({ pageId: el.getAttribute('data-page') }),
      },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'portfolio-view',
        'data-page': node.attrs.pageId,
      }),
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(PortfolioEmbedView, {
      // Listes, boutons et visionneuse gardent leurs touches et leurs clics.
      stopEvent: ({ event }) => !(event.type.startsWith('drag') || event.type === 'drop'),
    });
  },
});
