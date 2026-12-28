import type { Messages } from '../../index';

export const templates: Messages['templates'] = {
  title: 'Templates',
  all: 'All',
  mine: 'My templates',
  search: 'Search templates…',
  target: 'Pages will be created in the “{folder}” folder.',
  personal: 'Personal template',
  deleteMine: 'Delete this template',
  emptyMine:
    'No personal templates yet. Open a page, then choose “⋯ › Save as template” to reuse it.',
  created: '“{name}” created',
  createdIn: '“{name}” created in “{folder}”',
  categories: {
    productivite: 'Productivity',
    travail: 'Work',
    personnel: 'Personal',
    etudes: 'Study',
    creatif: 'Creative',
  },
  save: {
    title: 'Save as template',
    name: 'Template name',
    defaultName: 'My template',
    description: 'Description (optional)',
    cancel: 'Cancel',
    submit: 'Save',
    saved: 'Template saved to “My templates”',
    awaiting:
      'This page is waiting for changes from another device: the template will keep what has already arrived here.',
  },
  features: {
    mindmap: 'Mind map',
    dependencies: 'Dependencies',
    bookChapters: 'Cover and chapters',
    notesIndex: 'Notes and index',
    pdfEpub: 'PDF and EPUB export',
    kanban: 'Kanban',
    reminders: 'Reminders',
    calendar: 'Calendar',
    planning: 'Schedule',
    customFields: 'Custom fields',
    timeline: 'Timeline',
    progress: 'Progress',
    milestones: 'Milestones',
    emailLinks: 'Email links',
    sum: 'Sum',
    pipeline: 'Pipeline',
    ratings: 'Ratings',
    average: 'Average',
    formulas: 'Formulas',
    chart: 'Chart',
    currency: 'Currency',
    vat: 'VAT',
    percentage: 'Percentage',
    checkboxes: 'Checkboxes',
    routine: 'Routine',
    calcBlock: 'Calculation block',
    highlight: 'Highlighting',
    cornell: 'Cornell method',
    music: 'Music',
    drawing: 'Drawing',
    panels: 'Panels',
    darkPaper: 'Dark paper',
    folder: 'Folder',
    budget: 'Budget',
    trackers: 'Tracker grids',
    handwriting: 'Handwritten',
    dotPaper: 'Dot paper',
    summaryArea: 'Summary area',
    recipeSheet: 'Laid-out record',
    printable: 'Printing',
    stickyNotes: 'Sticky notes',
    frames: 'Frames',
  },
  catalog: {
    // Tableaux blancs (ADR 0023, lot W1.8) : la rétrospective en tête.
    retrospective: {
      name: 'Retrospective',
      description: 'What went well and what to improve, in two frames of sticky notes.',
    },
    swot: {
      name: 'SWOT analysis',
      description: 'Strengths, weaknesses, opportunities and threats: four frames to fill in.',
    },
    empathie: {
      name: 'Empathy map',
      description: 'What a person says, thinks, does and feels, to understand them better.',
    },
    semaineTableau: {
      name: 'Week on the board',
      description: 'One frame per day, and sticky notes to spread across the week.',
    },
    logiciel: {
      name: 'Software project',
      description:
        'A Project page with its idea map, its roadmap with arrows, the task board and the release notes.',
    },
    roman: {
      name: 'Novel',
      description: 'A book ready to write: cover, title page, contents and three chapters.',
    },
    essai: {
      name: 'Essay',
      description: 'A reasoned book: introduction, three chapters, a sample footnote and an index.',
    },
    taches: {
      name: 'Tasks and reminders',
      description:
        'A to-do list with priorities, due dates and reminders, as a kanban board, table or calendar.',
    },
    projet: {
      name: 'Project management',
      description: 'A team kanban board: backlog, review, owners, estimates and milestones.',
    },
    planning: {
      name: 'Project schedule',
      description:
        'A Microsoft Project-style Gantt chart: phases, tasks, durations, progress and milestones.',
    },
    crm: {
      name: 'Contacts and clients',
      description: 'A mini CRM: companies, contact details, sales status and estimated value.',
    },
    lecture: {
      name: 'Reading list',
      description: 'Books to read, in progress and finished, with author, genre and rating.',
    },
    budget: {
      name: 'Monthly budget',
      description:
        'Planned, actual and difference by category, with calculated totals and a chart.',
    },
    devis: {
      name: 'Quote / invoice',
      description: 'Line items, quantities, unit prices, VAT and grand total, calculated for you.',
    },
    habitudes: {
      name: 'Habit tracker',
      description: 'One row per habit, one column per day, with a calculated success rate.',
    },
    reunion: {
      name: 'Meeting notes',
      description: 'Attendees, agenda, decisions and action items with owners.',
    },
    suivis: {
      name: 'Monthly trackers',
      description:
        'Habits, mood and reading in grids, ticked with the keyboard, a finger or a pen.',
    },
    suivisManuscrits: {
      name: 'Handwritten trackers',
      description:
        'A dot-paper notebook to fill in with a pen: monthly habits, year of moods, reading.',
    },
    journal: {
      name: 'Daily journal',
      description: 'Gratitude, priorities for the day and an evening review.',
    },
    semaine: {
      name: 'Weekly planner',
      description: 'Goals, appointments and tasks laid out day by day.',
    },
    revision: {
      name: 'Revision sheet',
      description: 'Definitions, key concepts, calculated formulas and self-test questions.',
    },
    cornellDoc: {
      name: 'Cornell notes',
      description:
        'Cues on the left, notes on the right, summary at the bottom: the Cornell method, with the keyboard.',
    },
    recettes: {
      name: 'Recipe book',
      description:
        'A gallery of recipes with photos; each record shows servings, time, difficulty, ingredients and steps, and prints.',
    },
    cornell: {
      name: 'Lecture notes (Cornell)',
      description:
        'The Cornell method: cues on the left, notes on the right, summary at the bottom.',
    },
    partition: {
      name: 'Sheet music',
      description: 'Blank staves to compose or copy out a melody with a stylus.',
    },
    tablature: {
      name: 'Guitar tab',
      description: 'Six strings per staff to write down riffs and chords.',
    },
    croquis: {
      name: 'Sketchbook',
      description: 'Subtle dotted paper for drawing, diagramming and layouts.',
    },
    storyboard: {
      name: 'Storyboard',
      description: 'Six captioned panels for a video, a comic or a user journey.',
    },
    ardoise: {
      name: 'Blackboard',
      description: 'Squared slate paper to explain, calculate and draw in chalk.',
    },
    voyage: {
      name: 'Plan a trip',
      description: 'A complete folder: itinerary on a calendar, packing checklist and budget.',
    },
  },
  book: {
    novelTitle: 'My novel',
    essayTitle: 'My essay',
    novel1:
      'Start with a scene: a place, a moment, a character who wants something. Delete this text when you are ready.',
    novel2: 'Complicate things: an obstacle, an encounter, a hard decision.',
    novel3: 'Head for the end: what changes for your character, and what they keep.',
    intro:
      'Present the question of the essay, why it matters, and the path the reader will follow.',
    essay1: 'First argument: an idea, an example and the source that supports it.',
    essay2: 'Second argument: a serious objection, and what answers it.',
    essay3: 'Conclusion: what the argument establishes, and what remains open.',
    footnote: 'A footnote: the reference of the source, for example.',
    indexTerms: 'argument, source, objection',
  },
};
