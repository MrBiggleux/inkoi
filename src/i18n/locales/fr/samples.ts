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

  /** Modèle « Projet logiciel » (C2.4). */
  software: {
    title: 'Mon application',
    description:
      'Une application de bureau simple et rapide. Objectif : une 1.0 stable, utilisée chaque jour par ses premiers utilisateurs.',
    milestones: { mvp: 'MVP utilisable', beta: 'Bêta privée', v1: 'Version 1.0' },
    ideas: {
      title: 'Idées',
      users: 'Utilisateurs',
      needs: 'Besoins',
      personas: 'Profils types',
      features: 'Fonctions',
      core: 'Fonctions essentielles',
      sync: 'Synchronisation',
      export: 'Export',
      tech: 'Technique',
      architecture: 'Architecture',
      tests: 'Tests automatisés',
      perf: 'Performances',
      launch: 'Lancement',
      site: 'Site',
      announce: 'Annonce',
    },
    roadmap: {
      title: 'Roadmap',
      phases: { discovery: 'Découverte', mvp: 'MVP', beta: 'Bêta', v1: 'Version 1.0' },
      rows: {
        interviews: 'Entretiens utilisateurs',
        mockups: 'Maquettes',
        foundation: 'Socle technique',
        core: 'Fonctions essentielles',
        beta: 'Bêta privée',
        fixes: 'Corrections et finitions',
        release: 'Sortie de la 1.0',
      },
    },
    tasks: {
      title: 'Tâches',
      rows: {
        ci: 'Mettre en place l’intégration continue',
        schema: 'Schéma de la base de données',
        login: 'Écran d’accueil',
        sync: 'Synchronisation hors ligne',
        crash: 'Plantage à l’ouverture d’un gros fichier',
        docs: 'Guide de démarrage',
        keyboard: 'Navigation au clavier',
        icon: 'Icône de l’application',
      },
    },
    notes: {
      title: 'Notes de version',
      intro: 'Ce qui change à chaque version, écrit pour les utilisateurs.',
      next: 'Prochaine version',
      added: 'Ajouts',
      fixed: 'Corrections',
      addedItem: 'Synchronisation hors ligne entre ses appareils.',
      fixedItem: 'Un gros fichier s’ouvre sans planter.',
    },
  },
  planning: {
    title: 'Planning du lancement',
    props: {
      dependsOn: 'Dépend de',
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
  /** Livre de recettes (D7.4). */
  recipes: {
    title: 'Livre de recettes',
    props: {
      name: 'Recette',
      category: 'Catégorie',
      servings: 'Personnes',
      prep: 'Préparation (min)',
      cook: 'Cuisson (min)',
      total: 'Temps total (min)',
      difficulty: 'Difficulté',
      diet: 'Régime',
      tags: 'Étiquettes',
      rating: 'Note /5',
    },
    categories: {
      starter: 'Entrée',
      main: 'Plat',
      dessert: 'Dessert',
      drink: 'Boisson',
      appetizer: 'Apéritif',
    },
    difficulties: {
      easy: 'Facile',
      medium: 'Moyen',
      hard: 'Difficile',
    },
    diets: {
      vegetarian: 'Végétarien',
      vegan: 'Végan',
      glutenFree: 'Sans gluten',
    },
    tagValues: {
      family: 'En famille',
      party: 'Pour recevoir',
      winter: 'Hiver',
    },
    views: {
      gallery: 'Galerie',
      quick: 'Rapides (moins de 30 min)',
      byCategory: 'Par catégorie',
    },
    sections: {
      ingredients: 'Ingrédients',
      steps: 'Étapes',
      notes: 'Notes et variantes',
    },
    quiche: {
      title: 'Quiche aux poireaux',
      ingredients: {
        i1: '1 pâte brisée',
        i2: '3 poireaux',
        i3: '3 œufs',
        i4: '20 cl de crème',
        i5: '100 g de comté râpé',
        i6: '1 noisette de beurre',
        i7: 'Sel, poivre, muscade',
      },
      steps: {
        s1: 'Préchauffer le four à 180 °C et foncer un moule avec la pâte.',
        s2: 'Émincer les poireaux et les faire fondre 10 minutes au beurre.',
        s3: 'Battre les œufs avec la crème, saler, poivrer, râper un peu de muscade.',
        s4: 'Répartir les poireaux et le fromage, verser l’appareil.',
        s5: 'Cuire 35 minutes, jusqu’à ce que la quiche soit dorée.',
      },
      note: 'Ajouter des lardons pour une version non végétarienne, ou du chèvre à la place du comté.',
    },
    veloute: {
      title: 'Velouté de potimarron',
      ingredients: {
        i1: '1 potimarron (environ 1 kg)',
        i2: '1 oignon',
        i3: '75 cl de bouillon de légumes',
        i4: '10 cl de crème',
        i5: '1 cuillère de graines de courge',
        i6: 'Sel, poivre',
      },
      steps: {
        s1: 'Laver le potimarron, l’épépiner et le couper en cubes, sans l’éplucher.',
        s2: 'Faire revenir l’oignon émincé, ajouter le potimarron et le bouillon.',
        s3: 'Cuire 25 minutes à feu doux, puis mixer avec la crème.',
        s4: 'Servir avec les graines de courge grillées.',
      },
      note: 'Une pointe de gingembre ou de curry relève le velouté.',
    },
    mousse: {
      title: 'Mousse au chocolat',
      ingredients: ['200 g de chocolat noir', '6 œufs', '1 pincée de sel', '30 g de sucre'],
      steps: {
        s1: 'Faire fondre le chocolat au bain-marie, puis le laisser tiédir.',
        s2: 'Séparer les blancs des jaunes ; mélanger les jaunes au chocolat.',
        s3: 'Monter les blancs en neige avec le sel, puis serrer avec le sucre.',
        s4: 'Incorporer délicatement les blancs, répartir dans des verrines et réserver au frais au moins 4 heures.',
      },
      note: 'Quelques framboises ou un zeste d’orange au moment de servir.',
    },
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
    /** Étiquettes des pages de la démo. */
    tags: {
      work: 'Travail',
      project: 'Projet Acme',
      ideas: 'Idées',
      personal: 'Perso',
      meetings: 'Réunions',
    },
    folder: 'Démo',
    /** Carnet d'exemple du moteur de démonstration : une page en paysage (ADR 0022). */
    sizedNotebook: {
      title: 'Plans du potager',
      sowing: 'Semis de la saison',
      plan: 'Plan du potager',
      spring: 'À faire au printemps',
      beds: 'Planches',
      shed: 'Abri',
    },
    /** Tableau blanc d'exemple du moteur de démonstration (ADR 0023). */
    whiteboard: {
      title: 'Atelier de lancement',
      frame: 'Idées de la semaine',
      idea: 'Une page d’accueil plus simple',
      question: 'Qui relit la maquette ?',
      decision: 'Décision : on commence par le mobile',
      step: 'Prototype',
      heading: 'Ce que l’on retient',
      leadsTo: 'mène à',
      later: 'Plus tard : la version tablette',
      launch: 'Mise en ligne',
      report: {
        title: 'Compte rendu de l’atelier',
        intro:
          'Ce document cite deux tableaux blancs. Chaque bloc montre un cadre tel qu’il est aujourd’hui : rien n’est copié ici.',
        kept: 'Ce que la rétrospective retient',
        ideas: 'Les idées de l’atelier de lancement',
        next: 'Un clic sur un aperçu ouvre le tableau à cet endroit.',
      },
    },
    /** Vue Tableau regroupée de la base « Contacts » de la démo. */
    byStatus: 'Par statut',
    /** Base « Carnet de notes » de la démo : des lignes avec icône et couverture (ADR 0021). */
    notes: {
      title: 'Carnet de notes',
      props: {
        name: 'Note',
        tag: 'Étiquette',
        date: 'Date',
        end: 'Fin',
        summary: 'Résumé',
        related: 'Voir aussi',
      },
      tags: { reading: 'Lecture', travel: 'Voyage', home: 'Maison' },
      byTag: 'Par étiquette',
      rows: {
        reading: 'Recommandations de lecture',
        travel: 'Idées de voyage',
        garden: 'Plan du potager',
        shopping: 'Liste de courses',
        club: 'Compte rendu du club photo',
        plain: 'Numéros utiles',
      },
      summaries: {
        reading: 'Trois romans et un essai conseillés par Sarah.',
        travel: 'Lisbonne au printemps, ou le Jura en train.',
        garden: 'Tomates au sud, aromatiques près de la porte.',
        shopping: 'Marché du samedi et épicerie.',
        club: 'Sortie du mois : les quais au lever du jour.',
        plain: 'Une ligne sans icône ni couverture.',
      },
      /** Légende de la photo du « club photo », une image de son contenu à mettre en couverture. */
      photoCaption: 'Les quais au lever du jour',
      body: 'Cette ligne s’ouvre comme une page : une couverture, une icône, un titre, ses propriétés, puis ce texte.',
    },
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
    mindmap: 'Lancement du site',
    dashboard: {
      title: 'Suivi commercial',
      noteTitle: 'À propos',
      note: 'Chaque widget lit la base « Contacts » : nombres de lignes, somme et moyenne de la valeur, graphiques par statut, plus grosses affaires et frise des contacts. Flèches pour déplacer un widget sélectionné, Maj + flèches pour le redimensionner.',
      contacts: 'Contacts',
      clients: 'Clients',
      talking: 'En discussion',
      pipeline: 'Valeur totale',
      average: 'Valeur moyenne',
      byStatus: 'Valeur par statut',
      split: 'Contacts par statut',
      biggest: 'Plus grosses affaires',
      recent: 'Contacts dans le temps',
    },
    project: {
      title: 'Refonte du site',
      description:
        'Nouveau site vitrine pour le lancement : pages principales, inscription et lettre d’annonce. Cible : 500 inscrits le premier mois.',
      milestones: {
        brief: 'Cahier des charges validé',
        mockups: 'Maquettes validées',
        beta: 'Bêta ouverte',
        launch: 'Mise en ligne',
      },
      spec: 'Cahier des charges',
      specIntro: 'Ce que le site doit faire, et ce qu’il reste à trancher.',
      specTasks: 'À faire',
      tasks: {
        copy: 'Écrire les textes des pages principales',
        form: 'Brancher le formulaire d’inscription',
        review: 'Relire le cahier des charges avec l’équipe',
      },
    },
    board: 'Rétrospective du sprint',
    /** Page d'essai des dispositions des pièces jointes. */
    files: {
      title: 'Pièces jointes',
      intro:
        'Page d’essai : les mêmes fichiers dans chaque disposition. Le menu d’un fichier (à la place de sa taille, au survol) ou l’onglet Format change sa disposition ; un clic sur une ligne ou une carte ouvre l’aperçu.',
      box: 'Dans un encart',
      unset: 'Sans disposition choisie',
    },
    links: {
      title: 'Liens et vidéos',
      intro:
        'Page d’essai : un même lien dans chaque disposition. Sélectionnez une carte, puis l’onglet Format, pour changer sa disposition, son titre ou sa description.',
      row: 'Ligne',
      small: 'Petite carte',
      card: 'Carte',
      player: 'Lecteur',
      inText: 'Dans le texte',
      siteTitle: 'Le carnet des jardins',
      siteDescription: 'Planter, tailler, récolter : un guide saison par saison.',
      videoTitle: 'Une saison au potager, en cinq minutes',
      videoDescription: 'Le potager de printemps à l’automne, filmé chaque semaine.',
      ownTitle: 'Notre guide préféré (titre saisi)',
    },
    /** Page d'essai du bloc image qui cite une pièce jointe (ADR 0020). */
    images: {
      title: 'Images en pièces jointes',
      intro:
        'Page d’essai : le bloc image cite une pièce jointe au lieu de porter l’image dans le contenu de la page.',
      attached: 'En pièce jointe, avec légende et largeur',
      attachedAlt: 'Phare au crépuscule',
      attachedCaption: 'Rangé en pièce jointe',
      natural: 'En pièce jointe, à sa taille réelle',
      naturalAlt: 'Vagues',
      missing: 'Pièce jointe absente de cet appareil',
      missingAlt: 'Carte du port',
      missingCaption: 'La légende reste',
      inline: 'Dans le contenu de la page',
      inlineAlt: 'Mosaïque',
      inlineCaption: 'Enregistrée dans la page',
      outro:
        'Légende, largeur et texte de remplacement se règlent comme pour une image du contenu.',
    },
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
  /** Carte mentale d'exemple : lancement du site. */
  mindmap: {
    central: 'Lancement du site',
    goals: 'Objectifs',
    audience: 'Toucher les indépendants',
    signups: '500 inscrits le premier mois',
    content: 'Contenu',
    pages: 'Pages principales',
    photos: 'Photos de l’équipe',
    faq: 'Questions fréquentes',
    team: 'Équipe',
    design: 'Graphisme : Léa',
    dev: 'Développement : Hugo',
    comms: 'Communication',
    newsletter: 'Lettre d’annonce',
    social: 'Réseaux sociaux',
    budget: 'Budget',
    hosting: 'Hébergement',
    ads: 'Publicité',
  },
  /** Tableau blanc d'exemple : rétrospective. */
  board: {
    title: 'Rétrospective du sprint 14',
    good: 'Ce qui a bien marché',
    better: 'À améliorer',
    g1: 'Démo client réussie',
    g2: 'Revues de code rapides',
    g3: 'Moins de réunions',
    b1: 'Tests lents en local',
    b2: 'Tickets mal découpés',
    b3: 'Idée : une journée sans réunion',
  },
};
