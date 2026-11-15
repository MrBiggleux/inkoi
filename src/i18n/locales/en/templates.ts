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
  },
  features: {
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
  },
  catalog: {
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
};
