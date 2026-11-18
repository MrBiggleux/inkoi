import type { Messages } from '../../index';

export const pages: Messages['pages'] = {
  copyOf: '{title} (copy)',
  kinds: {
    document: { label: 'Document', description: 'Text, headings, lists, tasks, calculations' },
    notebook: {
      label: 'Handwritten notebook',
      description: 'Write with a stylus on the paper of your choice',
    },
    database: { label: 'Database', description: 'Table, board, calendar, reminders' },
    spreadsheet: { label: 'Spreadsheet', description: 'Cells, formulas and charts' },
    folder: { label: 'Folder', description: 'Group pages together' },
    diagram: { label: 'Diagram', description: 'Org charts, flowcharts, shapes and connectors' },
    portfolio: {
      label: 'Portfolio',
      description: 'Images, videos, links and files gathered together',
    },
  },
  unknownKind: { label: 'Unknown type', description: 'Created by a newer version of Inkoi' },
  readOnly: {
    title: 'Page from a newer version of Inkoi',
    body: 'This page ({kind}) was created by a newer version of Inkoi. It is kept as is and syncs normally: you can rename it, move it or put it in the trash, but its content only opens after an update.',
    update: 'Check for updates',
    duplicate: 'This version of Inkoi cannot duplicate this page',
  },
};
