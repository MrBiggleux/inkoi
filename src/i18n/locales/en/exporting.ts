import type { Messages } from '../../index';

export const exporting: Messages['exporting'] = {
  title: 'Export “{title}”',
  print: 'Print…',
  exported: 'Exported: {file}',
  failed: 'Export failed: {error}',
  formats: {
    pdf: { label: 'PDF', description: 'A4 layout, ready to share' },
    docx: { label: 'Word (.docx)', description: 'Editable in Word, LibreOffice, Pages' },
    markdown: { label: 'Markdown', description: 'Structured plain text (Obsidian, GitHub…)' },
    html: { label: 'Web page (HTML)', description: 'Standalone page, readable in a browser' },
    xlsx: {
      label: 'Excel (.xlsx)',
      description: 'Sheets, formulas, formats and colors, for Excel, LibreOffice or Numbers',
    },
    csv: { label: 'CSV (spreadsheet)', description: 'Opens in Excel or LibreOffice Calc' },
    svg: {
      label: 'Vector image (SVG)',
      description: 'Vector image, sharp at any size',
    },
    png: { label: 'Image (PNG)', description: 'High-resolution image to paste anywhere' },
  },
  pngUnavailable: 'Image unavailable: PNG rendering failed on this device.',
  unavailable: '“{format}” export is not available for this type of page.',
  notExportable: 'This type of page cannot be exported.',
  noTable: 'No table for a page of type {kind}',
  printFailed: 'Cannot print: {error}',
  printUnavailable: 'Cannot print: the print window is unavailable.',
  htmlLang: 'en',
  untitled: 'Untitled',
  // Decorations (#664): what an output leaves out is said, before or after the export.
  decorations: {
    document: {
      one: 'This page has {count} decoration. Only the web page (HTML) keeps it: PDF, Word, Markdown and printing have their own layout, where it has no exact place.',
      other:
        'This page has {count} decorations. Only the web page (HTML) keeps them: PDF, Word, Markdown and printing have their own layout, where they have no exact place.',
    },
    database: {
      one: 'The records of this database have {count} decoration, which no export or printout keeps.',
      other:
        'The records of this database have {count} decorations, which no export or printout keeps.',
    },
    printed: {
      one: 'Printed without the page’s decoration: a printed sheet has its own layout.',
      other: 'Printed without the page’s {count} decorations: a printed sheet has its own layout.',
    },
    missing: {
      one: '{count} decoration is missing: its image cannot be found.',
      other: '{count} decorations are missing: their images cannot be found.',
    },
  },
  // PDF backgrounds of a notebook (#669): a page output without its own is reported, after the
  // export or the printout.
  pdfBackground: {
    missing: {
      one: '{count} page is missing its PDF background: the PDF cannot be found or the page cannot be read. It stays blank in its place.',
      other:
        '{count} pages are missing their PDF background: the PDF cannot be found or the pages cannot be read. They stay blank in their place.',
    },
  },
  preparingPrint: 'Preparing to print…',
  preparingPrintProgress: 'Preparing to print… {done}/{total}',
  // Footnotes (L1.1).
  footnotes: 'Notes',
  footnoteBack: 'Back to the reference of note {n}',
  untitledFile: 'untitled',
  emptyTable: 'Empty table',
  image: 'Image',
  drawing: 'Drawing',
  diagram: 'Diagram',
  file: 'File',
  page: 'Page',
  embed: 'Embed',
  embedLine: '▶ {provider}: ',
  databaseView: '▤ Database view (export the database for its content)',
  github: { pull: 'Pull request', title: 'Title', author: 'Author', status: 'Status' },
  jira: {
    board: 'Jira board',
    mine: 'My Jira issues',
    filter: 'Jira filter',
    query: 'Jira: {jql}',
    columns: {
      column: 'Column',
      key: 'Key',
      summary: 'Summary',
      status: 'Status',
      assignee: 'Assignee',
      priority: 'Priority',
      due: 'Due date',
    },
    assignedTo: 'assigned to {name}',
    unassigned: 'unassigned',
    priority: '{name} priority',
  },
  confluence: {
    watched: 'Watched Confluence pages',
    favorites: 'Favorite Confluence pages',
    columns: {
      title: 'Title',
      space: 'Space',
      modifiedBy: 'Modified by',
      modifiedOn: 'Modified on',
    },
    modifiedBy: 'modified by {name}',
    modifiedOn: 'on {date}',
  },
};
