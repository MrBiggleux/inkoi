import type { Messages } from '../../index';

export const manuscript: Messages['manuscript'] = {
  title: 'Word manuscript',
  hint: 'Here is the proposed split: check the role of each heading before creating the book. Nothing is created until you confirm.',
  bookTitle: 'Book title',
  facts: '{words} words, {headings} headings found, {signatures} signatures (date, place, author)',
  noHeadings: 'No heading found: the manuscript will become a one-chapter book.',
  byLevel: 'By level',
  level: {
    one: 'Level {level} ({n} heading)',
    other: 'Level {level} ({n} headings)',
  },
  signedLevel: {
    one: 'Signed titles ({n})',
    other: 'Signed titles ({n})',
  },
  levelRole: 'Role of level {level} headings',
  mixed: 'Mixed roles',
  summary: '{parts} parts, {chapters} chapters or articles, {sections} subheadings',
  prefaceNote: '{n} words before the first heading, in a “Beginning” page',
  list: 'Headings found',
  roleOf: 'Role of “{title}”',
  sourceTitle: 'Clue that identified this heading',
  cancel: 'Cancel',
  create: 'Create the book',
  preface: 'Beginning',
  created: 'Book created: {parts} parts, {chapters}',
  chapterCount: {
    one: '{n} chapter',
    other: '{n} chapters',
  },
  failed: 'Import failed: {error}',
  menu: 'Book from a Word manuscript…',
  menuHint: 'Split a .docx into parts and chapters',
  roles: {
    part: 'Part',
    chapter: 'Chapter or article',
    section: 'Subheading',
    text: 'Plain text',
  },
  sources: {
    style: 'Style',
    outline: 'Level',
    signature: 'Signature',
    format: 'Formatting',
  },
};
