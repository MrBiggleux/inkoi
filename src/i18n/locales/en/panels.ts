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
};
