import type { Messages } from '../../index';

export const samples: Messages['samples'] = {
  status: { todo: 'To do', doing: 'In progress', done: 'Done' },
  priority: { high: 'High', medium: 'Medium', low: 'Low' },

  tasks: {
    title: 'Tasks',
    props: {
      task: 'Task',
      status: 'Status',
      priority: 'Priority',
      tags: 'Tags',
      due: 'Due',
    },
    tags: { personal: 'Personal', work: 'Work', home: 'Home', shopping: 'Shopping' },
    rows: {
      meeting: "Prepare Monday's meeting",
      garage: 'Call the garage',
      bulbs: 'Buy light bulbs',
      report: 'Send the monthly report',
      tickets: 'Book the train tickets',
    },
    views: { board: 'Kanban', list: 'List', calendar: 'Calendar', timeline: 'Timeline' },
  },

  project: {
    title: 'Project Atlas',
    props: {
      ticket: 'Ticket',
      stage: 'Stage',
      owner: 'Owner',
      estimate: 'Estimate (days)',
      type: 'Type',
      start: 'Start',
      milestone: 'Milestone',
      approved: 'Approved',
      priority: 'Priority',
    },
    stages: {
      backlog: 'Backlog',
      todo: 'To do',
      doing: 'In progress',
      review: 'In review',
      shipped: 'Shipped',
    },
    types: { feature: 'Feature', bug: 'Bug', design: 'Design', tech: 'Technical' },
    priorities: { high: 'High', medium: 'Medium', low: 'Low' },
    rows: {
      mockups: 'Home screen mockups',
      auth: 'Authentication API',
      pdfCrash: 'Crash when exporting to PDF',
      loadTests: 'Load testing',
      pricing: 'Pricing page',
    },
    views: {
      board: 'Board',
      all: 'All tickets',
      milestones: 'Milestones',
      planning: 'Schedule',
    },
  },

  planning: {
    title: 'Launch schedule',
    props: {
      task: 'Task',
      phase: 'Phase',
      start: 'Start',
      end: 'End',
      progress: 'Progress',
      owner: 'Owner',
      status: 'Status',
    },
    phases: {
      scoping: 'Scoping',
      design: 'Design',
      build: 'Build',
      launch: 'Launch',
    },
    rows: {
      workshops: 'Requirements workshops',
      brief: 'Project brief signed off',
      mockups: 'Mockups',
      architecture: 'Technical architecture',
      development: 'User flow development',
      content: 'Content and translations',
      acceptance: 'Acceptance testing',
      training: 'Team training',
      golive: 'Go-live',
      review: 'Retrospective',
    },
    views: { planning: 'Schedule', table: 'Table', board: 'Kanban' },
  },

  crm: {
    title: 'Contacts',
    props: {
      name: 'Name',
      company: 'Company',
      status: 'Status',
      email: 'Email',
      phone: 'Phone',
      value: 'Value',
      lastContact: 'Last contact',
    },
    statuses: {
      prospect: 'Prospect',
      talking: 'In talks',
      client: 'Client',
      inactive: 'Inactive',
    },
    views: { contacts: 'Contacts', pipeline: 'Pipeline' },
  },

  reading: {
    title: 'My library',
    props: {
      title: 'Title',
      author: 'Author',
      status: 'Status',
      genre: 'Genre',
      rating: 'Rating /5',
    },
    statuses: { toRead: 'To read', reading: 'Reading', read: 'Read' },
    genres: {
      novel: 'Novel',
      essay: 'Non-fiction',
      scifi: 'Sci-fi',
      crime: 'Crime',
      comics: 'Comics',
    },
    books: { stranger: 'The Stranger', hound: 'The Hound of the Baskervilles' },
    views: { shelf: 'Shelf', all: 'All books' },
  },

  budget: {
    title: 'Monthly budget',
    headers: {
      category: 'Category',
      planned: 'Planned',
      actual: 'Actual',
      difference: 'Difference',
      share: '% of actual',
    },
    rows: {
      housing: 'Housing',
      groceries: 'Groceries',
      transport: 'Transport',
      leisure: 'Leisure',
      health: 'Health',
      savings: 'Savings',
    },
    total: 'Total',
    within: 'Within budget',
    over: 'Over budget',
    chart: 'Planned vs actual by category',
  },

  invoice: {
    title: 'Quote no. 2026-014',
    headers: {
      item: 'Description',
      quantity: 'Quantity',
      unitPrice: 'Unit price (excl. VAT)',
      total: 'Total (excl. VAT)',
    },
    rows: {
      workshop: 'Scoping workshop (day)',
      mockups: 'Interactive mockups',
      development: 'Development (day)',
      golive: 'Production deployment',
    },
    totalExcl: 'Total excl. VAT',
    vat: 'VAT 20%',
    totalIncl: 'Total incl. VAT',
  },

  habits: {
    title: "This week's habits",
    headers: { habit: 'Habit', success: 'Success' },
    rows: {
      meditate: 'Meditate 10 min',
      walk: 'Walk 8,000 steps',
      read: 'Read 20 pages',
      screens: 'No screens after 10 pm',
    },
    chart: 'Success rate',
  },

  meeting: {
    title: 'Team meeting — {date}',
    participantsLabel: 'Attendees: ',
    participants: 'Camille, Lucas, Inès',
    goalLabel: 'Goal: ',
    goal: 'review the launch and assign the next actions.',
    agenda: 'Agenda',
    agendaItems: {
      sprint: 'Sprint progress',
      feedback: 'Feedback from early users',
      planning: 'Launch schedule',
    },
    notes: 'Notes',
    notesItems: {
      sprint: 'The sprint is 80% done: the PDF export and load testing remain.',
      testers: 'Testers like the dark mode; search needs to be more visible.',
    },
    decisions: 'Decisions',
    decision: 'Public beta launch pushed back by a week to stabilise the export.',
    actions: 'Action items',
    actionItems: {
      lucas: 'Lucas — fix the PDF export crash',
      ines: 'Inès — write the beta announcement',
      camille: 'Camille — share the final mockups',
    },
  },

  journal: {
    morning: '☀️ This morning',
    grateful: "Three things I'm grateful for:",
    priorities: "Today's three priorities:",
    evening: '🌙 This evening',
    wentWell: 'What went well:',
    learned: 'What I learned:',
  },

  week: {
    title: 'My week',
    goals: '🎯 Goals',
    goalItems: {
      presentation: 'Finish the presentation',
      sport: 'Exercise 3 times',
      parents: 'Call my parents',
    },
    weekend: 'Weekend',
    outings: 'Ideas for outings…',
  },

  revision: {
    title: 'Physics — Kinetic energy',
    definition: 'Definition',
    definitionBefore: 'Kinetic energy is the energy a body has because of its ',
    definitionMark: 'motion',
    definitionAfter: '.',
    formula: 'Ek = ½ × m × v²   (m in kg, v in m/s, Ek in joules)',
    application: 'Example',
    car: 'A 1,200 kg car is travelling at 90 km/h, i.e. 25 m/s:',
    faster: 'At 130 km/h (36.1 m/s), the energy more than doubles:',
    questions: 'Questions',
    questionItems: {
      double: 'What happens to Ek if the speed doubles?',
      braking: 'Why does the braking distance increase so quickly?',
    },
  },

  notebooks: {
    cornell: "Today's lecture",
    music: 'Composition',
    tablature: 'Riffs',
    sketch: 'Sketches',
    storyboard: 'Storyboard',
    blackboard: 'Blackboard',
  },

  trip: {
    title: 'Trip to Lisbon',
    itinerary: {
      title: 'Itinerary',
      props: { step: 'Stop', type: 'Type', when: 'When', booked: 'Booked', link: 'Link' },
      types: {
        transport: 'Transport',
        lodging: 'Accommodation',
        visit: 'Sightseeing',
        restaurant: 'Restaurant',
      },
      rows: {
        flight: 'Flight Paris → Lisbon',
        hotel: 'Hotel in Alfama',
        belem: 'Belém Tower',
        dinner: 'Dinner at Time Out Market',
        sintra: 'Sintra',
      },
      views: { calendar: 'Calendar', list: 'List' },
    },
    packing: {
      title: 'Packing list',
      essentials: 'Essentials',
      essentialItems: {
        id: 'Passport / ID card',
        chargers: 'Chargers',
        adapter: 'Plug adapter',
        toiletries: 'Toiletry bag',
      },
      clothes: 'Clothes',
      clothesItems: {
        shoes: 'Walking shoes',
        jacket: 'Light jacket',
        swimsuit: 'Swimsuit',
      },
    },
    budget: {
      title: 'Trip budget',
      headers: { item: 'Item', amount: 'Amount' },
      rows: {
        flights: 'Flights',
        hotel: 'Hotel (3 nights)',
        meals: 'Meals',
        visits: 'Sightseeing',
        transport: 'Local transport',
      },
      total: 'Total',
      perDay: 'Per day',
      chart: 'Breakdown',
    },
  },

  welcome: {
    title: 'Welcome to Inkoi',
    description:
      "Your notebook for notes, tasks and drawings, **on your device**. Click this text to edit it: it is the page's *description*, in Markdown (`code`, [links](https://www.markdownguide.org)).",
    intro: 'Your notes stay on your device. ',
    introBold: 'No account, no subscription.',
    start: 'Getting started',
    steps: {
      slash: 'Type “/” to insert a block: heading, list, quote, code, calculation…',
      select: 'Select text to format it or ask the AI',
      tasks: 'Open “Tasks”: kanban, calendar and reminders',
      notebook: 'Create a handwritten notebook and pick its paper (sheet music, Cornell, graph…)',
      templates: 'Browse the templates with the “New” button',
      palette: 'Open the command palette with {keys}',
    },
    calcTitle: 'Calculations in your text',
    inlineCalc:
      'Type an expression followed by “=” and a space, and the result is added: 1250 * 12 = 15000',
    calcBlocks:
      'Calculation blocks (“/” then Calculation) update as you type; the ? button lists the functions:',
  },
  examples: 'Examples',

  demo: {
    folder: 'Demo',
    /** Livre d'exemple (L1.2). */
    book: {
      title: 'The Lighthouse in the Mist',
      author: 'Camille Martin',
      cover: 'Cover',
      titlePage: 'Title page',
      part: 'Part One',
      chapter1: 'Chapter 1 — Arrival',
      text1: 'The mist was rising from the sea when the boat finally touched the village quay.',
      chapter2: 'Chapter 2 — The lantern',
      text2:
        'Every evening, someone lit the lantern of the old lighthouse, which no one had kept for years.',
      index: 'Index',
      /** Termes marqués pour l'index (L1.7), séparés par des virgules. */
      indexTerms: 'mist, sea, lantern, lighthouse',
    },
    tracking: {
      title: 'Acme project tracking',
      introBefore: 'Tickets from the demo site ',
      introAfter: ': type “/” then “Jira” to add more.',
      footnote:
        'A simulated site: nothing is sent to Jira or Confluence. Add a footnote with “/ Footnote”.',
      issue: 'Tracked ticket',
      mine: 'My tickets',
      board: 'Project board',
      boardName: 'ACME board',
      docs: 'Confluence documentation',
      confluenceHint: 'Paste the address of a Confluence page to show its card.',
    },
    flow: 'Leave request process',
    inspirations: 'Inspiration',
    architecture: 'Application architecture',
  },

  leaveFlow: {
    start: 'Time off needed',
    submit: 'Submit the request',
    hris: 'HR system',
    balance: 'Enough days left?',
    manager: 'Manager approval',
    refused: 'Request declined',
    confirmed: 'Confirmation sent',
    note: 'Response time: 48 business hours',
    records: 'records',
    yes: 'yes',
    no: 'no',
  },

  architecture: {
    zone: 'Application zone',
    users: 'Users',
    internet: 'Internet',
    firewall: 'Firewall',
    loadBalancer: 'Load balancer',
    serverA: 'Server A',
    serverB: 'Server B',
    queue: 'Message queue',
    monitoring: 'Monitoring',
    note: 'Encrypted backup every night',
    metrics: 'metrics',
  },

  inspiration: {
    poster: 'Poster — Spring',
    posterCaption: 'Version chosen for the March fair',
    waves: '“Waves” pattern',
    note: 'Ideas for the website redesign:\n— warm colours, serif typography\n— lots of white space\n— full-width photos',
    grid: 'Colour grid',
    artNouveau: 'Art Nouveau — Wikipedia',
    artNouveauUrl: 'https://en.wikipedia.org/wiki/Art_Nouveau',
    artNouveauCaption: 'Plant-like curves, posters by Mucha',
    summer: 'Cover — Summer',
    tags: {
      posters: 'Posters',
      colors: 'Colours',
      animation: 'Animation',
      patterns: 'Patterns',
      ideas: 'Ideas',
      references: 'References',
      tools: 'Tools',
    },
  },
};
