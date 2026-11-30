import type { Messages } from '../../index';

/** Personal home (#88). */
export const home: Messages['home'] = {
  title: 'Home',
  greeting: {
    night: 'Good night.',
    morning: 'Good morning.',
    afternoon: 'Good afternoon.',
    evening: 'Good evening.',
  },
  customize: 'Customize home',
  done: 'Done',
  dailyPage: 'Daily page',
  empty: 'Your home is empty.',
  emptyHint: 'Customize it to add widgets.',
  add: 'Add a widget',
  remove: 'Remove “{name}”',
  handle: 'Move “{name}”',
  handleTip: 'Drag to move · Shift + arrows to resize',
  /** Widget size (corner handle, by pointer or arrow keys). */
  resize: 'Resize “{name}”',
  size: {
    columns: { one: '{count} column', other: '{count} columns' },
    rows: { one: '{count} row', other: '{count} rows' },
    value: '{columns} by {rows}',
    changed: '“{name}”: {size}.',
    cancelled: '“{name}” size unchanged.',
    narrow: 'On a narrow screen, widget sizes don’t change: they apply to wide screens.',
  },
  /** Widget picker: groups and a short description under each name. */
  groups: { journal: 'Journal', work: 'Work', pages: 'Pages' },
  descriptions: {
    today: 'The first lines of today’s page, or a way to start it.',
    quote: 'A public-domain quote, a new one every day.',
    tasks: 'Overdue and today’s tasks, to check off in place.',
    recents: 'Recently opened pages, as book spines.',
    pinned: 'Your pinned pages, one click away.',
    jira: 'The Jira issues assigned to you.',
    onThisDay: 'The journal entry written on this day in past years.',
    writing: 'Words written today, your streak and your goals.',
  },
  widgets: {
    today: 'Daily page',
    quote: 'Quote of the day',
    tasks: 'Today',
    recents: 'Recent',
    pinned: 'Pinned',
    jira: 'My Jira issues',
    onThisDay: 'A year ago',
    writing: 'Today’s writing',
  },
  onThisDay: {
    empty: 'Nothing on this date in past years. Today’s daily page will show up here in a year.',
    open: 'Open the entry of {date}',
  },
  today: {
    empty: 'No page yet today.',
    write: 'Write today’s page',
    open: 'Open today’s page',
  },
  tasks: {
    empty: 'Nothing planned today.',
    overdue: 'overdue',
    all: 'All tasks',
  },
  recents: { empty: 'Pages you open will appear here.' },
  pinned: { empty: 'Pin a page (page menu) to find it here.' },
  jira: {
    notReady: 'Set up Jira (with an account) to see the issues assigned to you here.',
    configure: 'Set up Jira',
    empty: 'No issues are assigned to you.',
    loading: 'Loading issues…',
    overdue: 'overdue · {date}',
    all: 'View all in Jira',
    refresh: 'Refresh',
  },
  quotes: {
    q1: { text: 'Writing is a way of talking without being interrupted.', author: 'Jules Renard' },
    q2: { text: 'I do not portray being: I portray passing.', author: 'Montaigne' },
    q3: {
      text: 'The heart has its reasons which reason knows nothing of.',
      author: 'Blaise Pascal',
    },
    q4: { text: 'We must cultivate our garden.', author: 'Voltaire' },
    q5: { text: 'What is well conceived is clearly said.', author: 'Nicolas Boileau' },
    q6: {
      text: 'It is not that we have a short time to live, but that we waste a lot of it.',
      author: 'Seneca',
    },
    q7: { text: 'Rushing is no use; one must set out on time.', author: 'Jean de La Fontaine' },
    q8: { text: 'No one ever steps in the same river twice.', author: 'Heraclitus' },
    q9: { text: 'A journey of a thousand miles begins with a single step.', author: 'Laozi' },
  },
  dnd: {
    instructions:
      'To move a widget, press Space or Enter, then use the arrow keys. Space or Enter drops it, Escape cancels. Shift + arrow keys change its size.',
    picked: 'Picked up “{name}”.',
    over: '“{name}” moved to position {position} of {count}.',
    dropped: '“{name}” dropped at position {position} of {count}.',
    cancelled: 'Moving “{name}” cancelled.',
  },
  settings: {
    startup: 'Show home at startup',
    startupHint: 'Otherwise, Inkoi reopens the last page.',
  },
};
