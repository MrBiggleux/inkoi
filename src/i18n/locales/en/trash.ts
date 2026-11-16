import type { Messages } from '../../index';

export const trash: Messages['trash'] = {
  title: 'Trash',
  open: 'Open the trash',
  empty: 'The trash is empty.',
  intro: {
    one: 'Deleted pages stay here {count} day, with their subpages, before being removed for good.',
    other:
      'Deleted pages stay here {count} days, with their subpages, before being removed for good.',
  },
  introNever: 'Deleted pages stay here, with their subpages, until you empty the trash.',
  untitled: 'Untitled',
  deletedAt: 'Deleted on {date}',
  restore: 'Restore',
  restoreNamed: 'Restore: {title}',
  restored: '“{title}” is back',
  deleteForever: 'Delete permanently',
  deleteForeverNamed: 'Delete permanently: {title}',
  deleteForeverTitle: 'Delete “{title}” permanently?',
  deleteForeverBody: 'This page and its subpages can no longer be restored.',
  emptyTrash: 'Empty the trash',
  emptyTitle: 'Empty the trash?',
  emptyBody: 'Every page in the trash will be deleted permanently.',
  retention: 'Keep for',
  retentionDays: { one: '{count} day', other: '{count} days' },
  retentionNever: 'Until emptied manually',
  moved: '“{title}” is in the trash',
  undo: 'Undo',
};
