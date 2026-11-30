import type { Messages } from '../../index';

export const notion: Messages['notion'] = {
  settings: {
    connected: 'Connected to Notion',
    workspace: ': {workspace}',
    user: ' ({name})',
    testOk: 'Connection successful',
    forgetTitle: 'Forget the Notion token?',
    forgetMessage: 'It is removed from the system keychain. Pages already imported stay.',
    forget: 'Forget',
    guideCreateBefore: 'Create an ',
    guideCreateInternal: 'internal',
    guideCreateAfter:
      ' integration on Notion’s integrations page, with only the “Read content” capability.',
    openIntegrations: 'Open the integrations page',
    guideCopy: 'Copy its “Internal integration secret” and paste it below.',
    guideShare:
      'In Notion, on each page or database to import: ⋯ menu › Connections › add the integration. Its subpages follow.',
    replaceToken: 'Replace the token',
    secret: 'Integration secret',
    tokenSaved: 'Token saved in the keychain',
    save: 'Save',
    savedHint:
      'Token stored in the system keychain; it is never shown again. Read-only: nothing is sent to Notion.',
    choose: 'Choose pages to import…',
    test: 'Test the connection',
    forgetToken: 'Forget the token',
  },
  import: {
    title: 'Import from Notion',
    updateTitle: {
      one: 'Update {count} page already imported?',
      other: 'Update {count} pages already imported?',
    },
    quoted: '“{title}”',
    updateMessage: {
      one: '{titles}: its title and content will be replaced by the current version from Notion. Otherwise, it stays as it is.',
      other:
        '{titles}: their titles and content will be replaced by the current version from Notion. Otherwise, they stay as they are.',
    },
    update: 'Update',
    keep: { one: 'Keep it as it is', other: 'Keep them as they are' },
    cancelling: 'Cancelling…',
    cancel: 'Cancel import',
    selected: { one: '{count} item selected', other: '{count} items selected' },
    import: 'Import',
    loading: 'Reading shared pages…',
    progress: '{done}, {pending} pending — {title}',
    pagesRead: { one: '{count} page read', other: '{count} pages read' },
    preparing: 'Preparing…',
    rateHint:
      'Notion limits the rate to 3 requests per second: a large workspace takes a few minutes. Files are downloaded as reading goes. Nothing is written before the end, and cancelling leaves no trace.',
    chooseHint:
      'Check pages or databases: their subpages and databases follow. Only pages shared with the integration appear here.',
    filter: 'Filter by title',
    empty:
      'No shared page: in Notion, add the integration to the pages you want (⋯ › Connections).',
    treeLabel: 'Shared Notion pages',
    truncated: 'More than {count} items: filter to find the others.',
    collapse: 'Collapse',
    expand: 'Expand',
    untitled: 'Untitled',
    alreadyImported: 'Already imported',
  },
  folderTitle: 'Imported from Notion — {date}',
  issues: {
    htmlKept: 'HTML kept as plain text',
    unresolvedLink: 'Link to a page or file missing from the export (text kept)',
    missingFile: 'Image or file not found in the export',
    imageAsAttachment: 'Image kept as an attached file, without an image block',
    remoteImage:
      'Remote image not saved: the block keeps its address, which may stop working (temporary link, restricted access)',
    metadataKept:
      'Image kept with its metadata (location, device, author): it could not be removed safely',
    metaNotApplied: 'Tags or pin not carried over for this page: the page itself is imported',
    unreadableText: 'Badly encoded text: unreadable characters replaced',
    invalidCsv: 'Unreadable database, kept as is in a document',
    orphanFile: 'File cited by no page, added as an attachment',
    tooLarge: 'Text file too large, kept as an attachment',
    unsupportedBlock: 'Notion block with no equivalent: text kept',
    viewPartial: 'Database view partly imported (“or” filter, relative date) or with no equivalent',
    keptModified: 'Page changed in Inkoi: kept as is',
    missingInSource: 'Sub-page no longer in the source: kept in Inkoi',
    attachmentDropped:
      'Attachment the page no longer cites: the file stays, with the earlier version',
    rowAsPage:
      'Row of an already imported database, added or filled in since: its content is kept in a page under the database',
    rowAmbiguous:
      'Rows with the same title and nothing to tell them apart: their contents were assigned in file order',
  },
};
