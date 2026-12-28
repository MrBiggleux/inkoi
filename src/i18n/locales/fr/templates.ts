/**
 * Galerie des modèles (`src/features/templates/`) : navigateur, catégories, « Enregistrer comme
 * modèle », et nom, description et points forts de chaque modèle du catalogue.
 */
export const templates = {
  title: 'Modèles',
  all: 'Tous',
  mine: 'Mes modèles',
  search: 'Rechercher un modèle…',
  target: 'Les pages seront créées dans le dossier « {folder} ».',
  personal: 'Modèle personnel',
  deleteMine: 'Supprimer ce modèle',
  emptyMine:
    'Aucun modèle personnel. Ouvrez une page, puis « ⋯ › Enregistrer comme modèle » pour la réutiliser.',
  created: '« {name} » créé',
  createdIn: '« {name} » créé dans « {folder} »',
  categories: {
    productivite: 'Productivité',
    travail: 'Travail',
    personnel: 'Personnel',
    etudes: 'Études',
    creatif: 'Créatif',
  },
  /** Fenêtre « Enregistrer comme modèle ». */
  save: {
    title: 'Enregistrer comme modèle',
    name: 'Nom du modèle',
    defaultName: 'Mon modèle',
    description: 'Description (facultative)',
    cancel: 'Annuler',
    submit: 'Enregistrer',
    saved: 'Modèle enregistré dans « Mes modèles »',
    awaiting:
      'Cette page attend des changements venus d’un autre appareil : le modèle gardera ce qui est déjà arrivé ici.',
  },
  /** Points forts affichés sur les cartes (pastilles). */
  features: {
    mindmap: 'Carte mentale',
    dependencies: 'Dépendances',
    bookChapters: 'Couverture et chapitres',
    notesIndex: 'Notes et index',
    pdfEpub: 'Export PDF et EPUB',
    kanban: 'Kanban',
    reminders: 'Rappels',
    calendar: 'Calendrier',
    planning: 'Planning',
    customFields: 'Champs personnalisés',
    timeline: 'Chronologie',
    progress: 'Avancement',
    milestones: 'Jalons',
    emailLinks: 'Liens e-mail',
    sum: 'Somme',
    pipeline: 'Pipeline',
    ratings: 'Notes',
    average: 'Moyenne',
    formulas: 'Formules',
    chart: 'Graphique',
    currency: 'Monétaire',
    vat: 'TVA',
    percentage: 'Pourcentage',
    checkboxes: 'Cases à cocher',
    routine: 'Routine',
    calcBlock: 'Bloc calcul',
    highlight: 'Surlignage',
    cornell: 'Méthode Cornell',
    music: 'Musique',
    drawing: 'Dessin',
    panels: 'Cases',
    darkPaper: 'Papier sombre',
    folder: 'Dossier',
    budget: 'Budget',
    trackers: 'Grilles de suivi',
    handwriting: 'Manuscrit',
    dotPaper: 'Papier pointillé',
    summaryArea: 'Zone de résumé',
    recipeSheet: 'Fiche mise en page',
    printable: 'Impression',
    stickyNotes: 'Post-its',
    frames: 'Cadres',
  },
  /** Nom et description de chaque modèle (par identifiant). */
  catalog: {
    // Tableaux blancs (ADR 0023, lot W1.8) : la rétrospective en tête.
    retrospective: {
      name: 'Rétrospective',
      description: 'Ce qui a bien marché et ce qui est à améliorer, en deux cadres de post-its.',
    },
    swot: {
      name: 'Analyse SWOT',
      description: 'Forces, faiblesses, opportunités et menaces : quatre cadres à remplir.',
    },
    empathie: {
      name: 'Carte d’empathie',
      description: 'Ce qu’une personne dit, pense, fait et ressent, pour mieux la comprendre.',
    },
    semaineTableau: {
      name: 'Semaine au tableau',
      description: 'Un cadre par jour, et des post-its à répartir dans la semaine.',
    },
    logiciel: {
      name: 'Projet logiciel',
      description:
        'Une page Projet avec sa carte d’idées, sa roadmap fléchée, le tableau des tâches et les notes de version.',
    },
    roman: {
      name: 'Roman',
      description:
        'Un livre prêt à écrire : couverture, page de titre, table des matières et trois chapitres.',
    },
    essai: {
      name: 'Essai',
      description:
        'Un livre argumenté : introduction, trois chapitres, une note de bas de page d’exemple et un index.',
    },
    taches: {
      name: 'Tâches et rappels',
      description:
        'Liste de tâches avec priorités, échéances et rappels, en kanban, tableau ou calendrier.',
    },
    projet: {
      name: 'Gestion de projet',
      description: "Tableau kanban d'équipe : backlog, revue, responsables, estimations et jalons.",
    },
    planning: {
      name: 'Planning de projet',
      description:
        'Diagramme de Gantt façon Microsoft Project : phases, tâches, durées, avancement et jalons.',
    },
    crm: {
      name: 'Contacts et clients',
      description: 'Mini-CRM : entreprises, coordonnées, statut commercial et valeur estimée.',
    },
    lecture: {
      name: 'Liste de lecture',
      description: 'Livres à lire, en cours et lus, avec auteur, genre et note.',
    },
    budget: {
      name: 'Budget mensuel',
      description: 'Prévu, réel et écart par catégorie, avec totaux calculés et graphique.',
    },
    devis: {
      name: 'Devis / facture',
      description: 'Lignes, quantités, prix unitaires, TVA et total TTC calculés automatiquement.',
    },
    habitudes: {
      name: "Suivi d'habitudes",
      description: 'Une ligne par habitude, une colonne par jour, taux de réussite calculé.',
    },
    reunion: {
      name: 'Compte rendu de réunion',
      description: 'Participants, ordre du jour, décisions et actions avec responsables.',
    },
    suivis: {
      name: 'Suivis du mois',
      description:
        'Habitudes, humeur et lectures en grilles, cochées au clavier, au doigt ou au stylet.',
    },
    suivisManuscrits: {
      name: 'Suivis manuscrits',
      description:
        'Un carnet pointillé à remplir au stylet : habitudes du mois, humeur de l’année, lectures.',
    },
    journal: {
      name: 'Journal quotidien',
      description: 'Gratitude, priorités du jour et bilan du soir.',
    },
    semaine: {
      name: 'Planning de la semaine',
      description: 'Objectifs, rendez-vous et tâches répartis jour par jour.',
    },
    revision: {
      name: 'Fiche de révision',
      description: "Définitions, notions clés, formules calculées et questions d'auto-évaluation.",
    },
    cornellDoc: {
      name: 'Notes Cornell',
      description:
        'Mots-clés à gauche, notes à droite, résumé en bas : la méthode Cornell, au clavier.',
    },
    recettes: {
      name: 'Livre de recettes',
      description:
        'Une galerie de recettes avec photo ; chaque fiche montre les personnes, le temps, la difficulté, les ingrédients et les étapes, et s’imprime.',
    },
    cornell: {
      name: 'Notes de cours (Cornell)',
      description: 'Méthode Cornell : mots-clés à gauche, notes à droite, synthèse en bas.',
    },
    partition: {
      name: 'Partition',
      description: 'Portées vierges pour composer ou recopier une mélodie au stylet.',
    },
    tablature: {
      name: 'Tablature guitare',
      description: 'Six cordes par portée pour noter riffs et accords.',
    },
    croquis: {
      name: 'Carnet de croquis',
      description: 'Papier pointillé discret pour dessiner, schématiser, mettre en page.',
    },
    storyboard: {
      name: 'Storyboard',
      description: 'Six cases avec légendes pour une vidéo, une BD ou un parcours utilisateur.',
    },
    ardoise: {
      name: 'Tableau noir',
      description: 'Papier ardoise quadrillé pour expliquer, calculer, dessiner à la craie.',
    },
    voyage: {
      name: 'Préparer un voyage',
      description: 'Un dossier complet : itinéraire en calendrier, valise à cocher et budget.',
    },
  },
  /** Textes de départ des modèles de livre (L1.9). */
  book: {
    novelTitle: 'Mon roman',
    essayTitle: 'Mon essai',
    novel1:
      'Commencez par une scène : un lieu, un moment, un personnage qui veut quelque chose. Effacez ce texte quand vous êtes prêt.',
    novel2: 'Compliquez les choses : un obstacle, une rencontre, une décision difficile.',
    novel3: 'Menez vers la fin : ce qui change pour votre personnage, et ce qu’il en garde.',
    intro:
      'Présentez la question de l’essai, pourquoi elle compte, et le chemin que suivra le lecteur.',
    essay1: 'Premier argument : une idée, un exemple et la source qui l’appuie.',
    essay2: 'Deuxième argument : une objection sérieuse, et ce qui y répond.',
    essay3: 'Conclusion : ce que l’argument établit, et ce qui reste ouvert.',
    footnote: 'Une note de bas de page : la référence de la source, par exemple.',
    indexTerms: 'argument, source, objection',
  },
};
