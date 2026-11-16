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
};
