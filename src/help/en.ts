import type { HelpContent } from './types';

/** Help in English (same topics and blocks as `fr.ts`). */
export const en: HelpContent = {
  title: 'Help',
  search: 'Search the help…',
  noResults: 'No topic matches.',
  groups: {
    use: 'Write and organize',
    connect: 'Connect',
    configure: 'Configure',
    reference: 'Reference',
  },
  copy: 'Copy',
  copied: 'Copied',
  shortcuts: {
    head: ['Action', 'Shortcut'],
    extra: [
      ['Block menu, on an empty line', '`/`'],
      ['Mention a page (or create it)', '`[[`'],
      ['Date, reminder, page or person', '`@`'],
      ['Emoji by name (`:rocket:`)', '`:`'],
      ['Calculation in the text (`12 * 3 =`)', '`=` then space'],
      ['Menu of a page, a block or a card', 'right-click'],
      ['Rename a page in the tree', 'double-click'],
      ['Pick up a page in the tree with a finger', 'long press'],
      ['Open a page in a new tab', 'middle-click'],
      ['Menu of a link, a card or a result with a finger', 'long press'],
      ['Close a window, the help, a menu or the palette', 'Esc'],
    ],
  },
  topics: {
    start: {
      title: 'Getting started',
      summary: 'Create your first pages, find your way around the window and run a command.',
      keywords:
        'new create template palette command search sidebar panel tab outline backlinks focus breadcrumb home',
      blocks: [
        {
          type: 'p',
          text: 'Inkoi brings together block **documents**, **databases**, a **spreadsheet**, handwritten **notebooks**, **diagrams** and **portfolios**. Everything stays on your device, with no account and no subscription.',
        },
        {
          type: 'steps',
          items: [
            'Create a page with the **New** button in the title bar: pick its type, or start from a **template** (tasks, project, budget, meeting, trip…).',
            'Organize your pages in the **tree** of the sidebar ({key:sidebar} to show or hide it): see [Pages and folders](#pages).',
            'Search for a page or a command in the **palette** ({key:palette}): a few letters in order are enough (“bdgt” finds “Budget”). The latest commands come first. The palette also searches **inside** documents and databases, ignoring accents: an excerpt shows the passage, and opening it takes you to the right block or row.',
          ],
        },
        {
          type: 'list',
          items: [
            'The **breadcrumb** above a page’s title shows where it is; the **tabs** of the open pages are in the title bar.',
            'The **bell** keeps the notifications of the session (moved pages, reminders, Jira and Confluence watches): read them at your own pace.',
            'The **right panel** has four tabs: **Insert**, **Format**, **Style** (the appearance of the page) and **Info** (words, characters and reading time of the document, outline, backlinks, tags, versions). The other **panels** (Tasks, Journal, Outline, Index, Backlinks, Versions, Tags, Assistant) are shown from the Panels button of the title bar. Below 1,100 px wide, the right panel folds by itself. Drag a tab to dock it elsewhere (left, right, below the page); with the keyboard, {key:pageMenu} on a tab opens its menu. **Focus mode** ({key:focus}) leaves the page alone.',
            '**Settings** ({key:settings}) cover language, appearance, AI, connectors, sync and your data.',
            'A **new version** shows up as a badge in the title bar: its notes, then “Install and restart”. The installer is verified (checksum and signature) before it runs; automatic checks are set in Settings › General.',
          ],
        },
        {
          type: 'tip',
          text: 'This help opens with {key:help}, from the **?** button in the title bar or from the palette. Search ignores accents and case: “cafe” finds “Café”.',
        },
      ],
    },
    pages: {
      title: 'Pages and folders',
      summary:
        'Organize your pages in the tree, with the keyboard or the mouse, and get a deleted page back.',
      keywords:
        'tree folder subpage move drag rename duplicate trash restore delete keyboard tab new tab middle click',
      blocks: [
        {
          type: 'list',
          items: [
            '**Drag and drop**: onto the top or bottom of a row to place the page before or after, onto the middle to put it inside. With a finger, a **long press** picks the page up; Esc cancels.',
            '**With the keyboard**: arrows browse the tree (→ expands, ← collapses), Enter opens, {key:rename} renames, {key:pageMenu} opens the page actions.',
            '**Move with the keyboard**: {key:movePage} moves the page up or down among its siblings, {key:nestPage} puts it inside the previous page or takes it out.',
            '**Tabs** keep several pages open. Wherever a page opens (tree, link or mention in a document, card, backlink, palette result, home, library, folder, database row, task), {key:openInNewTab} or a **middle-click** opens it in a **new tab**; right-click, or **long press** with a finger: “Open in new tab”. A page already open in a tab is shown there, never twice. The **+** button at the end of the tabs ({key:newTab}) opens a fresh tab on the home screen, filled by the first page you open. A plain click replaces the current tab (unless pinned). Right-click a tab to pin it, close it or close the others. {key:nextTab}, {key:closeTab} and {key:reopenTab}; in the bar, arrows, Delete to close and Shift + arrow to move. Tabs come back at restart, each at its place in the page.',
            '**Move to…** (right-click a selection, or the Menu key): the selected text goes to the end of an existing document, chosen by space and by search, or into a **new page**, placed right after the open page if you tick it. It is removed from the original page only once written elsewhere; if it changed in the meantime, it is copied and also stays where it was. The same menu offers Cut and Copy.',
            'A **quick note** without leaving what you are doing: double-click Inkoi’s icon in the notification area (or “Quick note” in its menu), {key:quickNote} in Inkoi, or anywhere with the global shortcut (Settings › General, off by default). Optional title, light Markdown, destination of your choice (“Quick notes” by default); {key:submit} saves, Escape closes and keeps the draft.',
            '**Special characters** (“/ Special character”, Insert tab, palette or formatting bar): quotation marks, dashes, no-break spaces, accented and Serbian letters, currencies, math, Greek, arrows, symbols and fractions. Search by name, in any of the three languages, or by code (“U+00A0”); the last ones used come first; arrows move through the grid, Enter inserts at the cursor, Esc returns to the text. A **no-break space** can also be typed directly: {key:nbsp}.',
            'A page’s **icon** is one click away: every emoji by category, a search (“rocket”, “heart”…), recent ones and the skin tone; or **My icons**, your own images (PNG, JPEG, SVG) resized and kept for all your pages. Arrow keys move through the grid.',
            'A **description** sits under the title: “Add a description” (when hovering the header, or page menu), in light Markdown (**bold**, *italic*, `code`, links). Click it to edit, {key:submit} or a click elsewhere saves, Escape cancels; the page menu **hides** or shows it. Title on the cover: it opens the page, under the banner.',
            '**Style…** (page menu, or the Style tab of the right panel) gives a page, a notebook or a folder its own font (including journal and handwritten fonts, built in: no connection needed), paper (lined, dotted, grid: a document’s text sits on its lines, like in an exercise book), accent, width and background; “Theme” resets each setting to the theme. In high contrast, accent and background follow the theme.',
            '**Sheet page** (Style tab, document): “All styles” applies a complete style in one click; “Sheet” lays the page, bounded and rounded, on a background (tint, gradient or your image), scrolling continuously. Also set the document and text colours, dividers (line, pattern or hand-drawn), the cover and “Wide page”. HTML and PDF exports keep the sheet; in high contrast, it fades away.',
            '**Format tab** (right panel, Panels menu or palette): the format of the block at the cursor, or of every selected block. **Text style**: Title, Subtitle, Heading, Strong, Body, Caption; bold, italic, underline, strikethrough, code, highlight, link; checkbox, toggle, lists, quote; indent; align left, center ({key:alignCenter}), right ({key:alignRight}) or justify ({key:alignJustify}), the same key again goes back to left. **Decorations**: Focus (a bar on the left) or Block (a rounded background); neighbouring blocks with the same decoration form a single group. Background, text colour, highlight and font per block. Below the suggested tints, **Custom** opens a picker (hue, code, recent colors) and **Gradient** offers ten gradients, or your own: two or three colors and an angle. The page follows as you adjust, and a single Undo reverts it; the same choices are in the floating bar’s color menu. In high contrast, custom colors and gradients are not shown. On a subpage: **Link** or **Card** (cover, icon, title and the start of the text), in a grid of 1 to 3 columns. Exports keep styles, decorations and cards (in Markdown, a card stays a link).',
            '**Insert tab** (right panel, Panels menu or palette): every block of the “/” command, by group. Click or press Enter to insert at the cursor, on a new line; you can also drag an item between two blocks. Up and down arrows to browse. **Table** opens a grid: hover (or arrows) to choose rows and columns. **Dividers**: thin, thick, dashed or spaced dots, with a default style in the Style tab. **Page break**: a marked space on screen, a new page when printing, in PDF and in Word.',
            '**Decorations** (“/ Decoration”, page menu or the notebook’s Decorations button): stickers, washi tapes, stamps in a theme tint, or your own image (PNG, JPEG, WebP, SVG; an SVG is cleaned of any script). Drag them, rotate them and resize them with their handles; with the keyboard, Tab to reach them, arrows to move, [ and ] to rotate, + and − to resize, Delete to remove.',
            'The **home** ({key:home}, shown at startup, adjustable in Settings › General) gathers the **daily page**, a quote, today’s tasks, recent pages and pinned ones; the **My Jira issues** widget (to add) lists the unfinished issues assigned to you, due dates first, from the Jira watch. **Customize home** removes, adds (the picker shows each widget with its icon and what it displays), rearranges or **resizes** widgets: drag the title handle to move, the bottom-right corner handle to grow or shrink on the grid (Escape cancels); with the keyboard, on the move handle, Space then the arrows to move, Shift + arrows for the size (as on a Dashboard page). On a narrow screen, widgets stack and keep the size chosen for wide screens.',
            'The **journal** ({key:journal}, or the Journal panel): one entry per day, created from the Journal template and found again on every device. The panel’s calendar marks written days with a dot; a click or Enter opens a day’s entry, or creates it; **Today’s entry** (“Add to journal” section) opens today’s. With the keyboard: arrows (day, week), Page Up/Down (month), Home and End (week). **On this day** lists the entries of past years on the same day, and the home’s **A year ago** widget shows them too. Under an entry’s title: the **mood** (five levels, arrow keys, a second click clears it), the **weather** typed by hand, and a **Photo** or pen **Drawing** inserted at the cursor.',
            '**Bullet journal** (“/ Task (bullet journal)”, “Event”, “Note”): entries with meaningful bullets, all from the keyboard. Task • ({key:bulletTask}), event ○ ({key:bulletEvent}), note – ({key:bulletNote}); a task done × ({key:bulletDone}, or a click on the sign), migrated > ({key:bulletMigrate}) or scheduled < ({key:bulletSchedule}); a cancelled entry is struck out ({key:bulletCancel}). In the margin: priority ✱ ({key:bulletPriority}) and inspiration ! ({key:bulletInspiration}). The same shortcut again undoes it; Enter adds an entry of the same kind, Tab nests it. **Bullet journal tasks** join the Tasks panel: a task bullet with a date, and in a daily log, every task bullet (it takes the log’s day). Ticking it in the panel marks it done (×); unticking reopens it. A migrated, scheduled or cancelled task is left out.',
            '**Bullet journal logs** (Journal panel, “Add to journal” section, or the palette) are created on the first click and filed in the tree: the **index** at the root, the year’s **future log** (one section per month) and the **monthly log** (a calendar with one day per line, then its tasks) under the index, the **daily log** under its month. Under each log’s title, a bar leads in one click to the index, the future log, the month or the day, to the previous or next log of the same kind (days without a log are skipped) and to today’s daily log. The index keeps itself up to date: years, months and days, then the **collections**, the other pages you file under the index. Renaming or moving a log breaks no link.',
            '**Trackers** (“/ Habit tracker”, “Mood tracker”, “Reading tracker”, or the “Monthly trackers” template) are month grids: one row per habit or book, one column per day, the total on the right (the average for mood). A click, a finger or the pen ticks a cell; dragging fills several in one stroke. With the keyboard: arrows, Home and End to move between days, Space or Enter to tick, Delete to clear, and 1 to 5 to rate the mood. The arrows by the title change the month without losing anything. To do it all by hand, the **Handwritten trackers** template opens a dot-paper notebook: the month’s habits, the year’s moods (one cell per day) and reading, drawn as ordinary strokes you can erase.',
            '**Footnotes** (“/ Footnote”, the Insert panel or {key:footnote}): a numbered reference is inserted at the cursor and its small window opens; write the note (bold, italic, links, @ and [[ mentions), then Enter or Esc to confirm, Shift+Enter for a new line. Numbers follow on their own: adding, moving or deleting a note renumbers the others. A click on the reference (or Enter when it is selected) reopens the note; the **Notes** list below the document leads back to each reference. A note left empty is removed. The text of notes is searched with the page; in PDF notes go at the bottom of the page of their reference, in Word they are real footnotes, in HTML and Markdown (`[^1]`) they follow the document.',
            'A **book** (“New › Book”) gathers its parts in the tree: cover, title page, dedication, introduction, table of contents, parts, chapters, appendices, index, acknowledgements, back cover. Right-click the book (or one of its parts): **Add a chapter**, **Add to the book…** (each part goes to its place: front matter first, index and back matter last) and **Role in the book…**; a page without a role is a chapter. The book page shows its outline with the words of each part; Alt + arrows (or the row’s arrows) move a part up or down, as in the tree. Its **Layout** panel sets the author, language, ISBN, format, margins, fonts, note numbering and options, with a preview of two facing pages.',
            'To avoid starting from a blank page, “New” also offers two books ready to write, also in the template gallery (Creative category): **Novel** (cover, title page, table of contents and three chapters) and **Essay** (plus an introduction, a sample footnote, a few terms marked for the index and the Index page). Replace the italic text: the book exports as is to PDF and EPUB.',
            '**Templates by use**: the **reading list** shows each book’s progress (pages read out of the total, in %) and a sheet per book for quotes and notes (open the row); the **trip** adds a **Photos** page and a **simplified map** of the stay, offline (the places linked by the route, to move or complete with the pen); in the **meeting notes**, every action with a date (“@”) joins the Tasks panel; **Cornell notes** puts cues and notes in columns, with a framed summary at the bottom, and the Cornell notebook names its three areas.',
            'The **recipe book** (Personal category) is a database: the **gallery** shows each dish’s photo, **Quick** keeps the recipes of 30 minutes or less, **By category** sorts them into columns. Open a recipe: its **sheet** starts with the photo (the row’s cover), the title and chips (servings, total time, difficulty, diet), then the ingredients and steps in two columns; the other properties stay under **All properties**. The **Print the record** button prints it in A4 or A5.',
            '**Reorganising a long outline** (an imported manuscript, for example): the arrow before a part collapses or expands it, with **Collapse all** and **Expand all** at the top of the outline (the state is remembered for each book); the **Filter** field keeps only the titles containing the text, with their parts. Tick rows (Shift + click: the whole range, Ctrl + click on a title: one more row), then **Group…** creates a part or a chapter in place of the first ticked row and puts the selection into it; **Move to…** sends it elsewhere; **Move up a level** takes it out of its part. On a row, Alt + → puts it into the part above and Alt + ← moves it up a level (or the row’s indent buttons).',
            '**Reading the book again**: each page of a book shows at the top the book, its place in the outline and arrows to the previous and next part ({key:bookPrevPart} and {key:bookNextPart}); at the bottom, the titles of the previous and the next one. **Read** (or **Read the book** on the book page) opens **reading mode**: the whole text in a row, read-only, with the contents beside it, an adjustable text size and Alt + ↑ / ↓ to change part. **Edit this part** opens the part being read; reading then picks up where it stopped (**Resume reading**).',
            '**Formatting**: format selected text with the **floating bar**: bold ({key:bold}), italic ({key:italic}), underline ({key:underline}), strikethrough ({key:strike}), superscript ({key:superscript}), subscript ({key:subscript}), code ({key:inlineCode}), highlight, colour, link, **clear formatting** ({key:clearFormatting}: removes everything but the link), **change case** (“Aa” button: sentence case, lowercase, UPPERCASE, Capitalize Each Word; {key:changeCase} cycles through them, as in Word) and AI; on a narrow screen it uses two rows, and from the keyboard the arrows move between buttons and Esc returns to the text. Pick a block with the “/” menu, and everything else with the **Format** tab of the right panel: text style and font, the same marks, lists ({key:bulletList}, {key:orderedList}, {key:taskList}), toggle block, quote, indent, alignment. Headings: {key:heading1}, {key:heading2}, {key:heading3}; back to text: {key:paragraph}. Undo ({key:undo}), redo ({key:redo}) and “Convert Markdown” are also in the palette ({key:palette}). The **formatting bar**, above the document, is hidden by default: Settings › Appearance › “Show the formatting bar”, or the same command in the palette, brings it back. **Find in page** ({key:findInPage}, or the palette): ignores case and accents; Enter and Shift+Enter move between results, **Replace** replaces the current result or all of them (a single undo), Esc closes and selects the result.',
            '**Word count and goals**: in the document toolbar, its words, characters (spaces included) and reading time, counted again shortly after typing. On the book page, the **Writing** panel sets a goal for the whole book and a daily goal, and shows the words written over the last 30 days, the streak of writing days and the best day. Only what you write in the editor counts: an import or a sync adds nothing, a locked journal entry is never counted, and the history stays on this device. The **Today’s writing** home widget shows the day’s words, the streak and the daily goal of each book.',
            '**Export to PDF…** (button on the book page, or “Export…” in its menu) typesets the whole book offline: cover, title page and imprint (publisher, ISBN), dedication, a paginated and clickable table of contents, parts and chapters on a right-hand page, running heads, footnotes at the foot of the page (numbered per chapter or through the book), hyphenation in the book’s language. The window repeats the page, text and option settings and shows the first pages as they will be printed; the export shows its progress and can be cancelled. Images embedded in the parts are kept; an image from the Internet is not downloaded.',
            '**Export to EPUB** (same window) produces an EPUB 3 for e-readers and online bookstores: one file per part, the e-reader’s table of contents, cover, notes at the end of each chapter with a link back to their reference, metadata (author, language, publisher, ISBN). The reader keeps their own font and text size.',
            '**Whiteboards, diagrams and drawings**: those in the parts of the book come out as pictures in the PDF and the EPUB. A block quote or a synced block shows the quoted block, as in the reader. If one cannot be shown (a deleted whiteboard or page, a passage from a locked journal), a sentence replaces it in the book and the export window says in which part.',
            '**Dates, recipes, files and links**: a mentioned date is written in the language of the book; ingredients, steps, transcripts, calculations and trackers are included in full, with the days of a tracker written out (“1–3, 5”). A file gives its name and size, a link or a Jira, GitHub or Confluence card its title and address, as saved in the page: nothing is read again from the internet. A database view or a portfolio is not included: a sentence replaces it and the export window says so. A code block keeps its title and caption, a task its due date.',
            '**Book index**: select a word or phrase in a part of the book, then the **Index** button of the floating bar (or {key:indexTerm}). Give the entry (the marked text if you leave it empty) and, if needed, a sub-entry; the term gets a dotted underline. The **Index** panel (Panels menu) lists the document’s terms, and a number takes you to each occurrence. On export, the part with the “Index” role lists every entry of the book in alphabetical order for its language, with their page numbers in PDF and links to the chapters in EPUB.',
            '**Book from a Word manuscript…** (“New”, palette or Settings › Imports): choose a .docx; Inkoi finds the headings by their style (“Heading 1”…), their outline level, the signature that follows an article (“date, place, author”, even glued to the title) or their formatting (bold in a larger size). The window shows the proposed split: change the role of a whole level or of each heading (part, chapter or article, subheading, plain text), then **Create the book**. Nothing is created before; text, bold, italics, links, notes, lists, tables and images are kept.',
            '**Proofread with AI…** (book page, AI enabled): tick one article, a few chapters or all the text; the window estimates the words and requests. Each part opens in turn and its proofreading starts by itself, with the **Proofread and correct** suggestions to accept or reject in the page; **Next part** moves on, **Stop for now** keeps the session on the device, and **Resume proofreading** continues where it stopped. Only the text of the chosen parts is sent, one part at a time.',
            'The **Page tree** block (“/ Page tree”) lists the sub-pages of the page, or the whole space, or another chosen page, over 1 to 3 levels or all of them. It follows the tree on its own (creation, renaming, moving, deletion); a click opens a page. Keyboard: up and down arrows to browse, right and left to expand or collapse a section. In exports, it becomes a list of titles.',
            'The **journal can be locked** (Journal panel, “Lock the journal…”): choose a passphrase, then write down the 24-word **recovery key**, shown only once. Entries are then encrypted on the device and in sync, never searched nor indexed; while locked, the tree only shows their date. **Lock** closes it; it also locks itself after a few minutes of inactivity (⋯ menu of the panel). Open it with the passphrase, or with the recovery key if you forgot it. A forgotten passphrase without the recovery key means a lost journal. From an entry, every AI request first shows the text it sends and waits for your consent.',
            'The **library** ({key:library}, or the button next to “+” in Pages) shelves your notebooks: covers or list, sorting, filters by type, thumbnails of recent pages. Pin a page (page menu or right-click on a book) to keep it on top. **Notebook cover…** (same menu): tint and pattern, imported image, pen drawing or last page. A notebook opened from the library opens like a book, and goes back on the shelf when you return (unless animations are off). A **smart folder** (“+ Smart folder”) keeps a filter: text searched in the content, types, tags, modification date; it also shows in the sidebar and updates as soon as a page changes.',
            'A **folder** shows its subfolders as colored sleeves and its notebooks as covers, or everything as a list. Its toolbar sets the **color**, the view, the **sort order** (manual, recent, title, type) and “**Pinned first**”. Its icon (or an emoji) and banner are chosen as for any page. These settings follow the folder to your other devices.',
            '**Spaces**: several trees in the same database (work, a book, home…). The switcher at the top of the Pages panel (“My space” at first, or {key:switchSpace}) chooses the shown space, remembered per device, creates one or opens their management (a table: name, pages, tint, order); a right-click below the pages or the palette also creates one. A root page is created in the shown space, a subpage in its parent’s; a page’s “Move to a space” submenu moves it, with its branch, to another space, or to a new space created on the spot. Links, backlinks and tasks stay shared; search shows the shown space first, then the others. The library, smart folders and the Tasks panel have a “Space” filter (the shown space or all); the home shows each task’s space and the Journal panel chooses the space of today’s page. “Manage spaces…” renames them, gives them a colour, reorders them or deletes an empty space (never the last one). Spaces travel with sync; a space that contains pages is never deleted by another device. With a single space, only the switcher and the page menu mention spaces: no space filter or tag.',
            '**Tags**: “Tag” when hovering the header (or the page’s ⋯ menu › Add a tag) opens a field below the title; Enter adds the tag and keeps the field open for the next one, tags already in use are suggested, Backspace in the empty field removes the last one. A chip leads to the pages that have it, its cross removes it. The **Tags** panel (Panels menu or palette) lists those of the current space with their page count: Ctrl + click picks several (pages that have them all), the pencil renames a tag on all its pages (to an existing name, both are merged) and the bin removes it everywhere. Tags travel with the page (sync) and drive smart folders.',
            '**Move to…**, **Duplicate** and **Export** are in the page menu (⋯ button or right-click). In the tree, this menu adds **New sub-page**, **Expand all** or **Collapse all** on a branch, and **Copy link** (pasted into a document, it becomes a link to the page). Right-click below the pages: new page, new folder, expand or collapse everything. **Several pages**: Shift + click (or Shift + arrows) selects a range, Ctrl + Shift + click adds or removes a page; their menu (right-click, Menu key or Shift + F10) moves, pins or trashes them at once, with “Undo”. Esc clears the selection.',
          ],
        },
        { type: 'h', text: 'Trash' },
        {
          type: 'p',
          text: 'A deleted page goes to the **trash** with its subpages. It is kept there for 30 days by default (adjustable, or never emptied); “Restore” puts it back where it was, with all its content and its version history.',
        },
        {
          type: 'p',
          text: '**Version history**: Inkoi keeps the earlier state of your pages at the first change of a session, then at most every 10 minutes, and before a risky operation (“Format”, “Translate the page”, a review accepted all at once, an import over a page, a sync that removes a lot). Settings › Data sets how long these versions are kept and how much space they may take.',
        },
        {
          type: 'p',
          text: 'The **Versions** panel (page menu › “Version history”) lists them by day, with their origin and size; ↑ ↓ move from one to the next. A version opens as a read-only **preview** in place of the page; Esc closes it. “Save a version…” ({key:saveVersion}) keeps one right away, with a name if you like: a named version is never removed on its own. Locked journal: only the dates of its versions are visible. With sync, a named version also appears on your other devices (except journal ones); automatic versions stay on the device.',
        },
        {
          type: 'p',
          text: '**Restore** puts the page back as the version was: the current state is first kept in the history, and “Undo” in the notification brings it back at once; on your other devices, the restore arrives as an ordinary change. “Restore as a copy” creates a new page right after the original, without touching it (not for a journal entry).',
        },
        {
          type: 'p',
          text: '**Compare with the page** shows what has changed since the version: blocks added, removed or changed (changed words highlighted), rows and columns of a database, notebook pages with their thumbnails side by side, shapes of a diagram. Each change is written out (“Added”, “Removed”, “Changed”), not only coloured; screen readers announce the added or removed text.',
        },
      ],
    },
    documents: {
      title: 'Documents and blocks',
      summary:
        'Write with blocks: headings, lists, tasks, tables, columns, media, calculations and links.',
      keywords:
        'block slash heading list task quote code table column callout toggle image file pdf link preview mention backlink calculation formula equation latex mermaid command terminal shell voice audio recorder microphone transcript transcribe whisper embed youtube markdown handle color',
      blocks: [
        {
          type: 'p',
          text: 'Type `/` on an empty line to pick a block, sorted in groups: text, lists, media, advanced, connectors. Selected text is formatted from the floating bar ({key:bold}, {key:italic}); `#`, `-` or `1.` at the start of a line create a heading or a list.',
        },
        {
          type: 'list',
          items: [
            '**Recipes**: `/ingredients` and `/steps`. Type ingredients freely, one per line (“200 g flour”, “1/2 lemon”, “salt”); with the recipe’s servings, − and + scale the quantities (readable fractions, ½ or ¾), and you tick ingredients off while cooking (nothing is saved). A duration written in a step (“Bake 12 min”) adds a timer; several can run at once and a notification tells you when one ends. **Cook** (at the top of the Steps block) opens the recipe full screen: ingredients first, then one step at a time in large type, with the ingredients it mentions and its timer; arrows, Space, Home and End, buttons or a swipe, and the screen stays on. In a recipe book, **Shopping list** (database toolbar) adds up the ingredients of the ticked recipes, each for its number of people (“3 eggs” and “2 eggs” make “5 eggs”, different units stay on two lines), sorts them by aisle (suggested for common ingredients, changeable and remembered on this device) and turns them into a checklist, in a new page or at the end of an existing one. The globe in the same toolbar **imports a recipe from its address**: once reading web pages is allowed (off by default, on each device), Inkoi reads the recipe the site publishes in schema.org format, shows a preview and what is missing, then adds it to the book with its photo and a link to the source. A page without a structured recipe is refused: nothing is guessed. The book in the same toolbar makes a **recipe book as PDF**: all recipes, the current view or a selection, in A4 or A5 (one per page) or A4 landscape (two per page), with a cover photo and contents sorted by category; each recipe keeps its photo, details, ingredients and steps side by side.',
            '**Callouts**: `/info`, `/tip`, `/warning`, `/danger`, `/success` or `/callout`. A click on the icon opens the presets (Info, Tip, Note, Warning, Danger, Success, Question), the style (background and frame, frame only, left border with or without background), the icon (or none) and the color.',
            '**Block handle**: `+` inserts a block below (Alt + click: above); dragging ⋮⋮ moves the block ({key:copyBlock} copies it); a click opens its actions (insert above or below, handy around a block without text such as a ticket or a connector; turn into, color, duplicate, move up, delete).',
            '**Spelling** (on the device, no AI): mistakes are underlined; right-click, the Menu key or {key:spelling} for suggestions, Ignore or Add to dictionary. Languages and personal dictionary: Settings › General.',
            '**Proofread and correct** (AI enabled; page or selection menu): each suggestion is struck through in the page with its correction; Accept, Reject, or Accept all (a single Undo removes them). Only the proofread text is sent, when you click.',
            '**Define** (AI enabled; menu of an underlined word, AI menu of the selection, or {key:define} on a word or a selection): a bubble gives the meaning of the expression in its sentence, its part of speech, its register and synonyms; clicking a synonym replaces the expression, **Insert as a note** adds the definition as a footnote. Only the expression and its sentence are sent; the same question is not asked twice during the session.',
            '**Write with AI** (AI enabled): select text or, from a block handle, “Ask AI”: improve, rephrase, summarize, continue, translate, extract tasks (added to a database in one click) or a free instruction. The answer streams in (Stop); Replace or Insert after puts it in as real blocks.',
            '**“/ AI” command** (AI enabled): type “/” then “ai” on an empty line; write an instruction (or start from a suggestion: an outline, ideas, a table, an email), and the answer replaces the line. Nothing from the page is sent unless you tick “With the page content” or choose **Summarize the page** or **Continue the page**. The last five “/” commands you used show at the top of the menu, under “Recent”.',
            '**Translate the page** and **Format** (page menu): the structure is kept; rich blocks (color, mention, formula, code, ticket) stay as they are. A single Undo brings the previous page back.',
            '**Assistant** (Panels menu or palette, AI enabled): ask your questions; tick “Attach the page” so the AI reads the open page (a locked journal is never sent). Each answer goes into the page as blocks in one click. **My actions** (Settings › AI): your saved instructions, offered in the Assistant and in the AI menu of the selection.',
            '**Connector tools** (Assistant switch, off by default): the assistant can then use the enabled connectors (GitHub, Jira, Confluence…). **Reads** (issues, pull requests, workflow logs and security alerts from GitHub, tickets, pages…) go out on their own, and their result goes to the AI provider; every **write** (comment, create, move…) shows a card with its parameters and only happens after **Allow** (Escape or “Refuse” refuse it). Every call is noted in the **action log** (Settings › AI). Not available with GitHub Copilot CLI.',
            '**MCP servers** (Settings › Connectors › MCP): plug in any MCP server — a **local program** (stdio: command and arguments, one per line, never interpreted by a shell; environment variables stored in the keychain) or a **remote server** (HTTP: address and optional token, in the keychain). “Test” lists its tools. With “Connector tools” on, the Assistant can use them: every call to an MCP tool **always** asks for your approval, and is noted in the action log. Only add servers you trust: a stdio program runs on your device.',
            '**Inkoi MCP server** (Settings › AI, off by default): the other way round — Claude Code, GitHub Copilot, VS Code… look into your notes, **read-only**: search, reading a page, listing pages, spaces and tasks. Pick the exposed spaces, then copy your assistant’s configuration. The locked journal is never exposed; when off, the server refuses to start.',
            '**Links between pages**: `/Page` creates a subpage, `[[` mentions a page; at the bottom of the page, “Mentioned in…” lists the backlinks.',
            '**Block quote** and **synced block** (“/” command): choose a page, then one of its blocks (paragraph, heading, list item, callout, image…). The quote shows the block with its source; the synced block shows it whole and kept up to date: it is edited in its own page (a click on the source opens it at that spot). The block’s button switches between the two. The quoted page lists yours in its backlinks; on export, the quoted block is copied in. An entry of a locked journal cannot be quoted.',
            '**Web links**: hover a link for its preview card, {key:openLink} to open it. An address pasted alone on a line becomes a rich card.',
            '**Calculations**: `12 * 3 =` then space writes the result; the **Calculation** block updates live, with the list of functions.',
            '**Media**: images imported, pasted ({key:paste}) or dropped, attached files with a player for PDF, audio and video, embeds (YouTube, Figma, Google Maps…). An attached file’s menu (on hover, in place of its size) or the Format tab sets its **layout**: row, card with a thumbnail, or player in the page. Clicking a row or a card opens the **preview** (PDF, sound, video, image, text, CSV, code); Escape closes it. With the keyboard: Tab from the selected file, then Enter. Other types open in their own application.',
            '**File box** (“/Files”): an optional title and an always visible area to drop several files into, or “Choose files” (multiple selection). Each file can be opened, saved under another name, moved up or down, or removed.',
            '**Code blocks**: pick the language, give a title (file name) at the top left and add a caption below the block; title and caption are kept in exports.',
            '**Voice notes** (`/Voice note`, or the quick note microphone): record, pause, finish, with the time and microphone level; choice of microphone. The sound is written as it goes: after a closing or a crash, it is offered at the next launch. Playback at 1×, 1.5× or 2×, resuming where you stopped. **Voice recorder**: Settings › Imports › Import recordings, one note per file. No sound leaves the device.',
            '**Transcribe** (button of a voice note player): on the device, with Whisper; the model (Fast, Balanced or Accurate) is downloaded once, then nothing is sent. Language detected or chosen (French, English, Serbian). Or, as a second choice, by the AI provider from the settings if it transcribes (OpenAI, local model, compatible endpoint): its name is shown before sending, and only the sound of this note leaves, when you click “Send” (25 MB at most). Timestamped sentences are added below the sound: clicking a sentence plays the sound from there, and the current sentence is highlighted. **Correct** makes the text editable, sentence by sentence: the timestamp plays the passage again, Enter moves to the next sentence, Shift + Enter to the previous one, Escape drops the current correction and finishes. A sentence left empty is removed at the end, unless it is the last one.',
            '**Transcribe automatically** (Settings › General › Voice notes, off by default): when a recording ends and when voice recorder files are imported, transcription starts on its own, **on the device only**, never through an AI provider. Choose the model and the language there; a missing model is downloaded only if you agree. One note at a time: its block shows the progress, with a **Cancel** button, and you can keep writing or change pages. Cut short by a closing, it resumes at the next launch; if it fails, the note stays intact and its block says why.',
            '**Format** (transcript button, AI turned on): the text only, never the sound, goes to the provider shown before sending; it comes back with a title, a summary, sections, actions as checkboxes and dates as mentions, inserted below the transcript or in its place. A single Undo restores the page as it was.',
            '**Command blocks** (`/Command`, or “Command” on a code block): a command such as `npm run build`, run only when you press **Run**, never on its own. Turn them on in Settings › General. Choose the working folder (kept on this device); the first time, the exact command and its folder are shown for confirmation. The output appears in colour below the block, with the exit code and a **Stop** button; it is not saved in the page.',
            '**Button** (“/” command › “Button”): a button in the page that inserts a template (yours or one from the catalog) below it or in a subpage, or runs an action of an enabled connector (comment on an issue, create a ticket…). Before sending, a window shows everything that will be sent; nothing leaves without **Send**. With the keyboard, select the button with the arrow keys and press Enter. A required field left empty in the settings is asked on every click. Actions run are recorded in Settings › AI, with those of the assistant.',
            '**Advanced blocks**: table of contents, LaTeX equations, Mermaid diagrams, **diagram block** (shapes or mind map, edited in a window; “Convert to diagram” turns a Mermaid flowchart into one), pen drawing, database view, portfolio.',
          ],
        },
        {
          type: 'tip',
          text: 'Paste Markdown (`# Heading`, lists, tables): it is formatted. For a block or a formula, {key:submit} confirms.',
        },
      ],
    },
    databases: {
      title: 'Databases',
      summary: 'Typed rows, shown as a table, board, calendar, timeline, gallery, list or blog.',
      keywords:
        'database property column view table board kanban calendar timeline gallery list blog form group or relative file image card group gantt milestone filter sort formula csv row card',
      blocks: [
        {
          type: 'p',
          text: 'Each column has a **type**: text, number, select, tags, date, checkbox, link, e-mail, phone, **files & media**, **formula**, **relation** or **rollup**. A database can be shown in several ways, each with its own filters and sorts. **Filters** combine with “and” or “or”, can be put in **groups**, and a date can be relative (“today”, “one week ago”) or a period (“this week”, “the past month”). The **Form** view shows the properties to fill in: “Submit” adds a row. Board, gallery and list can be **grouped** by any property: select, tags (a card in each of its groups), checkbox, text, link, number; “Hide empty groups” in **Fields**. **View tabs** can be dragged to reorder them; right-click (or “…”) to rename, duplicate, move or delete a view.',
        },
        {
          type: 'table',
          head: ['View', 'For'],
          rows: [
            ['Table', 'entering and comparing; totals at the foot of columns'],
            ['Board', 'following a status: drag cards from one column to another'],
            ['Calendar', 'seeing dates; also Google Calendar events'],
            ['Timeline', 'planning: bars to drag and stretch, milestones, progress, phases'],
            ['Gallery', 'illustrated cards in a grid, grouped and collapsible'],
            ['List', 'one line per page, chosen properties on the right'],
            ['Blog', 'posts: image, title, date, summary and first lines'],
          ],
        },
        {
          type: 'list',
          items: [
            'A row opens in its **card**: its content is written like a document, with the whole “/” command (checkboxes, Jira issue…), and the card can open as a full page (Escape goes back to the table). The kanban card shows checkbox progress and linked issues; {key:submit} moves on to a new row.',
            'An **image in a record’s content** becomes its **cover** with its “Make cover” button (on hover, or Tab when the image is selected): it leaves the content, and an image cover already in place takes its spot. The cover’s “Move into the content” button does the opposite, putting the image at the top of the content. Caption and width follow the image; “Undo” in the message puts everything back ({key:undo} leaves it alone). Only the reference moves: no file is copied or deleted.',
            'Gallery, list, blog and board show an **image** per card (Fields menu): the row cover, the first image of a Files property or of the content. Gallery, list and blog can be **grouped** by a select, in collapsible groups.',
            'The **board** can also be split into **groups** (Fields menu › Groups): a collapsible section for each option of a second select, across all columns. “New card” in a cell gets its column and its group; a card dragged from one cell to another changes both.',
            'A **relation** links each row to rows of another database (or the same one): clickable chips, a picker with search. A **rollup** counts the related rows, or gives the sum, average, min or max of one of their properties.',
            'In the **timeline**, a relation of the database to itself becomes “**Depends on**”: arrows join the tasks, dashed red when the next one starts too early, and lengthening or delaying a task pushes back the ones that depend on it.',
            '**CSV import and export** from the toolbar.',
            'An existing database can also be shown **in a document** (`/Database view`).',
          ],
        },
      ],
    },
    spreadsheet: {
      title: 'Spreadsheet',
      summary: 'Cells, formulas in French or English, formats and charts.',
      keywords:
        'spreadsheet cell formula sum average if function chart format excel copy paste sheet workbook tab row column insert delete',
      blocks: [
        {
          type: 'p',
          text: 'A formula starts with `=`: `=SUM(B2:B7)`, `=IF(A1>0; "yes"; "no")`. Functions can be written in English or French (`SUM` or `SOMME`), with `;` or `,` between arguments.',
        },
        {
          type: 'list',
          items: [
            'Arrows and Tab to move, Enter or {key:rename} to edit a cell, typing directly replaces its content.',
            '{key:undo} undoes, {key:redo} redoes; {key:bold} and {key:italic} format.',
            'Currency and percentage formats; copy and paste with Excel.',
            '**Charts**: bars, lines, areas or donut, from a range.',
            "**Sheets**: the + button below the grid adds a sheet; double-click or {key:rename} on its tab renames it, right-click moves or deletes it, {key:sheetPrev} and {key:sheetNext} switch between them. A formula can read another sheet: `=Sales!B3`, `=SUM('Sales 2026'!B2:B13)`.",
            '**Fill**: dragging the small square at the corner of the selection extends a series (1, 2, 3…; Week 1, Week 2…; a date day by day) or copies the rest; {key:fillDown} and {key:fillRight} copy the first row or column of the selection. References in a filled or pasted formula follow, except those marked `$` (`$B$1` stays fixed).',
            '**Chart in a document**: the “/” command › “Spreadsheet chart” in a document shows a chart from a spreadsheet, always up to date with its data; its title opens the spreadsheet, the list picks another chart. Exports and printing of the document give its data as a table.',
            '**Chart of a database in a document**: the “/” command › “Database chart” counts the rows of a database, or gives their sum, average, minimum or maximum, grouped by a property. Choose the database: a first chart appears; the settings button changes the view (its filters), the calculation, the grouping, the shape and the title. It follows the database, and its title opens it. Exports give its figures as a table.',
            '**Excel**: “Export › Excel (.xlsx)” writes the whole workbook (sheets, formulas in English as Excel expects them, formats, colors, column widths, conditional formatting); Settings › Imports › “Excel, LibreOffice, Numbers” creates one spreadsheet per .xlsx file. Charts stay in Inkoi.',
            '**Colors**: the text and fill color buttons color the selection; a fill without a text color gets the most readable ink. **Conditional formatting**: the window of the same name colors the cells of a range according to their value (greater than, between, equal, contains, empty, a formula such as `=B2>C2`), as a color scale or as data bars. The first rule in the list wins; ranges follow inserted rows and columns; colors are kept by exports and fade out in high contrast.',
            '**Dates**: a written date (`27/11/2026`, `2026-11-27`) can be calculated: `=A1+7`, `=TODAY()+30`, `DATE`, `YEAR`, `MONTH`, `DAY`, `WEEKDAY`, `EOMONTH`, `EDATE`. The “Date” format shows a result as a date. **Whole ranges**: `=SUM(B:B)`, `=AVERAGE(2:2)`.',
            '**Rows and columns**: the “Rows and columns” menu, a right-click on a header or the Menu key in the grid insert above, below, left or right, or delete. Formulas follow, as in Excel: a deleted cell becomes `#REF!`, a range shrinks.',
          ],
        },
      ],
    },
    notebooks: {
      title: 'Handwritten notebooks',
      summary: 'Write and draw with a pen, on the paper of your choice.',
      keywords: 'notebook pen ink pressure eraser paper lined cornell sheet music graph drawing',
      blocks: [
        {
          type: 'p',
          text: 'A notebook follows the pen **pressure**. Pick its **paper** among 16 designs (lined, Seyès, Cornell, sheet music, tablature, graph, isometric, storyboard…), in 4 tints including slate.',
        },
        {
          type: 'list',
          items: [
            'The pen’s **eraser** button erases. The eraser removes a whole **stroke** or only the **area** it touches (the stroke is split). **Pen only** mode ignores fingers and palm; it turns on by itself when a pen is first used (palm rejection).',
            'The **highlighter** (yellow, green, pink or blue) goes under the ink. **Shapes**: hold the pen still at the end of a stroke, and a line, arrow, rectangle, circle, ellipse, triangle or diamond snaps clean.',
            '{key:undo} undoes the last stroke, {key:redo} brings it back.',
            'A notebook has **several pages**, one below the other: “Add a page” at the bottom or + in the toolbar (after the current page, with the same paper and the same size). The **Thumbnails** button shows the pages: click one to go there; drag a thumbnail, or Alt+↑ / Alt+↓, to move it; right-click or the Menu key to insert after, move up, move down or delete. **Paper** is chosen per page, except on a page filled by its PDF, where it is not visible.',
            '**Zoom**: {key:notebookZoom}, pinch with two fingers, or the − and + buttons; the percentage goes back to the page width.',
            'The **lasso** circles strokes to edit them: drag to move, corner handle for size, top handle to rotate; the toolbar inks and thicknesses apply to the selection; Copy, Duplicate, Straighten (a selected stroke that looks like a shape snaps clean), Delete, then Paste on any page ({key:paste}). With the keyboard, once selected: arrows, + and −, [ and ], Delete, Escape. Everything can be undone.',
            '**Annotate a PDF**: the **PDF** button (or a PDF dropped on the notebook) imports a PDF, one notebook page per PDF page; a new, blank notebook takes its pages directly. Each page takes the size of its PDF page: a slide or a landscape planner fills its page, and a blank page added after it has the same size. Write, highlight, place images and text on top. **Export › PDF** gives the annotated PDF: the original pages stay sharp and their text selectable, with the ink on top. A password-protected PDF is not read.',
            '**Links of a PDF**: the **Links** tool of the toolbar (shown as soon as the notebook holds a PDF) makes the tabs, calendar and table of contents of the PDF clickable: a tap leads to the notebook page that holds the target page, even after pages were moved. In this mode nothing is written and a finger scrolls; with the other tools, writing over a link opens nothing. The **Go back** button of the toolbar ({key:notebookBack}) returns to the page you came from. A link to the web or an email only opens after a confirmation that shows the full site (or recipient). With the keyboard: Tab reaches the links of the page, the arrows move from one to the next, Enter follows the link.',
            '**Images and text**: the **Image** button places a photo (also by pasting or drag and drop); the **Text** tool types where you click, in the notebook font (chosen in the toolbar). Both stay under the ink, are selected with the lasso along with strokes (a lasso tap picks the object underneath), and go into PDF and SVG exports. With the keyboard: Tab to reach an object, then arrows, + and −, [ and ], Delete; Enter to type in a text box, Escape to finish.',
            'For a sketch in the middle of a text, use the **Drawing** block of a document: the same tools as notebooks (pen, highlighter, stroke or area eraser, shapes, lasso to move, recolor, duplicate, straighten or delete, blank, lined, grid or dotted paper). **Put the pen down** on an empty paragraph or below the last block: a drawing is created there and the stroke begins. The drawing appears in every export, Word included.',
          ],
        },
      ],
    },
    diagrams: {
      title: 'Diagrams',
      summary: 'Org charts and flowcharts in the style of Visio or draw.io, imports included.',
      keywords:
        'diagram assistant ai generate complete outline tasks whiteboard ink pen lasso frame mind map mindmap branch fold shape connector arrow org chart flowchart bpmn uml network mockup visio drawio import align grid',
      blocks: [
        {
          type: 'p',
          text: 'Drag a shape from the **library** (148 shapes in 10 categories, with search and recent shapes), then connect it from its connection points. A connector is drawn straight, with right angles or curved.',
        },
        {
          type: 'list',
          items: [
            '**With the keyboard**: Tab goes from shape to shape, arrows move it (Shift: 1 px), Enter edits its text, `C` connects it, Del removes it.',
            '{key:duplicate} duplicates the selection; {key:undo} and {key:redo} undo and redo.',
            'Align, distribute, snap to grid and overview are in the toolbar.',
            '**Import** a draw.io (`.drawio`, `.xml`, `.drawio.svg`) or Visio (`.vsdx`) diagram: import button, or drop the file on the canvas.',
          ],
        },
        {
          type: 'p',
          text: '**Mind map**: on an empty diagram, choose “Start a mind map”. Everything works from the keyboard, and the map arranges itself, branches to the right and left of the central topic.',
        },
        {
          type: 'list',
          items: [
            '{key:mindChild} adds a child, {key:mindSibling} a sibling; while typing, Enter confirms and Tab goes on with a child.',
            '{key:mindOutdent} moves a node up a level, {key:mindFold} folds or unfolds its branch (the number of hidden ideas is shown).',
            '{key:mindReorder} changes the order of siblings; {key:mindLevel} moves a branch to the other side, or further out moves a node down or up a level.',
            'The arrows move around the map; {key:mindEdit} or just a letter starts typing; Del removes the branch.',
            'Each first-level branch gets its own colour, shared by its ideas; the bar changes it for the whole branch.',
          ],
        },
        {
          type: 'p',
          text: '**Assistant** (diagram bar button): **Generate** a mind map or a flowchart from a text, **Complete** the diagram (missing branches, steps or decisions, without removing or renaming anything), **Transform** it into a document outline or a task list.',
        },
        {
          type: 'list',
          items: [
            'Each suggestion is drawn in the window first: Insert, Apply or Regenerate; a single Undo removes it.',
            'Generate and complete need AI (off by default): only the chosen text, or the shape texts, is sent to the provider shown.',
            'Transform runs on the device, without AI: a document page is created under the diagram (or the content is inserted below a diagram block).',
            'In a document, select some text then AI › “Make a diagram…”: the suggested block is placed after the selection.',
          ],
        },
        {
          type: 'p',
          text: '**Whiteboard mode of a diagram**: a diagram already switched to a whiteboard opens and is edited as before, with the notebook tools on the canvas: pen, highlighter, eraser (by stroke or by area), shapes recognised after a hold, lasso. This mode can no longer be started: for a new board, create a [Whiteboard](#whiteboard) page. The page menu offers “Convert to whiteboard”: a copy is created right after the diagram, which does not change, and a report says what was converted.',
        },
        {
          type: 'list',
          items: [
            'One letter per tool: {key:boardSelect} select, {key:boardPen} pen, {key:boardHighlighter} highlighter, {key:boardEraser} eraser, {key:boardLasso} lasso.',
            'The bar adds a **note**, a **frame** or a **text**; the whole shape library is still there.',
            'Moving a **frame** carries the shapes and strokes it fully contains.',
            'The **lasso** takes ink and shapes: drag the selection, recolour the ink, Del removes it, the arrows move it.',
          ],
        },
      ],
    },
    whiteboard: {
      title: 'Whiteboards',
      summary:
        'An endless canvas to draw on with a pen, a mouse or a finger: panning, zoom, ink, eraser and lasso.',
      keywords:
        'export png svg pdf print printing whiteboard template retrospective swot empathy map week infinite canvas endless plane draw pen stylus ink highlighter eraser lasso zoom pan hand minimap frame sticky note shape text image paste tint align front back connector arrow link label shape library background dots grid lines show everything palm block preview document quote',
      blocks: [
        {
          type: 'p',
          text: 'Create a **Whiteboard** page from “New” or the command palette ({key:palette}). The canvas fills the page and has no edge: draw wherever you like. The tools sit at the bottom of the canvas, the zoom at the bottom right.',
        },
        {
          type: 'list',
          items: [
            '**Moving around**: wheel (Shift for horizontal), two fingers on the trackpad or the screen, {key:whiteboardPan} held while dragging, or the Hand tool ({key:whiteboardHand}). The arrows move the view too (Shift: big step).',
            '**Zooming**, from 2% to 800%: {key:mod} + wheel or pinch, under the pointer; {key:whiteboardZoom} on the keyboard. {key:whiteboardZoomReset} goes back to 100%, {key:whiteboardFit} shows the whole board, {key:whiteboardFitSelection} the selection. The **minimap** opens next to the zoom.',
            '**Drawing**: {key:boardPen} pen, {key:boardHighlighter} highlighter, {key:boardEraser} eraser (by stroke or by area), {key:boardLasso} lasso, {key:boardSelect} box selection. Click the pen or the highlighter again for its colour and thickness. Held still, a stroke becomes a clean line, arrow, rectangle, circle, triangle or diamond; “Straighten”, in the selection bar, does the same for strokes already drawn.',
            '**With a pen**: at the first pen stroke, “Pen only” turns on; the palm is ignored and a finger moves the view.',
            '**Objects**: {key:whiteboardNote} sticky note, {key:whiteboardShape} shape (click the tool again to choose which one), {key:whiteboardFrame} frame, {key:whiteboardText} text. A click places the object, a drag gives it its size; the cursor is in its text straight away. The **Insert** tab offers the same, plus **images** and the whole **shape library** of diagrams (flowchart, UML, network, pictograms…): a click places the shape in the middle of the view, a drag where you drop it. Ink is always drawn on top of objects.',
            '**Decorations**: the button of the same name, in the palette, the **Insert** tab or the page menu, opens the stickers, washi tapes, stamps and “My images” of notebooks. The motif lands in the middle of the view, already selected: move it, resize it (proportions kept), rotate it and stack it like any other object; its bar changes its **tint**, taken from the theme.',
            '**Templates**: retrospective, SWOT analysis, empathy map and week. From the template gallery, each one creates a Whiteboard page; from the **Insert** tab, it lands in the middle of the view, or right beside what is there if the spot is taken, already selected so you can move it; {key:undo} removes it whole. They are ordinary frames, sticky notes and texts, in the interface language at the time you place them. **Save as template**, in the page menu, keeps your own board (objects, images, ink and connectors) in “My templates”, on this device.',
            '**Connectors**: with the {key:whiteboardConnector} tool, drag from one object to another, or tap one then the other. A connector follows its objects when they move. Once selected, it has a handle at each end that you drag to another object (dropped on one of the four anchors, it picks that side); its bar sets the path (straight, right angles, curved), the arrow, dashes and tint, and Enter opens its label. On the keyboard: select an object, {key:whiteboardConnector}, Tab to the other one, Enter. If one of its objects is deleted, here or on another device, the connector stays, dashed up to where the object was.',
            '**Pasting** ({key:paste}): an image becomes an image, text a sticky note (long text, free text), objects copied from a board stay objects. An image file can also be dropped onto the board.',
            '**Selection**: the {key:boardSelect} tool picks what you touch, or boxes several things when you start from an empty spot; the lasso circles strokes and objects. Drag it to move it, its handles to resize or rotate it; Del removes it, {key:duplicate} duplicates it. The arrows move the selected object ({key:whiteboardMove}), {key:whiteboardEdit} opens its text. {key:undo} and {key:redo} undo and redo.',
            '**Formatted text**: while typing in a sticky note, a shape or a text, {key:bold}, {key:italic} and {key:strike} for bold, italic and strikethrough, {key:bulletList}, {key:orderedList} and {key:taskList} for lists (or “-”, “1.” and “[]” followed by a space). The bar has the same commands, and the **link** to a page or an address; the linked page shows the whiteboard in its backlinks. Tap a box on the selected object to tick it, or press {key:boardCheck} in the text. {key:openLink} opens a link, like the button in the bar.',
            '**Selection bar**: tint, outline or fill, font, text size, bold, align, in front of or behind the other objects, delete. {key:whiteboardBar} takes the keyboard there.',
            '**Export** (page menu, “Export…”): as **PNG**, **SVG** or **PDF**, the whole board, a frame or the current selection. The PDF has one page per frame, at its size, in the order of the outline; whatever lies outside the frames gets an extra page. Colors are the print colors, on white, whatever the theme; a board too large for a single image is scaled down, and the dialog says so. **Print** puts each frame on its own sheet.',
            '**In a document**: the **Whiteboard** block (“/” or **Insert** tab) shows a frame of a whiteboard as it is today, without copying it. Choose a whiteboard or create one (it goes under the document), then the frame. Click the preview, or press Enter when the block is selected, to open the whiteboard on that frame; with {key:mod} or the middle button, in a new tab. The preview follows the whiteboard and is part of the document’s exports. If the whiteboard or the frame disappears, the block says so and stays.',
            '**Background** (none, dots, grid, lines): **Style** tab. **Outline** of the frames and number of objects: **Info** tab; clicking a frame takes the view there. {key:whiteboardNext} goes from one object to the next, frames first.',
          ],
        },
        {
          type: 'p',
          text: 'The last view (position and zoom) is kept on this device only: moving around does not change the board. Whiteboards already created in a [diagram](#diagrams) can still be edited as before.',
        },
      ],
    },
    portfolio: {
      title: 'Portfolios',
      summary: 'Gather images, videos, links, files and notes as a mosaic, grid or list.',
      keywords: 'portfolio image video youtube link file note mosaic grid tag viewer',
      blocks: [
        {
          type: 'list',
          items: [
            'Add an item by **dropping** it, **pasting** it ({key:paste}) or with **Add**: image, video (YouTube, Vimeo… or a file), link with preview, file or note.',
            'Sort with **tags**, filter, search; switch the layout (mosaic, grid, list).',
            'The **viewer** opens on an item and is browsed with the arrows.',
            'The `/Portfolio` block shows a portfolio in the middle of a document.',
          ],
        },
      ],
    },
    dashboards: {
      title: 'Dashboards',
      summary:
        'Widgets on a grid: metrics, charts, lists and timelines from your databases, and notes.',
      keywords:
        'chart sum average timeline list dashboard widget grid indicator count rows database view note move resize',
      blocks: [
        {
          type: 'list',
          items: [
            'A **Dashboard** page lays **widgets** out on a 12-column grid. **Number of rows** counts the rows of a database, or of one of its **views** (its filters apply); **Note** shows a text.',
            '**Metric**: number of rows, or the sum, average, minimum or maximum of a number property. **Chart**: bars, lines, areas or donut, grouped by a property (status, tags, checkbox, text) or by period for a date (day, week, month, year). **List**: the first rows, sorted, with the chosen columns. **Timeline**: dated rows along a time line, with a marker for today.',
            'Figures are computed by the core, each database’s rows read only once for all widgets; **Refresh** recomputes them after changes in your databases.',
            '**Mouse, finger or pen**: the title handle moves a widget, the bottom-right corner resizes it; other widgets make room, then everything moves back up.',
            '**Keyboard**: Tab selects a widget; arrows move it, Shift + arrows resize it, Enter edits it, Delete removes it. The position is announced to screen readers.',
            '**GitHub**: your repositories, a list of pull requests (yours, review requests, assigned), the open issues of a repository with the progress of a **milestone**, a person’s statistics (weekly commits, merged and reviewed PRs) or a **project** as a list or a board. It needs a connected GitHub account (Settings › Connectors). Data goes through the GitHub cache: offline, the widget shows the last result and its date. **Refresh** reads GitHub again; each item opens on GitHub, and **Open in GitHub** leads to the full tab.',
            '**Jira**: your open issues, a saved filter, a JQL query or a project’s board (with its columns and sprint), as a list or a chart by status, priority, assignee or type. The last result is kept in the widget: it shows offline, with its age, and Jira is read again after ten minutes or on **Refresh**. It needs a configured Jira site (Settings › Connectors).',
            '**Suggest with AI** (when AI is turned on): choose a database, and its view if needed, say what you want to track, and the AI suggests widgets. Only the name of the database, of the view and its properties are sent; sample rows only if you ask for them (5 or 20), never the whole database. The text sent can be read before sending. Suggested widgets are shown computed on your database, each with its reason: nothing is added until you check the ones to keep.',
            'A deleted database, a missing view or a filter that cannot be computed (formula, relation) shows in the widget without blocking the others.',
            'In high contrast, charts get outlines and thicker lines; their values are also read to screen readers as a table.',
          ],
        },
      ],
    },
    projects: {
      title: 'Projects',
      summary: 'Gather a project’s ideas, documents, diagrams, roadmap, milestones and tasks.',
      keywords: 'project milestone due status roadmap attach pages tasks progress late',
      blocks: [
        {
          type: 'list',
          items: [
            'A **Project** page shows the **status** (idea, in progress, on hold, done), the **start** and **due** dates (with the days left) and a **description**.',
            '**Milestones** form a timeline: tick them once reached, give them a date; an overdue one is marked **Late**. Alt + ↑ / ↓ reorders them. The progress bar counts the milestones reached.',
            '**Project pages**: **Attach a page** searches any page and sorts it by role (ideas, documents, diagrams, roadmap, tasks); the role is changed on its card. Pages made with **New page** are stored under the project and show up on their own. An attached page sees the project in its backlinks.',
            'The **Software project** template creates a complete Project page: a mind map of ideas, a roadmap with dependency arrows, a kanban task board and release notes, already sorted by role, with three milestones.',
            '**Dated tasks**: the due items of every project page, ticked without leaving the page. **Mentioned in** lists the pages that cite the project.',
          ],
        },
      ],
    },
    tasks: {
      title: 'Tasks and reminders',
      summary: 'Due dates, reminders and the panel that gathers them.',
      keywords: 'task due date reminder notification panel date tomorrow overdue agenda',
      blocks: [
        {
          type: 'list',
          items: [
            'In a document, `@` suggests a date: “tomorrow 9am” creates a reminder. `/Reminder` adds one directly.',
            'In a database, a **date** column gives a due date, with a time and a reminder (on time, 5 minutes… 1 day before).',
            'The **Tasks panel** (tab next to Pages) gathers due dates: overdue, today, tomorrow… with a quick checkbox. Its **lists** show them from several angles: All, Today (overdue included), Upcoming, Flagged, Priority (by priority), Repeating and By page; the chosen list is remembered.',
            '**Task details**: under a checkbox, a quiet line shows its due date, repeat, reminder, priority and flag. A click on it, the calendar button shown on hover or {key:taskDetails} opens the details window: due date (Today, Tomorrow or a date, with a time), **Repeat** (every day, weekdays, every week, every month, every year), **Reminder** (before the due date, in 1 hour, in 4 hours or at a chosen time), **Priority** (low, medium, high) and **Flag**. A dated task joins the Tasks panel; ticked while it repeats, it stays open and moves to its next due date. When exported or printed, the due date follows the text of the task: “Call the harbour (Thursday, 12 March 2026)”.',
          ],
        },
        {
          type: 'tip',
          text: 'Reminders trigger a **system notification** and stay in the bell. When the window is closed, Inkoi stays in the **notification area** and reminders still ring; Settings › General › Background controls this icon and starting with your session.',
        },
      ],
    },
    connectors: {
      title: 'Connectors',
      summary:
        'Jira, Confluence, GitHub, Google Calendar, Notion, Craft, OneNote and webhooks, disabled by default.',
      keywords:
        'connector jira issue confluence page github account scope enterprise offline conflict queue issue label milestone google calendar notion webhook token cloud data center local network zscaler watch',
      blocks: [
        {
          type: 'p',
          text: 'Enable a connector in Settings › Connectors. Its `/` commands only appear once it is enabled; tokens and keys stay in the **system keychain**.',
        },
        {
          type: 'list',
          items: [
            '**Jira** (Cloud or self-hosted): `/Jira issue`, or paste a key (`PROJ-123`) or an address; `/Jira list`, `/My Jira issues`, `/Jira board`; notification of new assignments.',
            '**Confluence**: favorite and followed pages, card of a pasted page, notification when someone else edits it.',
            '**GitHub** (github.com or GitHub Enterprise Server, several accounts): **Sign in with GitHub** with a code to enter on GitHub’s page when the application offers it, or a **personal access token** (the **Create a token** link pre-fills the `repo`, `read:org` and `project` scopes). **Test** shows the account, the request limit and the **missing scopes**; a fine-grained token does not tell its permissions. Boards and pull requests will follow.',
            '**GitHub issues** (Pages panel button or command palette): pick a repository, then filter by state, labels, person, milestone or text; up to 1,000 issues scroll smoothly (↑ / ↓ to move between them). The open issue is edited beside the list: title and description, closing (completed or not planned) and reopening, labels, assignees, comments ({key:submit}). **New issue** creates one. Without a network, everything stays readable and each change waits, marked “waiting”.',
            '**GitHub issue block**: type “/ GitHub issue” then `owner/repo#123` or the issue address, or just paste them into an empty line. The card shows the state, title, labels and assignees; a click opens the issue in the Issues view. Offline, the last known version stays visible, with its date.',
            '**GitHub projects** (“Projects” tab of the GitHub view, or command palette): projects of your account, your organizations and the repository open in issues. The project’s **saved views** apply in one click (layout, columns, filter). In **Columns**, drag a card from one column to another (keyboard: Space to pick it up, arrows, Space to drop it) or use its “Move to” menu; columns follow the chosen field (status, priority, iteration…). **List** shows every field. The filter understands `label:`, `assignee:`, `is:open`, `no:status`, `<field>:value`. **Add an issue** puts it in the project. Offline, the last board read stays visible and a move waits. The `read:project` scope is needed (`project` to make changes).',
            '**Link a page or a roadmap item to an issue**: in a page, or in the content of a database row (open a timeline row), add a “/ GitHub issue” block or paste the issue address. The issue state (open, completed, not planned) then shows on the card and on the timeline row, even offline; in the Issues view, the issue’s **In Inkoi** section lists the pages and roadmaps that mention it.',
            '**GitHub repositories** (“Repositories” tab of the GitHub view, or command palette): your repositories and your organizations’, with description, language, stars, open issues and pull requests and last push. Filter by owner, show or hide forks and archived repositories, search names and descriptions, sort by activity, name, issues or stars. A click opens the repository’s issues. The list stays readable offline.',
            '**GitHub pull requests** (“Pull requests” tab of the GitHub view, or command palette): those waiting for your review, yours, those assigned to you and those of watched repositories (up to five accounts or organizations), with checks, review, conflicts and labels. A click opens the PR on GitHub. In a document, the / “GitHub pull requests” command inserts one of these lists; its first PRs are kept in the page, readable offline and in exports.',
            '**GitHub statistics** (“Statistics” tab of the GitHub view, or command palette): for a repository and a person (you by default, or one of the active people), commits, lines added and deleted per week, PRs opened, merged and reviewed, issues opened and closed, over 4 weeks, 3 months, 6 months or a year. Hover a bar, or browse the weeks with the arrow keys, to read its value; “Show the data” lists them in a table. Statistics are kept and refreshed at most once an hour; the first time, GitHub may need a moment to compute them.',
            '**GitHub offline**: what was read stays available without a network (with its date). Changes made without a network wait in **Offline changes** (Settings › Connectors › GitHub) and are sent by themselves when it comes back. If someone changed the same fields on GitHub meanwhile, GitHub keeps its version and yours is **offered to you again**: apply it anyway, post it as a comment or discard it.',
            '**Google Calendar** (read only): events in the database calendar and the Tasks panel, with their reminders.',
            '**Notion**: import of the pages and databases shared with your integration.',
            '**Craft**: direct import of a space through the Craft Connect API, without an export. In Craft, open “Connections” in the sidebar and click “Add Your First API Connection”, then paste its URL (and its token if it has one) in the connector; they stay in the system keychain. Check the documents: their sub-pages stay pages, whereas a Markdown export copies them as text into the parent page. Read only, at the rate Craft allows, can be stopped. A document already imported is not rewritten, unless you turn on “Update pages already imported”: a page you have not changed in Inkoi then takes its Craft version (its place, tags, appearance and the links to it stay, its earlier version is kept in the history); a page changed in Inkoi is kept and named in the report, unless you also turn on “Also replace pages changed in Inkoi”. Nothing is ever deleted: a sub-page removed from Craft stays in Inkoi.',
            '**OneNote**: import of sections of your notebooks (notebook → folder, sections and pages in their order, subpages, “To Do” boxes, tables, images, attachments, ink as a drawing). Register an application in Microsoft Entra (guide in the connector), paste its ID, sign in in the browser then check the sections. Read-only; a page already imported is left as it is.',
            '**Webhook**: sends a request to n8n, Zapier, Make…',
          ],
        },
        {
          type: 'tip',
          text: 'Behind a corporate proxy such as Zscaler, or for an internal server, turn on **Server on the local network** for the site: without it, Inkoi refuses private addresses for security.',
        },
      ],
    },
    sync: {
      title: 'Sync',
      summary: 'Find your pages on several devices, end-to-end encrypted.',
      keywords:
        'sync device folder onedrive drive nas syncthing qsync passphrase encryption conflict copy merge mirror join take over move change folder usb external drive yjs',
      blocks: [
        {
          type: 'p',
          text: 'Inkoi syncs through a **folder** you already sync (OneDrive, Google Drive, NAS share, Syncthing…), with no server and no account. Everything in it is **encrypted**: unreadable files and opaque names.',
        },
        {
          type: 'steps',
          items: [
            'On the first device, the one used as the reference: Settings › Sync, **Create a vault**, then choose the folder and a **passphrase**. Let it sync once.',
            'On the other device, wait for your tool (QSync, OneDrive…) to copy the “Inkoi” folder, then **Join a vault**: choose the same folder and enter the same passphrase. If the vault has not arrived yet, Inkoi says so and waits (“Check again”) instead of creating a second one.',
            'To start from the first device (a mirror copy), choose **Take over the vault**: this device takes the vault’s pages and spaces without sending its own. A copy of its database is made first, and its pages go to the trash. **Merge** instead adds its pages to those in the vault.',
          ],
        },
        {
          type: 'p',
          text: 'Each device only writes in its own folder of the vault: your sync tool should never create a conflicted copy. If it leaves some (“(1)”, “conflicted copy”, “sync-conflict”…), the dashboard lists them: Inkoi ignores them and you can delete them; if they come back, check that the tool syncs the folder only once.',
        },
        {
          type: 'p',
          text: 'To **change the vault folder** without creating a new vault, use **Move the vault…** (Settings › Sync): the vault is copied to the chosen folder, the copy is checked, then this device is linked to it without sending anything again. The old folder stays in place; deleting it is offered separately. On your other devices, **Change folder…** links them to the new folder. To join **another** vault, disconnect the device first. **Copy the vault…** makes a copy on a USB stick, an external drive or a network share: it can be taken over on any computer with **Join a vault** then **Take over the vault**, with the passphrase.',
        },
        {
          type: 'tip',
          text: 'The passphrase is never written to the folder: without it, the data cannot be read. A **document** edited on two devices combines both edits, block by block, without a copy; other pages keep the most recent version, the other one stays in a copy. Pins, covers and folder settings travel with their page. A page created by a newer version of Inkoi is kept as is: you can rename and move it, and its content opens after the update. After an update, the vault may move to a new format: update Inkoi on your other devices too so they keep syncing.',
        },
      ],
    },
    ai: {
      title: 'Artificial intelligence',
      summary: 'Improve, summarize or translate a chosen text, with your own key.',
      keywords:
        'ai artificial intelligence claude openai gemini copilot local model ollama lm studio key summarize translate',
      blocks: [
        {
          type: 'p',
          text: 'AI is **disabled** by default: nothing shows until you choose it in Settings › Artificial intelligence. It works with your key (Claude, OpenAI, Gemini), your GitHub Copilot subscription or a local model (LM Studio, Ollama…). With **GitHub Copilot CLI** installed and signed in on the computer, choose “GitHub Copilot”: no key is needed. The **Assistant** button (sparkles) in the title bar opens the chat.',
        },
        {
          type: 'list',
          items: [
            'Select some text: **improve**, **summarize**, **continue**, **translate**, **extract tasks**, or a free instruction.',
            'The answer shows as it comes; **Stop** interrupts it.',
            'Only the chosen text is sent; the key stays in the system keychain.',
          ],
        },
      ],
    },
    appearance: {
      title: 'Appearance and accessibility',
      summary: 'Themes, contrast, text size, animations and fonts.',
      keywords:
        'theme color dark light contrast text size font animation reduce accessibility keyboard focus css',
      blocks: [
        {
          type: 'list',
          items: [
            '**Themes** Papeterie, Lanterne, Brume and Ardoise, light and dark; the theme can follow the system.',
            '**High contrast**: two themes, picked automatically when the system asks for it.',
            '**Interface text size** from 90% to 150%: {key:uiLarger}, {key:uiSmaller}, {key:uiReset}. Page content keeps its own size.',
            '**Animations**: turned off by the setting or by the system’s “reduce motion”. **Subtle sounds** (task ticked, page opened, page dropped) are turned on in the same place; they are off by default.',
            '**Advanced mode**: each color can be adjusted, and contrast is checked as you go.',
            'Fonts, density, corners, shadows, layout and free CSS; a theme exports and imports as JSON (those of the old version too).',
            '**My themes**: save the current theme, then apply, rename, duplicate or delete your themes; the tweaks of an applied theme are saved into it.',
            'A **pack** (`.inkoi-pack`) gathers the current theme, your themes, your page styles (Style tab) and your decoration images: imported elsewhere, it gives the same look. A pack’s SVGs are cleaned as on import.',
          ],
        },
      ],
    },
    data: {
      title: 'Your data',
      summary: 'Backups, the “All my data” archive, Notion import and unreadable content.',
      keywords:
        'data archive zip export import backup notion trash unreadable quarantine pdf word markdown',
      blocks: [
        {
          type: 'list',
          items: [
            '**All my data** (Settings › Data): a ZIP archive readable without Inkoi, and its import, which overwrites nothing.',
            '**Notion import**: a “Markdown & CSV” export (ZIP), with no account and no network; a report lists what could not be converted as is.',
            '**Settings › Imports** gathers every source: Notion, Craft, Obsidian, Evernote, Google Keep, Google Docs, Apple Notes, Goodnotes, OneNote (through its connector), Word, Markdown and text, voice notes. **Obsidian**: the vault folder or a ZIP; [[Note]], [[Note|text]] and ![[image.png]] links become page links and images, the YAML front matter is removed, Obsidian’s settings and trash are ignored. **Evernote**: one or more notebooks exported as `.enex` (one folder per notebook); checkboxes, images, attachments, tags and dates are kept, encrypted text stays encrypted (🔒). **Google Keep**: the Takeout export (ZIP or unzipped folder); text, checklists, images, voice notes, links, labels (as tags) and pins are kept, archived notes go into a subfolder, the trash is skipped. **Google Docs**: `.docx` files (File › Download) or the Drive Takeout ZIP, folders kept; one document per file, with headings, lists, tables, images and footnotes. **Goodnotes**: the whole backup (Settings › Backup in Goodnotes, a ZIP file); folders and their icon, notebooks, pages in order and at the size of their PDF background, each PDF kept only once. Strokes, text boxes and images are not imported yet: the summary counts them, notebook by notebook, and a later version will add them to notebooks already imported. The import shows its progress notebook by notebook and can be stopped: notebooks already in stay, complete, and importing again picks up the others with no duplicate; “Update notebooks already imported” adds new pages without touching the ones you annotated. **Apple Notes**, or a single Goodnotes notebook exported on its own: these exports are PDFs; each PDF becomes a notebook with its pages as backgrounds, ready for the pen. **Markdown and text**: `.md` or `.txt` files, a ZIP or a folder; one document per file, folders kept, plain text line by line. Same rules as the other imports: nothing is overwritten, no duplicates on a second import, a report.',
            '**Craft import**: for a whole space, prefer the Craft Connect API (Craft connector), which keeps sub-pages. Otherwise, a Markdown or TextBundle export of a space, a folder or a document (ZIP, `.textpack` or `.md`), with the same rules, and the same “Update pages already imported” option for a second import; folders, subpages, images (the heaviest ones downsized to stay in the page), Focus and Block decorations (which Craft’s Markdown export writes as quotes), highlights, callouts, toggles and YouTube videos are kept. A list whose items have sub-items becomes a series of toggles with the block menu › Turn into… › Toggle block.',
            '**Export a page**: PDF, Word, Markdown, HTML, CSV or SVG depending on its type, from its menu; a diagram exports as SVG, a PNG image or PDF.',
            '**Automatic backup** before each update of the database format (`backups` folder, 5 kept).',
            '**Unreadable content** is set aside as is, never erased: the page says so and offers to start again from an empty page.',
          ],
        },
      ],
    },
    shortcuts: {
      title: 'Keyboard shortcuts',
      summary: 'All the shortcuts, with the keys of your system.',
      keywords: 'shortcut keyboard key ctrl cmd command',
      blocks: [
        {
          type: 'p',
          text: 'On macOS, ⌘ replaces Ctrl and ⌥ replaces Alt. The same list is in Settings › Keyboard shortcuts, with a filter.',
        },
        { type: 'shortcuts' },
      ],
    },
    releases: {
      title: 'Release notes',
      summary: 'What is new and fixed in each version.',
      keywords: 'version new changelog update fixes',
      blocks: [{ type: 'releases' }],
    },
  },
  releases: {
    installed: 'Installed',
    isNew: 'New',
    note: '',
    untranslated: 'This version is not translated yet: its notes are shown in French.',
    empty: 'No release notes yet: they will appear with the first published version.',
    sections: {
      '✨': 'New features',
      '🐛': 'Fixes',
      '⚡': 'Performance',
      '♻️': 'Code refactoring',
      '📚': 'Documentation',
    },
  },
  whatsNew: {
    title: 'What’s new in Inkoi {version}',
    hint: 'Find these notes at any time in the help ({key:help}).',
    close: 'Close',
    closeForever: 'Close and don’t show again',
    closeTitle: 'These notes will come back with the next update',
    closeForeverTitle: 'Don’t show what’s new after an update',
  },
};
