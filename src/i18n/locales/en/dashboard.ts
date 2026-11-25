import type { Messages } from '../../index';

/** Dashboard (C6.1): grid of widgets, queries computed by the core. */
export const dashboard: Messages['dashboard'] = {
  label: 'Dashboard',
  add: 'Add a widget',
  refresh: 'Refresh the figures',
  empty: {
    title: 'Empty dashboard',
    hint: 'Add a widget: the number of rows of a database (or of one of its views), or a note.',
  },
  untitled: 'Untitled',
  widget: 'Widget {title}',
  edit: 'Edit',
  remove: 'Remove',
  removeTitle: 'Remove the “{title}” widget?',
  removeMessage: 'Only the widget goes away: the database it counts is left untouched.',
  move: 'Move the widget',
  resize: 'Resize the widget',
  keyboardHint:
    'Selected widget: arrows to move it, Shift + arrows to resize it, Enter to edit it, Delete to remove it.',
  position: 'Column {x}, row {y}, {w} columns by {h} rows',
  rows: { one: 'row', other: 'rows' },
  outOf: { one: 'out of {count} row', other: 'out of {count} rows' },
  openBase: 'Open {title}',
  computing: 'Computing…',
  newer: 'Widget from a newer version of Inkoi: it is kept as is.',
  types: {
    count: 'Number of rows',
    note: 'Note',
  },
  errors: {
    pageNotFound: 'The database no longer exists.',
    notDatabase: 'This page is not a database.',
    viewNotFound: 'The chosen view no longer exists.',
    unsupportedQuery: 'A filter of the view cannot be computed (formula, relation…).',
    unknownSource: 'Source unknown to this version.',
    failed: 'Cannot compute.',
  },
  editor: {
    addTitle: 'New widget',
    editTitle: 'Edit the widget',
    name: 'Title',
    namePlaceholder: 'Open tasks',
    type: 'Widget type',
    base: 'Database',
    chooseBase: 'Choose a database',
    noBase: 'No database in your pages: create one first.',
    view: 'View (its filters)',
    allRows: 'All rows',
    ownFilters: {
      one: 'This widget also has {count} filter of its own, kept.',
      other: 'This widget also has {count} filters of its own, kept.',
    },
    text: 'Text',
    save: 'Save',
  },
};
