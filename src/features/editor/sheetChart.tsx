import { mergeAttributes, Node } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { SheetChartView } from '@/features/spreadsheet/SheetChartView';

/**
 * Graphique d'un tableur affiché dans un document (#20) : il suit les données du tableur, sans
 * copie. `pageId` : le tableur ; `chartId` : un de ses graphiques (toutes feuilles confondues).
 */
export const SheetChart = Node.create({
  name: 'sheetChart',
  group: 'block',
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      pageId: { default: null },
      chartId: { default: null },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'div[data-type="sheet-chart"]',
        getAttrs: (el) => ({
          pageId: el.getAttribute('data-page'),
          chartId: el.getAttribute('data-chart'),
        }),
      },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'sheet-chart',
        'data-page': node.attrs.pageId,
        'data-chart': node.attrs.chartId,
      }),
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(SheetChartView, {
      // Listes et bulles du graphique gardent leurs clics ; le bloc se glisse par sa poignée.
      stopEvent: ({ event }) => !(event.type.startsWith('drag') || event.type === 'drop'),
    });
  },
});
