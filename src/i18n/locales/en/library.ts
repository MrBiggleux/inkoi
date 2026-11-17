import type { Messages } from '../../index';

export const library: Messages['library'] = {
  title: 'Library',
  open: 'Open',
  pin: 'Pin to the library',
  unpin: 'Unpin',
  pinned: 'Pinned',
  recents: 'Recent',
  all: 'All notebooks · {count}',
  empty: 'No notebook of this type.',
  emptyHint: 'Pick another filter, or create one with “New notebook”.',
  newNotebook: 'New notebook',
  mode: { covers: 'Covers', list: 'List' },
  sort: {
    label: 'Sort the library',
    prefix: 'Sort: {sort}',
    recent: 'recent',
    title: 'title',
    kind: 'type',
  },
  filters: {
    label: 'Filter by type',
    all: 'All',
    notebook: 'Notebooks',
    document: 'Documents',
    data: 'Databases and spreadsheets',
    diagram: 'Diagrams',
    portfolio: 'Portfolios',
  },
};
