/**
 * Contenu des modèles et des pages d'exemple (`src/features/templates/`, échantillons des
 * diagrammes et du portfolio). Il est écrit dans la page à sa création, dans la langue de
 * l'interface à ce moment-là, puis appartient à l'utilisateur. Les options des bases ne
 * contiennent jamais « : » (séparateur du nom et de la couleur dans `builders.ts`).
 */
export const samples = {
  /** Statuts et priorités communs à plusieurs bases. */
  status: { todo: 'À faire', doing: 'En cours', done: 'Terminé' },
  priority: { high: 'Haute', medium: 'Moyenne', low: 'Basse' },

  tasks: {
    title: 'Tâches',
    props: {
      task: 'Tâche',
      status: 'Statut',
      priority: 'Priorité',
      tags: 'Étiquettes',
      due: 'Échéance',
    },
    tags: { personal: 'Perso', work: 'Travail', home: 'Maison', shopping: 'Courses' },
    rows: {
      meeting: 'Préparer la réunion de lundi',
      garage: 'Appeler le garage',
      bulbs: 'Acheter des ampoules',
      report: 'Envoyer le rapport mensuel',
      tickets: 'Réserver les billets de train',
    },
    views: { board: 'Kanban', list: 'Liste', calendar: 'Calendrier', timeline: 'Chronologie' },
  },

  project: {
    title: 'Projet Atlas',
    props: {
      ticket: 'Ticket',
      stage: 'Étape',
      owner: 'Responsable',
      estimate: 'Estimation (j)',
      type: 'Type',
      start: 'Début',
      milestone: 'Jalon',
      approved: 'Validé',
      priority: 'Priorité',
    },
    stages: {
      backlog: 'Backlog',
      todo: 'À faire',
      doing: 'En cours',
      review: 'En revue',
      shipped: 'Livré',
    },
    types: { feature: 'Fonctionnalité', bug: 'Bug', design: 'Design', tech: 'Technique' },
    priorities: { high: 'Haute', medium: 'Moyenne', low: 'Basse' },
    rows: {
      mockups: "Maquettes de l'écran d'accueil",
      auth: "API d'authentification",
      pdfCrash: "Plantage à l'export PDF",
      loadTests: 'Tests de charge',
      pricing: 'Page de tarification',
    },
    views: {
      board: 'Tableau de bord',
      all: 'Tous les tickets',
      milestones: 'Jalons',
      planning: 'Planning',
    },
  },

  planning: {
    title: 'Planning du lancement',
    props: {
      task: 'Tâche',
      phase: 'Phase',
      start: 'Début',
      end: 'Fin',
      progress: 'Avancement',
      owner: 'Responsable',
      status: 'Statut',
    },
    phases: {
      scoping: 'Cadrage',
      design: 'Conception',
      build: 'Réalisation',
      launch: 'Lancement',
    },
    rows: {
      workshops: 'Ateliers de besoins',
      brief: 'Note de cadrage validée',
      mockups: 'Maquettes',
      architecture: 'Architecture technique',
      development: 'Développement du parcours',
      content: 'Contenus et traductions',
      acceptance: 'Recette',
      training: 'Formation des équipes',
      golive: 'Mise en ligne',
      review: 'Bilan',
    },
    views: { planning: 'Planning', table: 'Tableau', board: 'Kanban' },
  },

  crm: {
    title: 'Contacts',
    props: {
      name: 'Nom',
      company: 'Entreprise',
      status: 'Statut',
      email: 'E-mail',
      phone: 'Téléphone',
      value: 'Valeur',
      lastContact: 'Dernier contact',
    },
    statuses: {
      prospect: 'Prospect',
      talking: 'En discussion',
      client: 'Client',
      inactive: 'Inactif',
    },
    views: { contacts: 'Contacts', pipeline: 'Pipeline' },
  },

  reading: {
    title: 'Ma bibliothèque',
    props: {
      title: 'Titre',
      author: 'Auteur',
      status: 'Statut',
      genre: 'Genre',
      rating: 'Note /5',
      pages: 'Pages',
      pagesRead: 'Pages lues',
      progress: 'Avancement (%)',
    },
    statuses: { toRead: 'À lire', reading: 'En cours', read: 'Lu' },
    genres: { novel: 'Roman', essay: 'Essai', scifi: 'SF', crime: 'Policier', comics: 'BD' },
    books: { stranger: "L'Étranger", hound: 'Le Chien des Baskerville' },
    sheet: {
      quotes: 'Citations',
      quote: '« Une phrase à garder… » — page 42',
      notes: 'Mes notes',
      note: 'Ce que ce livre m’a apporté, ce qu’il m’a rappelé…',
    },
    views: { shelf: 'Étagère', all: 'Tous les livres' },
  },

  budget: {
    title: 'Budget mensuel',
    headers: {
      category: 'Catégorie',
      planned: 'Prévu',
      actual: 'Réel',
      difference: 'Écart',
      share: '% du réel',
    },
    rows: {
      housing: 'Logement',
      groceries: 'Courses',
      transport: 'Transports',
      leisure: 'Loisirs',
      health: 'Santé',
      savings: 'Épargne',
    },
    total: 'Total',
    within: 'Dans le budget',
    over: 'Dépassement',
    chart: 'Prévu et réel par catégorie',
  },

  invoice: {
    title: 'Devis n° 2026-014',
    headers: {
      item: 'Désignation',
      quantity: 'Quantité',
      unitPrice: 'Prix unitaire HT',
      total: 'Total HT',
    },
    rows: {
      workshop: 'Atelier de cadrage (jour)',
      mockups: 'Maquettes interactives',
      development: 'Développement (jour)',
      golive: 'Mise en production',
    },
    totalExcl: 'Total HT',
    vat: 'TVA 20 %',
    totalIncl: 'Total TTC',
  },

  habits: {
    title: 'Habitudes de la semaine',
    headers: { habit: 'Habitude', success: 'Réussite' },
    rows: {
      meditate: 'Méditer 10 min',
      walk: 'Marcher 8 000 pas',
      read: 'Lire 20 pages',
      screens: "Pas d'écran après 22 h",
    },
    chart: 'Taux de réussite',
  },

  meeting: {
    title: "Réunion d'équipe — {date}",
    participantsLabel: 'Participants : ',
    participants: 'Camille, Lucas, Inès',
    goalLabel: 'Objectif : ',
    goal: 'faire le point sur le lancement et répartir les prochaines actions.',
    agenda: 'Ordre du jour',
    agendaItems: {
      sprint: 'Avancement du sprint',
      feedback: 'Retours des premiers utilisateurs',
      planning: 'Planning du lancement',
    },
    notes: 'Notes',
    notesItems: {
      sprint: "Le sprint est à 80 % : il reste l'export PDF et les tests de charge.",
      testers: 'Les testeurs apprécient le mode sombre ; la recherche doit être plus visible.',
    },
    decisions: 'Décisions',
    decision: "Lancement de la bêta publique repoussé d'une semaine pour stabiliser l'export.",
    actions: 'Actions',
    actionsHint: 'Une date ajoutée avec « @ » envoie l’action dans le panneau Tâches.',
    actionItems: {
      lucas: "Lucas — corriger le plantage de l'export PDF",
      ines: "Inès — rédiger l'annonce de la bêta",
      camille: 'Camille — partager les maquettes finales',
    },
  },

  journal: {
    morning: '☀️ Ce matin',
    grateful: 'Trois choses pour lesquelles je suis reconnaissant·e :',
    priorities: 'Les trois priorités du jour :',
    evening: '🌙 Ce soir',
    wentWell: "Ce qui s'est bien passé :",
    learned: "Ce que j'ai appris :",
  },

  week: {
    title: 'Ma semaine',
    goals: '🎯 Objectifs',
    goalItems: {
      presentation: 'Terminer la présentation',
      sport: 'Faire du sport 3 fois',
      parents: 'Appeler mes parents',
    },
    weekend: 'Week-end',
    outings: 'Idées de sorties…',
  },

  revision: {
    title: 'Physique — Énergie cinétique',
    definition: 'Définition',
    /** Phrase coupée autour du mot surligné : avant, mot, après. */
    definitionBefore: "L'énergie cinétique est l'énergie que possède un corps du fait de son ",
    definitionMark: 'mouvement',
    definitionAfter: '.',
    formula: 'Ec = ½ × m × v²   (m en kg, v en m/s, Ec en joules)',
    application: 'Application',
    car: 'Une voiture de 1 200 kg roule à 90 km/h, soit 25 m/s :',
    faster: "À 130 km/h (36,1 m/s), l'énergie est plus que doublée :",
    questions: 'Questions',
    questionItems: {
      double: 'Que devient Ec si la vitesse double ?',
      braking: 'Pourquoi la distance de freinage augmente-t-elle si vite ?',
    },
  },

  /** Titres des carnets créés par les modèles. */
  /** Suivis du bullet journal (#115). */
  trackers: {
    title: 'Suivis du mois',
    intro:
      'Cochez un jour d’un clic, au doigt ou au stylet, ou au clavier (flèches, puis Espace). Glissez pour remplir plusieurs jours d’un coup.',
    habits: 'Habitudes',
    habitRows: {
      sport: 'Sport',
      water: 'Boire 1,5 L d’eau',
      read: 'Lire 20 minutes',
      bed: 'Couché avant 23 h',
    },
    mood: 'Humeur',
    reading: 'Lectures',
    handTitle: 'Suivis manuscrits',
    handHint:
      'Cochez, coloriez ou tracez une croix au stylet ; le surligneur colore une case d’un geste.',
    columns: { book: 'Livre', author: 'Auteur', started: 'Début', finished: 'Fin', rating: 'Note' },
  },
  cornell: {
    title: 'Cours — la photosynthèse',
    cues: 'Mots-clés et questions',
    cueItems: {
      chlorophyll: 'Chlorophylle ?',
      where: 'Où se passe-t-elle ?',
      equation: 'Équation',
    },
    notes: 'Notes',
    noteItems: {
      chlorophyll: 'Les plantes captent la lumière grâce à la chlorophylle.',
      where: 'Elle a lieu dans les chloroplastes, surtout dans les feuilles.',
      equation: '6 CO₂ + 6 H₂O → C₆H₁₂O₆ + 6 O₂',
    },
    summary: 'Résumé',
    summaryText: 'En deux ou trois phrases, l’essentiel du cours : à relire avant l’examen.',
  },
  notebooks: {
    cornell: 'Cours du jour',
    music: 'Composition',
    tablature: 'Riffs',
    sketch: 'Croquis',
    storyboard: 'Storyboard',
    blackboard: 'Tableau',
    cornellCues: 'Mots-clés',
    cornellNotes: 'Notes',
    cornellSummary: 'Résumé',
  },

  trip: {
    title: 'Voyage à Lisbonne',
    photos: 'Photos du voyage',
    map: {
      title: 'Carte du séjour',
      airport: 'Aéroport',
      hint: 'Carte simplifiée, sans connexion : déplacez les lieux, tracez le trajet au stylet.',
    },
    itinerary: {
      title: 'Itinéraire',
      props: { step: 'Étape', type: 'Type', when: 'Quand', booked: 'Réservé', link: 'Lien' },
      types: {
        transport: 'Transport',
        lodging: 'Hébergement',
        visit: 'Visite',
        restaurant: 'Restaurant',
      },
      rows: {
        flight: 'Vol Paris → Lisbonne',
        hotel: 'Hôtel à Alfama',
        belem: 'Tour de Belém',
        dinner: 'Dîner au Time Out Market',
        sintra: 'Sintra',
      },
      views: { calendar: 'Calendrier', list: 'Liste' },
    },
    packing: {
      title: 'Valise',
      essentials: 'Essentiels',
      essentialItems: {
        id: "Passeport / carte d'identité",
        chargers: 'Chargeurs',
        adapter: 'Adaptateur',
        toiletries: 'Trousse de toilette',
      },
      clothes: 'Vêtements',
      clothesItems: {
        shoes: 'Chaussures de marche',
        jacket: 'Veste légère',
        swimsuit: 'Maillot de bain',
      },
    },
    budget: {
      title: 'Budget du voyage',
      headers: { item: 'Poste', amount: 'Montant' },
      rows: {
        flights: 'Vols',
        hotel: 'Hôtel (3 nuits)',
        meals: 'Repas',
        visits: 'Visites',
        transport: 'Transports locaux',
      },
      total: 'Total',
      perDay: 'Par jour',
      chart: 'Répartition',
    },
  },

  /** Page d'accueil du premier lancement. */
  welcome: {
    title: 'Bienvenue dans Inkoi',
    description:
      "Votre carnet de notes, de tâches et de dessins, **sur votre appareil**. Cliquez sur ce texte pour le modifier : c'est la *description* de la page, en Markdown (`code`, [liens](https://www.markdownguide.org)).",
    intro: 'Vos notes restent sur votre appareil. ',
    introBold: 'Aucun compte, aucun abonnement.',
    start: 'Pour commencer',
    steps: {
      slash: 'Tapez « / » pour insérer un bloc : titre, liste, citation, code, calcul…',
      select: "Sélectionnez du texte pour le mettre en forme ou demander à l'IA",
      tasks: 'Ouvrez « Tâches » : kanban, calendrier et rappels',
      notebook:
        'Créez un carnet manuscrit et choisissez son papier (partition, Cornell, millimétré…)',
      templates: 'Parcourez les modèles avec le bouton « Nouveau »',
      palette: 'Ouvrez la palette de commandes avec {keys}',
    },
    calcTitle: 'Calculs dans le texte',
    inlineCalc:
      "Tapez une opération suivie de « = » et d'une espace, le résultat s'ajoute : 1250 * 12 = 15000",
    calcBlocks:
      'Les blocs de calcul (« / » puis Calcul) se mettent à jour à mesure que vous tapez ; le bouton ? liste les fonctions :',
  },
  examples: 'Exemples',

  /** Dossier de la démo (`npm run dev`). */
  demo: {
    folder: 'Démo',
    /** Livre d'exemple (L1.2). */
    book: {
      title: 'Le Phare des brumes',
      author: 'Camille Martin',
      cover: 'Couverture',
      titlePage: 'Page de titre',
      part: 'Première partie',
      chapter1: 'Chapitre 1 — L’arrivée',
      text1: 'La brume montait de la mer quand le bateau toucha enfin le quai du village.',
      chapter2: 'Chapitre 2 — La lanterne',
      text2:
        'Chaque soir, quelqu’un allumait la lanterne du vieux phare, que personne ne gardait plus depuis des années.',
      index: 'Index',
      /** Termes marqués pour l'index (L1.7), séparés par des virgules. */
      indexTerms: 'brume, mer, lanterne, phare',
    },
    tracking: {
      title: 'Suivi du projet Acme',
      /** Phrase coupée autour du nom du site, en gras : avant, après. */
      introBefore: 'Tickets du site de démonstration ',
      introAfter: ' : tapez « / » puis « Jira » pour en ajouter.',
      footnote:
        'Site simulé : rien ne part vers Jira ni Confluence. Une note de bas de page s’ajoute par « / Note de bas de page ».',
      issue: 'Ticket suivi',
      mine: 'Mes tickets',
      board: 'Tableau du projet',
      boardName: 'Tableau ACME',
      docs: 'Documentation Confluence',
      confluenceHint: 'Collez l’adresse d’une page Confluence pour en afficher la carte.',
    },
    flow: 'Processus de congés',
    inspirations: 'Inspirations',
    architecture: 'Architecture applicative',
  },

  /** Diagramme d'exemple : demande de congés. */
  leaveFlow: {
    start: 'Besoin de congés',
    submit: 'Saisir la demande',
    hris: 'SIRH',
    balance: 'Solde suffisant ?',
    manager: 'Validation du manager',
    refused: 'Demande refusée',
    confirmed: 'Confirmation envoyée',
    note: 'Délai de réponse : 48 h ouvrées',
    records: 'enregistre',
    yes: 'oui',
    no: 'non',
  },

  /** Diagramme d'exemple : architecture applicative. */
  architecture: {
    zone: 'Zone applicative',
    users: 'Utilisateurs',
    internet: 'Internet',
    firewall: 'Pare-feu',
    loadBalancer: 'Répartiteur',
    serverA: 'Serveur A',
    serverB: 'Serveur B',
    queue: "File d'attente",
    monitoring: 'Supervision',
    note: 'Sauvegarde chiffrée chaque nuit',
    metrics: 'métriques',
  },

  /** Portfolio d'exemple « Inspirations ». */
  inspiration: {
    poster: 'Affiche — Printemps',
    posterCaption: 'Version retenue pour le salon de mars',
    waves: 'Motif « Vagues »',
    note: 'Pistes pour la refonte du site :\n— couleurs chaudes, typographie à empattements\n— beaucoup de blanc\n— photos en pleine largeur',
    grid: 'Grille de couleurs',
    artNouveau: 'Art nouveau — Wikipédia',
    artNouveauUrl: 'https://fr.wikipedia.org/wiki/Art_nouveau',
    artNouveauCaption: 'Courbes végétales, affiches de Mucha',
    summer: 'Couverture — Été',
    tags: {
      posters: 'Affiches',
      colors: 'Couleurs',
      animation: 'Animation',
      patterns: 'Motifs',
      ideas: 'Idées',
      references: 'Références',
      tools: 'Outils',
    },
  },
};
