import type { Messages } from '../../index';

export const panels: Messages['panels'] = {
  pages: { title: 'Pages' },
  tasks: { title: 'Tasks' },
  outline: {
    title: 'Outline',
    empty: 'No heading in this document. Add one with “#” at the start of a line.',
    noDocument: 'The outline shows the headings of an open document.',
  },
  backlinks: {
    title: 'Backlinks',
    empty: 'No page mentions this one. Mention it elsewhere with “[[”.',
    noPage: 'Open a page to see the ones that mention it.',
    loading: 'Looking for pages that mention this one…',
  },
  appearance: {
    title: 'Appearance',
    menu: 'Appearance…',
    noPage: 'Open a page, a notebook or a folder to choose its appearance.',
    intro: 'For “{title}” only. A setting left on “Theme” follows the app theme.',
    theme: 'Theme',
    font: 'Font',
    paper: 'Paper',
    papers: { plain: 'Plain', lined: 'Lined', dotted: 'Dotted', grid: 'Grid' },
    paperNotebook: 'Notebook pages keep their own paper (the notebook’s Paper menu).',
    accent: 'Accent',
    accents: {
      ink: 'Ink',
      terracotta: 'Terracotta',
      plum: 'Plum',
      teal: 'Teal',
      sage: 'Sage',
      berry: 'Raspberry',
    },
    width: 'Page width',
    background: 'Background',
    backgrounds: {
      cream: 'Cream',
      sand: 'Sand',
      sage: 'Sage',
      sky: 'Sky',
      rose: 'Rose',
      lavender: 'Lavender',
    },
    reset: 'Reset everything to the theme',
    contrast: 'High contrast is on: accent and background follow the theme.',
  },
};
