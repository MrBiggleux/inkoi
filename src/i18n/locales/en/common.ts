import type { Messages } from '../../index';

export const common: Messages['common'] = {
  close: 'Close',
  untitled: 'Untitled',
  justNow: 'just now',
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
