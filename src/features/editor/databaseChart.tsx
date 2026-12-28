import { mergeAttributes, Node } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { DatabaseChartView } from '@/features/dashboard/DatabaseChartView';
import { EMPTY_CHART, readChart } from '@/features/dashboard/embed';

/**
 * Graphique des lignes d'une base, dans un document (#21) : seul le réglage est gardé
 * (`DatabaseChartAttrs`), les chiffres sont recalculés par le cœur à l'affichage.
 */
export const DatabaseChart = Node.create({
  name: 'databaseChart',
  group: 'block',
  atom: true,
  draggable: true,

  addAttributes() {
    return Object.fromEntries(
      Object.entries(EMPTY_CHART).map(([name, value]) => [
        name,
        { default: value, rendered: false },
      ]),
    );
  },

  parseHTML() {
    return [
      {
        tag: 'div[data-type="database-chart"]',
        getAttrs: (el) => {
          try {
            return { ...readChart(JSON.parse(el.getAttribute('data-chart') ?? '{}')) };
          } catch {
            return { ...EMPTY_CHART };
          }
        },
      },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    // Le réglage entier dans un attribut : copié et collé, le bloc le garde.
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'database-chart',
        'data-chart': JSON.stringify(readChart(node.attrs)),
      }),
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(DatabaseChartView, {
      // Le choix de la base et la bulle du graphique gardent leurs clics et leur frappe.
      stopEvent: ({ event }) => !(event.type.startsWith('drag') || event.type === 'drop'),
    });
  },
});
