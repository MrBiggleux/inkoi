import type { Messages } from '../../index';

export const settings: Messages['settings'] = {
  title: 'Settings',
  sectionsLabel: 'Settings sections',
  sections: {
    general: 'General',
    shortcuts: 'Keyboard shortcuts',
    appearance: 'Appearance',
    ai: 'Artificial intelligence',
    connectors: 'Connectors',
    imports: 'Imports',
    sync: 'Sync',
    data: 'Data',
  },
  general: {
    language: 'Language',
    languageHint:
      'Language of the interface, dates and numbers. On first launch, the system language.',
    help: 'Help',
    helpHint: 'A guide to each feature, shortcuts and release notes.',
    openHelp: 'Open help',
    openReleases: 'Release notes',
    whatsNew: 'Show what’s new after an update',
    whatsNewHint: 'The notes of the new version open once, at the first start after it.',
    developer: 'Developer',
    inkLatency: 'Measure stroke latency',
    inkLatencyHint:
      'Shows, above a notebook or on a whiteboard, the delay between the pointer and the screen (target: under 16 ms).',
    background: 'Background',
    quickNoteShortcut: 'Global quick note shortcut',
    quickNoteShortcutHint:
      '{shortcut} opens a quick note from any application, even with Inkoi hidden. Off by default.',
    tray: 'Keep Inkoi in the notification area',
    trayHint:
      'Closing the window hides it: reminders keep ringing. The icon reopens Inkoi; its menu quits it.',
    autostart: 'Start Inkoi when you sign in',
    autostartHint:
      'Inkoi starts without a window, in the notification area, for the day’s reminders.',
    backgroundDemo: 'Available in the desktop app.',
  },
  commands: {
    title: 'Command blocks',
    enabled: 'Allow command blocks',
    enabledHint:
      'Off by default, on this device only. A command never runs on its own: only when you press its “Run” button, after confirmation the first time.',
    shell: 'Shell',
    shellAuto: 'Automatic (your shell on Linux and macOS, PowerShell on Windows)',
    approved: {
      one: '{count} confirmed command',
      other: '{count} confirmed commands',
    },
    approvedHint: 'Commands for which you ticked “Don’t ask again”.',
    forget: 'Ask again for all',
  },
  spell: {
    title: 'Spelling',
    enabled: 'Underline spelling mistakes',
    enabledHint:
      'Checked on this device (Hunspell dictionaries), without AI or sending anything. Right-click, Menu key or F7 on an underlined word: suggestions.',
    languages: 'Checked languages',
    languagesHint:
      'By default: the interface language, plus English. At least one language stays ticked.',
    words: 'Personal dictionary',
    wordsEmpty: 'Words added from the menu of an underlined word will appear here.',
    removeWord: 'Remove “{word}”',
  },
  ai: {
    providers: {
      local: 'Local model',
      compatible: 'OpenAI compatible',
    },
    tiers: {
      fast: 'Fast and affordable',
      balanced: 'Balanced',
      capable: 'Most capable',
    },
  },
  connectors: {
    localNetwork: 'Server on the local network',
    localNetworkHint:
      'For security, Inkoi only reaches the public internet. Turn this on for a Data Center hosted by your company (private address, VPN), or for a Cloud site reached through a corporate proxy such as Zscaler, which routes the address through the local network.',
    localNetworkSuggested: 'This address looks local: the option is probably needed.',
  },
  imports: {
    title: 'Imports',
    hint: 'Bring your notes into Inkoi, from another app or from files. Everything happens on this device.',
    appsTitle: 'From an app',
    filesTitle: 'From files',
    howTo: 'How to export?',
    notionHint: 'Pages, subpages and databases from a “Markdown & CSV” export.',
    craftHint:
      'A whole space: through the Craft Connect API, which keeps sub-pages. A Markdown or TextBundle export copies them as text into the parent page.',
    reimportUpdate: 'Update pages already imported',
    reimportUpdateHint:
      'A page you have not changed in Inkoi takes its Craft version. Its place, tags, appearance and the links to it stay; its earlier version is kept in the history.',
    reimportReplace: 'Also replace pages changed in Inkoi',
    reimportReplaceHint:
      'Otherwise they are kept and named in the report. When replaced, their current version stays in the version history.',
    obsidianHint:
      'A whole vault: folders, notes, [[…]] links between notes, images and attachments.',
    obsidianHowTo:
      'Choose your vault folder (the one that contains the hidden .obsidian folder), or a ZIP of that folder. [[Note]], [[Note|text]] and ![[image.png]] links become page links and images; the notes’ YAML front matter is removed; Obsidian’s settings and trash are ignored. A link to a missing note keeps its text.',
    obsidianFolder: 'Choose the vault folder',
    obsidianZip: 'Choose a vault ZIP',
    obsidianFolderTitle: 'Imported from Obsidian — {date}',
    obsidianReport: 'Import from Obsidian',
    evernoteHint:
      'Your notebooks exported as .enex: notes, checkboxes, images, attachments, tags and dates.',
    evernoteHowTo:
      'In Evernote, right-click a notebook › Export notebook…, ENEX format. Pick one or more .enex files here: each notebook becomes a folder. Text encrypted by Evernote stays encrypted (marked with a 🔒).',
    evernoteImport: 'Choose .enex files',
    evernoteFolderTitle: 'Imported from Evernote — {date}',
    evernoteReport: 'Import from Evernote',
    keepHint: 'Your notes and checklists, with images, voice notes, links, labels and pins.',
    keepHowTo:
      'On takeout.google.com, keep only “Keep” and start the export. Pick the ZIP you receive here, or its unzipped folder. Archived notes go into a subfolder; notes in the trash are not imported.',
    keepZip: 'Choose the Takeout ZIP',
    keepFolder: 'Choose the unzipped folder',
    keepFolderTitle: 'Imported from Google Keep — {date}',
    keepArchive: 'Keep archive',
    keepReport: 'Import from Google Keep',
    docsHint:
      'Your Google Docs (or Word) documents as .docx: headings, lists, tables, images, links and footnotes.',
    docsHowTo:
      'In Google Docs: File › Download › Microsoft Word (.docx). For all of Drive: takeout.google.com, keeping only “Drive”; then pick the ZIP you receive, its folders are kept. Each file becomes a document (for a book, use the Word manuscript import instead).',
    docsImport: 'Choose .docx files or a ZIP',
    docsFolderTitle: 'Imported from Google Docs — {date}',
    docsReport: 'Import from Google Docs',
    appleNotesHint:
      'Apple Notes only exports to PDF: each note becomes a notebook, its pages ready to annotate.',
    appleNotesHowTo:
      'In Notes (Mac, iPhone or iPad): open the note, then File › Export as PDF (or Share › Print › Save as PDF). Pick one or more PDFs here. To keep the text editable, copy the note and paste it into an Inkoi document.',
    goodnotesHint:
      'Your Goodnotes notebooks as PDF: one notebook each, every page as a background, ready for the pen.',
    goodnotesHowTo:
      'In Goodnotes: open the notebook, then Share › Export › PDF (with annotations). Pick one or more PDFs here. Pages come in as page backgrounds: you write on top, the original stays intact.',
    pdfImport: 'Choose PDFs',
    pdfFolderTitle: 'Imported PDFs — {date}',
    pdfReport: 'PDF import',
    onenoteHint:
      'Your OneNote notebooks, section by section, with ink: from the Microsoft connector (account required).',
    craftApi: 'Through the Craft Connect API',
    onenoteOpen: 'Open the OneNote connector',
    xlsxTitle: 'Excel, LibreOffice, Numbers',
    xlsxHint:
      '.xlsx workbooks: one spreadsheet per file, with its sheets, formulas, formats, colors and conditional formatting rules.',
    xlsxFiles: 'Choose workbooks',
    xlsxFolderTitle: 'Imported workbooks — {date}',
    xlsxReport: 'Workbook import',
    markdownTitle: 'Markdown and text',
    markdownHint:
      '.md or .txt files, a ZIP or a whole folder: one document per file, folders kept.',
    markdownFiles: 'Choose files',
    markdownFolderPick: 'Choose a folder',
    markdownFolderTitle: 'Imported from files — {date}',
    markdownReport: 'Import from files',
    rule: 'Nothing is overwritten: each import lands in a dated folder of the current space, and importing the same notes again creates no duplicates. Whatever cannot be converted as is appears in the report.',
  },
  data: {
    lighten: {
      title: 'Lighten pages',
      hint: 'Images still stored inside the content of pages become attachments: pages open, save and sync faster. A version of each page is kept first, and journal entries are left untouched. The database does not shrink for all that: the earlier version keeps the images in its content. Once that version is removed, “Compact the database” gives the space back to the disk.',
      run: 'Lighten pages',
      stop: 'Stop',
      searching: 'Looking for pages to lighten…',
      progress: 'Page {done} of {total}: {title}',
      nothing: 'No page to lighten.',
      pages: { one: '{count} page lightened', other: '{count} pages lightened' },
      images: {
        one: '{count} image moved out of the content',
        other: '{count} images moved out of the content',
      },
      summary: '{pages}, {images}: {before} → {after}.',
      interrupted: {
        one: 'Stopped: {count} page is left to lighten. Running the action again resumes where it stopped.',
        other:
          'Stopped: {count} pages are left to lighten. Running the action again resumes where it stopped.',
      },
      kept: {
        one: '{count} unreadable image stayed in its page:',
        other: '{count} unreadable images stayed in their page:',
      },
      metadataKept: {
        one: '{count} image keeps its metadata, which Inkoi cannot remove safely:',
        other: '{count} images keep their metadata, which Inkoi cannot remove safely:',
      },
      readOnly: {
        one: '{count} page is waiting for a newer version of Inkoi or for a sync to finish: it was left as it was.',
        other:
          '{count} pages are waiting for a newer version of Inkoi or for a sync to finish: they were left as they were.',
      },
      failed: {
        one: '{count} page could not be lightened and stays as it was:',
        other: '{count} pages could not be lightened and stay as they were:',
      },
      busy: {
        one: '{count} page was edited while being converted and still holds some of its images. Run the action again:',
        other:
          '{count} pages were edited while being converted and still hold some of their images. Run the action again:',
      },
      room: {
        title: 'Not enough room for versions',
        message:
          'The versions kept before lightening will weigh up to {needed}, and {left} is left of the maximum space for versions. The oldest of these versions will be removed along the way to make room for the next ones; those that do not fit will not be kept. Versions of other pages are not touched.',
        confirm: 'Lighten anyway',
      },
      evicted: {
        one: '{count} earlier version had to go: the maximum space for versions is reached.',
        other: '{count} earlier versions had to go: the maximum space for versions is reached.',
      },
      item: '{title}: {name}',
      unnamedImage: 'image without a description',
    },
    storage: {
      title: 'Disk space',
      hint: 'A deleted or lightened page, a removed version leave free space in the database: it reuses that space without giving it back to the disk. Compacting gives it back, without changing anything in your pages.',
      database: 'Database',
      versions: 'of which page versions',
      attachments: 'Attachments',
      files: { one: '{size}, {count} file', other: '{size}, {count} files' },
      pendingIndexes:
        'To be rebuilt at the next launch: {names}. Inkoi still opens; what depends on them may be missing until then.',
      indexes: {
        rowLinks: 'links to rows',
        rowLinksRepair: 'repair of links to rows',
        tasks: 'tasks',
        rowTasks: 'tasks in records',
        search: 'search',
        rowTitles: 'row titles suggested by “[[”',
        boardLinks: 'whiteboard backlinks',
      },
      run: 'Compact the database',
      running: 'Compacting: your pages stay readable, saving waits until it is done.',
      lightening: 'Compacting waits until pages are lightened.',
      done: 'Database compacted: {before} → {after}.',
      already: 'The database was already compact: {size}.',
      unreadable: 'Sizes unavailable: {message}',
      pending:
        'Database compacted, but the old file has not been given back to the disk yet (a read in progress holds it, or the system refused for now): compact again in a moment.',
      unchecked:
        'Its check could not run ({reason}): nothing was found, and the next compaction will check the database first.',
      openData: 'Open Data',
      diskSpace:
        'Compacting the database needs {needed} of free disk space, and {available} is left. Nothing was changed.',
    },
    attachments: {
      title: 'Attachments',
      hint: 'The images, files, videos and sounds of your pages, with what cites each one: pages, rows, versions, trash. The whole database is read when the view opens, never before.',
      open: 'Show attachments',
      loading: 'Reading the database…',
      failed: 'Could not read: {message}',
      retry: 'Try again',
      search: 'Search attachments',
      sort: 'Sort by',
      sorts: {
        date: 'Date',
        name: 'Name',
        size: 'Size',
        type: 'Type',
        citations: 'Citations',
      },
      filter: 'Attachments to show',
      filters: {
        all: 'All · {count}',
        orphan: 'Orphaned · {count}',
        recent: 'Recent · {count}',
        kept: 'Kept · {count}',
        unknown: 'Unknown · {count}',
        aside: 'Set aside · {count}',
        decor: 'Decorations · {count}',
      },
      summary: {
        one: '{count} attachment, {size}',
        other: '{count} attachments, {size}',
      },
      list: 'Attachments',
      empty: 'No attachments.',
      noMatch: 'No attachment matches.',
      cited: { one: '{count} citation', other: '{count} citations' },
      kept: 'Kept',
      recent: 'Recent',
      unknown: 'Unknown',
      orphan: 'Orphaned',
      locked: {
        one: 'The journal is locked: {count} sealed item was not read. What nothing else cites is shown as unknown, without a name or preview.',
        other:
          'The journal is locked: {count} sealed items were not read. What nothing else cites is shown as unknown, without a name or preview.',
      },
      kinds: {
        image: 'Image',
        pdf: 'PDF',
        video: 'Video',
        audio: 'Sound',
        file: 'File',
      },
      back: 'All attachments',
      size: 'Size',
      date: 'Date',
      type: 'Type',
      id: 'Identifier',
      citedBy: 'Cited by',
      keptBy: 'Kept by',
      noneCited:
        'The file is more than {days} days old, and nothing saved cites it today: no page, no row, no version, not the trash. Since when, the calculation does not know; unsaved changes, the undo history and the clipboard are not read.',
      recentCited:
        'Nothing saved cites it yet, but it is less than {days} days old: what cites it may not be saved yet (unsaved change, undo, clipboard). It is only called orphaned after that delay.',
      unknownCited:
        'Nothing that could be read cites it: perhaps an entry of the locked journal, or a damaged source.',
      keptOnly:
        'No page or row cites it, only a version, the trash, set-aside content or the state of a document without its page (not yet received, or deleted): it is not orphaned.',
      unreadable: {
        one: '{count} damaged source could not be read: what nothing else cites is shown as unknown.',
        other:
          '{count} damaged sources could not be read: what nothing else cites is shown as unknown.',
      },
      unreadableSource: '{place} “{title}”',
      foreign: {
        one: '{count} file in the folder is not an attachment: it is not listed.',
        other: '{count} files in the folder are not attachments: they are not listed.',
      },
      draft: 'Quick note draft',
      places: {
        page: 'Page',
        row: 'Row of “{base}”',
        settings: 'Settings',
        space: 'Space',
        version: 'Version',
        trash: 'Trash',
        quarantine: 'Set-aside content',
        detached: 'State of a document without its page',
        draft: 'Quick note',
      },
      decorLibrary: 'Decoration library',
      decorLibraryUnread: 'Decoration library in the vault, not read yet',
      setting: 'An application setting',
      untitled: 'Untitled',
      journal: 'Journal entry',
      openPage: 'Open',
      aside: 'Set aside',
      select: 'Choose “{name}”',
      selectAll: 'All orphaned',
      selection: {
        one: '{count} of {total} chosen, {size}',
        other: '{count} of {total} chosen, {size}',
      },
      setAside: 'Set aside',
      asideTitle: {
        one: 'Set aside {count} attachment?',
        other: 'Set aside {count} attachments?',
      },
      asideConfirm: {
        one: 'It stays readable for {days} days. On {date}, if nothing cites it by then, it is removed for good from this device and from the sync vault: {size} freed. Other devices will set it aside in turn, except where a page cites it. You can put it back until then.',
        other:
          'They stay readable for {days} days. On {date}, those nothing cites by then are removed for good from this device and from the sync vault: {size} freed. Other devices will set them aside in turn, except where a page cites them. You can put them back until then.',
      },
      asideDone: {
        one: '{count} attachment set aside: {size} freed on {date}.',
        other: '{count} attachments set aside: {size} freed on {date}.',
      },
      asideRefused: {
        one: '{count} is no longer orphaned: it stays.',
        other: '{count} are no longer orphaned: they stay.',
      },
      asideFailed: 'Could not set aside: {message}',
      removal: 'Removal',
      removalOn: 'removed on {date}',
      asideNote:
        'Set aside on {at}. It will be removed for good on {date} if nothing cites it by then; it stays readable until then.',
      asideReceived:
        'Set aside on {at}, after a removal made on another synced device. It will be removed for good on {date} if nothing here cites it by then. “Put back” keeps it on this device only.',
      asideCitedAgain: 'Set aside, but cited again: it will stay.',
      asideKeptAgain:
        'Set aside, but since kept by a version, the trash or the state of a document without a page: it will stay.',
      asideUnknown:
        'Set aside on {at}. A source could not be read (locked journal or damaged source): it waits until everything can be read, and will be removed from {date} only if nothing cites it.',
      asideRecent:
        'Set aside on {at}, but its file is less than {days} days old (an import may have reused it): it waits out that delay, and will be removed from {date} only if nothing cites it.',
      restore: 'Put back',
      restored: 'Attachment put back: it will not be removed.',
      restoreFailed: 'Could not put it back: {message}',
    },
    versions: {
      title: 'Version history',
      hint: 'Inkoi keeps the earlier state of your pages: at the first change of a session, then at most once every 10 minutes, and before risky operations (AI, import, a sync that removes a lot). Older versions are thinned out: all of them for 24 hours, one per hour for 7 days, one per day for 30 days, then one per week. Named versions stay.',
      horizon: 'Keep automatic versions',
      oneYear: '1 year',
      months: { one: '{count} month', other: '{count} months' },
      forever: 'Forever',
      budget: 'Maximum space',
      usage: {
        one: '{size} of {budget}, {count} version',
        other: '{size} of {budget}, {count} versions',
      },
      reached:
        'The maximum space was reached on {date}: versions were removed, those kept before lightening pages first, then the oldest automatic ones.',
    },
    importsMoved:
      'Imports from Notion, Craft, Obsidian, OneNote, Word, Markdown and voice notes are gathered in',
    title: 'All my data',
    hint: 'A ZIP archive readable without Inkoi: all your pages, settings and attachments. Keys and tokens, kept in the system keychain, are never part of it.',
    demoNote: 'In the demo, it contains the simulated pages.',
    export: 'Export all my data',
    exporting: 'Exporting…',
    import: 'Import an archive',
    importing: 'Importing…',
    importHint:
      'Importing overwrites nothing: pages arrive in an “Imported data” folder, a page that already exists is kept as is, and your current settings stay in place. AI stays off until you turn it on here.',
    exported: 'Archive saved: {pages}, {attachments}',
    imported: { one: '{count} page imported', other: '{count} pages imported' },
    alreadyThere: { one: '{count} already there', other: '{count} already there' },
    nothingToImport: 'Nothing to import: all these pages are already there',
    whiteboardsAwaiting: {
      one: '{count} whiteboard arrived without its sync states: it stays read-only',
      other: '{count} whiteboards arrived without their sync states: they stay read-only',
    },
    pagesRealigned: {
      one: '{count} page went back to the content kept on this device; the archived content, which differs, is in its versions',
      other:
        '{count} pages went back to the content kept on this device; the archived content, which differs, is in their versions',
    },
    whiteboardsRealigned: {
      one: '{count} whiteboard went back to the content kept on this device; the archived content, which differs, is in its versions',
      other:
        '{count} whiteboards went back to the content kept on this device; the archived content, which differs, is in their versions',
    },
    statesRejected: {
      one: '{count} unreadable sync state was set aside',
      other: '{count} unreadable sync states were set aside',
    },
    notionTitle: 'Import from Notion',
    notionHint:
      'In Notion, open the ⋯ menu of a page or of the workspace, choose “Export”, the “Markdown & CSV” format with subpages, then choose the downloaded ZIP here (a large export split into several parts is accepted as is). No account and no network: everything happens on this device.',
    notionImport: 'Import a Notion export',
    notionRule:
      'Same rule: nothing is overwritten, pages arrive in an “Imported from Notion” folder and a second import creates no duplicates. Anything that cannot be converted as is is kept as text and listed in the report.',
    craftTitle: 'Import from Craft',
    craftHint:
      'In the Craft app, export a whole space (“Organize” or “All Documents” view, ⋯ menu at the top right › Export), a folder (folder ⋯ menu › Export, on Mac) or a document (Share › Export), as Markdown or TextBundle, then choose the ZIP, .textpack or .md file here. No account and no network: everything happens on this device.',
    craftImport: 'Import a Craft export',
    craftRule:
      'Same rule: nothing is overwritten, pages arrive in an “Imported from Craft” folder and a second import creates no duplicates. Folders and subpages keep their place, highlights (`==…==`, `::…::`), callouts, toggles, large images and YouTube videos are kept; a link to a document left out of the export keeps its text and is listed in the report.',
    craftFolder: 'Imported from Craft — {date}',
    craftReport: 'Import from Craft',
    legacyTitle: 'Data from the old web version',
    legacyHint:
      'This browser holds pages from the web version of Inkoi, which is no longer maintained. Recover them in an archive, then import it into the desktop app. Nothing is erased from the browser.',
    legacyRecover: 'Recover in an archive',
    legacyRecovering: 'Recovering…',
    legacySaved: 'Web version archive saved: {pages}',
  },
  notionReport: {
    title: 'Import from Notion',
    openPages: 'Open the imported pages',
    pagesCreated: { one: '{count} page created', other: '{count} pages created' },
    databases: { one: '{count} database ({rows})', other: '{count} databases ({rows})' },
    rows: { one: '{count} row', other: '{count} rows' },
    skipped: { one: '{count} page already imported', other: '{count} pages already imported' },
    updated: { one: '{count} page updated', other: '{count} pages updated' },
    kept: {
      one: '{count} page kept (changed in Inkoi)',
      other: '{count} pages kept (changed in Inkoi)',
    },
    unchanged: { one: '{count} page unchanged', other: '{count} pages unchanged' },
    upToDate: 'Everything is already up to date: nothing was rewritten.',
    versionsKept:
      'The earlier version of each updated page is in its history (page menu › Version history).',
    keptTitle: 'Kept as is',
    keptHint: 'Nothing was deleted or overwritten: these pages and files stayed as they were.',
    alreadyThereUpdate:
      'These pages are already there: they were not replaced. To update them, run the import again with “Update pages already imported”.',
    nothing: 'Nothing to import.',
    alreadyThere:
      'These pages are already there: they were not replaced. Delete them first to import them again.',
    allConverted: 'Everything was converted.',
    toCheck: 'To check',
    toCheckHint:
      'These items could not be converted as is. Their content is kept in the page, as text or as an attachment.',
    more: { one: '… and {count} other note.', other: '… and {count} other notes.' },
  },
};
