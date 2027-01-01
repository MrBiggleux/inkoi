import type { Messages } from '../../index';

/** Importing a Goodnotes backup (#559): Settings › Imports, import window and summary. */
export const goodnotes: Messages['goodnotes'] = {
  hint: 'Your whole Goodnotes backup: folders, notebooks and pages with their background, ready for the pen. Strokes, text and images will come in a later version.',
  howTo:
    'In Goodnotes: Settings › Backup, then export a backup (a ZIP file). Pick it here. Everything arrives in a dated folder, nothing is replaced; importing again creates no duplicate. For a single notebook exported as PDF (Share › Export › PDF), pick PDFs instead: each page arrives as a background, annotations included, flattened.',
  chooseBackup: 'Choose a backup',
  choosePdf: 'Choose exported PDFs',
  folderTitle: 'Imported from Goodnotes — {date}',
  untitled: 'Untitled',
  reimport: {
    update: 'Update notebooks already imported',
    updateHint:
      'Pages added in Goodnotes arrive in place; a page you have not touched in Inkoi gets its new background. A page annotated, or deleted, in Inkoi is left as is; the notebook’s previous version is kept in its history.',
    replace: 'Also replace pages changed in Inkoi',
    replaceHint:
      'Their background and size go back to those of Goodnotes, your strokes stay; pages deleted in Inkoi come back, and a deleted notebook is recreated.',
  },
  dialog: {
    title: 'Import a Goodnotes backup',
    reading: 'Reading the backup…',
    notebooks: { one: '{count} notebook', other: '{count} notebooks' },
    folders: { one: '{count} folder', other: '{count} folders' },
    taken:
      'Imported: folders and their icon, notebooks, their pages in order, at the size of their PDF background.',
    notYet:
      'Not imported yet: strokes, text boxes and images. The summary counts them; a later version will add them to notebooks already imported, without recreating them.',
    import: 'Import',
    cancel: 'Stop',
    cancelling: 'Stopping…',
    preparing: 'Opening the backup…',
    progress: 'Notebook {notebook} of {notebooks}: {title}',
    pages: 'Page {done} of {total}',
    runningHint:
      'You can keep working during the import. If stopped, it keeps the notebooks already in, complete, and lists the others.',
  },
  report: {
    title: 'Import from Goodnotes',
    notebooks: { one: '{count} notebook created', other: '{count} notebooks created' },
    pages: { one: '{count} page', other: '{count} pages' },
    folders: { one: '{count} folder', other: '{count} folders' },
    attachments: { one: '{count} PDF background', other: '{count} PDF backgrounds' },
    reused: {
      one: '{count} background already there',
      other: '{count} backgrounds already there',
    },
    skipped: { one: '{count} notebook already there', other: '{count} notebooks already there' },
    updated: { one: '{count} notebook updated', other: '{count} notebooks updated' },
    kept: { one: '{count} notebook kept as is', other: '{count} notebooks kept as is' },
    unchanged: {
      one: '{count} notebook already up to date',
      other: '{count} notebooks already up to date',
    },
    nothing: 'No notebook was created.',
    versionsKept: 'Each updated notebook keeps its previous version (page Versions).',
    cancelled: {
      one: 'Import stopped: {count} notebook was not processed. Run the import again to pick it up: notebooks already in are not recreated.',
      other:
        'Import stopped: {count} notebooks were not processed. Run the import again to pick them up: notebooks already in are not recreated.',
    },
    diskFull:
      'Import stopped: the disk is full. The notebooks already in are complete; free some space and run the import again for the others.',
    linesTitle: 'Notebooks',
    status: {
      created: 'created',
      alreadyThere: 'already imported, left as is',
      inTrash: 'in the trash, left there',
      deletedInInkoi: 'deleted in Inkoi, not recreated',
      updated: 'updated',
      unchanged: 'already up to date',
      kept: 'kept as is',
      failed: 'not imported',
    },
    failedBecause: 'not imported: {reason}',
    pagesAdded: { one: '{count} page added', other: '{count} pages added' },
    pagesUpdated: { one: '{count} page updated', other: '{count} pages updated' },
    pagesKept: {
      one: '{count} page changed in Inkoi, kept',
      other: '{count} pages changed in Inkoi, kept',
    },
    pagesDeleted: {
      one: '{count} page deleted in Inkoi, not put back',
      other: '{count} pages deleted in Inkoi, not put back',
    },
    pagesMissing: {
      one: '{count} page missing from the backup, kept',
      other: '{count} pages missing from the backup, kept',
    },
    pagesUnknown: {
      one: '{count} Goodnotes page not added (notebook imported on another device: “Also replace pages changed in Inkoi” adds it)',
      other:
        '{count} Goodnotes pages not added (notebook imported on another device: “Also replace pages changed in Inkoi” adds them)',
    },
    backgroundsMissing: {
      one: '{count} page without its background',
      other: '{count} pages without their background',
    },
    notTakenTitle: 'Not imported yet',
    notTakenHint:
      'These stay in Goodnotes and in your backup. A later version will add them to notebooks already imported, without recreating them.',
    strokes: { one: '{count} stroke', other: '{count} strokes' },
    texts: { one: '{count} text box', other: '{count} text boxes' },
    images: { one: '{count} image', other: '{count} images' },
    unknown: { one: '{count} unknown element', other: '{count} unknown elements' },
    unreadablePages: {
      one: '{count} page with unreadable elements',
      other: '{count} pages with unreadable elements',
    },
    issuesTitle: 'To check',
    remainingTitle: 'Not processed',
    openPages: 'Open the imported notebooks',
    errors: {
      zip: 'damaged file, or not a notebook',
      missingEntry: 'incomplete notebook',
      unsupportedVersion: 'notebook from a Goodnotes version this version of Inkoi cannot read',
      truncated: 'truncated notebook',
      malformed: 'unreadable notebook',
      tooLarge: 'notebook too large',
      unsupported: 'notebook format not supported yet',
      io: 'read or write error',
      diskFull: 'disk full',
      database: 'write refused by the database',
    },
    issues: {
      suspiciousPath: 'Paths reduced to a simple path',
      emptyFolder: 'Empty folders, not created',
      metaUnreadable: 'Folder icons unreadable: default icon',
      duplicateNotebook: 'Duplicate notebooks in Goodnotes, both imported',
      folderIconUnknown: 'Unknown folder icons: default icon',
      backgroundMissing: 'Pages without a background (PDF missing or unreadable)',
    },
  },
};
