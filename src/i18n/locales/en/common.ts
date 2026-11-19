import type { Messages } from '../../index';

export const common: Messages['common'] = {
  close: 'Close',
  withShortcut: '{label} ({keys})',
  keys: {
    ctrl: 'Ctrl',
    alt: 'Alt',
    shift: 'Shift',
    enter: 'Enter',
    escape: 'Esc',
    tab: 'Tab',
    space: 'Space',
    delete: 'Del',
    up: '↑',
    down: '↓',
    left: '←',
    right: '→',
    click: 'click',
    wheel: 'wheel',
  },
  labelled: '{label}: {value}',
  kit: {
    cancel: 'Cancel',
    maximize: 'Maximise',
    restore: 'Restore size',
    resize: 'Drag to resize, double-click for the default size',
  },
  untitled: 'Untitled',
  justNow: 'just now',
  days: {
    today: 'Today',
    tomorrow: 'Tomorrow',
    yesterday: 'Yesterday',
    at: '{day} at {time}',
  },
  units: { b: 'B', kb: 'KB', mb: 'MB', gb: 'GB' },
  pages: { one: '{count} page', other: '{count} pages' },
  corruptPage: {
    title: 'Unreadable content',
    body: "This page's content could not be read. It has been set aside as is, nothing was deleted, and it is included in exports (quarantine.json). The title, icon and subpages remain usable.",
    reset: 'Start again from a blank page',
    resetConfirm:
      'The page will start again from blank content. The original is kept separately and will not be deleted.',
    failed: 'The page could not be opened',
  },
  attachments: { one: '{count} attachment', other: '{count} attachments' },
};
