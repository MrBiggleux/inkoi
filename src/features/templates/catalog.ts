import type { PageKind } from '@/lib/types';
import {
  b,
  bullets,
  calc,
  database,
  day,
  doc,
  empty,
  h,
  i,
  mark,
  notebook,
  numbered,
  p,
  quote,
  sheet,
  todos,
  type TemplatePage,
} from './builders';

export type TemplateCategory = 'productivite' | 'travail' | 'personnel' | 'etudes' | 'creatif';

export const CATEGORIES: { id: TemplateCategory; label: string }[] = [
  { id: 'productivite', label: 'Productivité' },
  { id: 'travail', label: 'Travail' },
  { id: 'personnel', label: 'Personnel' },
  { id: 'etudes', label: 'Études' },
  { id: 'creatif', label: 'Créatif' },
];

export interface Template {
  id: string;
  name: string;
  description: string;
  category: TemplateCategory;
  icon: string;
  /** Type de la page principale (aperçu, filtre). */
  kind: PageKind;
  /** Points forts affichés sur la carte. */
  features: string[];
  build: () => TemplatePage;
}

const STATUS = ['À faire:gray', 'En cours:blue', 'Terminé:green!'];
const PRIORITY = ['Haute:red', 'Moyenne:orange', 'Basse:gray'];

export const tasksTemplate: Template = {
  id: 'taches',
  name: 'Tâches et rappels',
  description:
    'Liste de tâches avec priorités, échéances et rappels, en kanban, tableau ou calendrier.',
  category: 'productivite',
  icon: '✅',
  kind: 'database',
  features: ['Kanban', 'Rappels', 'Calendrier'],
  build: () => ({
    kind: 'database',
    title: 'Tâches',
    icon: '✅',
    content: database(
      [
        { name: 'Tâche', type: 'title' },
        { name: 'Statut', type: 'select', options: STATUS },
        { name: 'Priorité', type: 'select', options: PRIORITY },
        {
          name: 'Étiquettes',
          type: 'multiSelect',
          options: ['Perso:purple', 'Travail:blue', 'Maison:green', 'Courses:yellow'],
        },
        { name: 'Échéance', type: 'date', withTime: true, reminder: '15' },
      ],
      [
        {
          Tâche: 'Préparer la réunion de lundi',
          Statut: 'En cours',
          Priorité: 'Haute',
          Étiquettes: ['Travail'],
          Échéance: day(0, '17:00'),
        },
        {
          Tâche: 'Appeler le garage',
          Statut: 'À faire',
          Priorité: 'Moyenne',
          Étiquettes: ['Perso'],
          Échéance: day(1, '10:00'),
        },
        {
          Tâche: 'Acheter des ampoules',
          Statut: 'À faire',
          Priorité: 'Basse',
          Étiquettes: ['Maison', 'Courses'],
          Échéance: day(3, '18:30'),
        },
        {
          Tâche: 'Envoyer le rapport mensuel',
          Statut: 'À faire',
          Priorité: 'Haute',
          Étiquettes: ['Travail'],
          Échéance: day(-1, '12:00'),
        },
        {
          Tâche: 'Réserver les billets de train',
          Statut: 'Terminé',
          Priorité: 'Moyenne',
          Étiquettes: ['Perso'],
          Échéance: day(-2, '20:00'),
        },
      ],
      [
        { name: 'Kanban', type: 'board', by: 'Statut' },
        { name: 'Liste', type: 'table', sort: ['Échéance', 'asc'] },
        { name: 'Calendrier', type: 'calendar', by: 'Échéance' },
        { name: 'Chronologie', type: 'timeline', by: 'Échéance', group: 'Statut', scale: 'day' },
      ],
    ),
  }),
};

const projectTemplate: Template = {
  id: 'projet',
  name: 'Gestion de projet',
  description: "Tableau kanban d'équipe : backlog, revue, responsables, estimations et jalons.",
  category: 'travail',
  icon: '🚀',
  kind: 'database',
  features: ['Kanban', 'Planning', 'Champs personnalisés'],
  build: () => ({
    kind: 'database',
    title: 'Projet Atlas',
    cover: { type: 'gradient', value: 'aurore' },
    icon: '🚀',
    content: database(
      [
        { name: 'Ticket', type: 'title' },
        {
          name: 'Étape',
          type: 'select',
          options: [
            'Backlog:gray',
            'À faire:yellow',
            'En cours:blue',
            'En revue:purple',
            'Livré:green!',
          ],
        },
        { name: 'Responsable', type: 'text' },
        { name: 'Estimation (j)', type: 'number' },
        {
          name: 'Type',
          type: 'multiSelect',
          options: ['Fonctionnalité:blue', 'Bug:red', 'Design:pink', 'Technique:brown'],
        },
        { name: 'Début', type: 'date' },
        { name: 'Jalon', type: 'date' },
        { name: 'Validé', type: 'checkbox' },
      ],
      [
        {
          Ticket: "Maquettes de l'écran d'accueil",
          Étape: 'En revue',
          Responsable: 'Camille',
          'Estimation (j)': 3,
          Type: ['Design'],
          Début: day(1),
          Jalon: day(4),
        },
        {
          Ticket: "API d'authentification",
          Étape: 'En cours',
          Responsable: 'Lucas',
          'Estimation (j)': 5,
          Type: ['Fonctionnalité', 'Technique'],
          Début: day(-1),
          Jalon: day(9),
        },
        {
          Ticket: "Plantage à l'export PDF",
          Étape: 'À faire',
          Responsable: 'Inès',
          'Estimation (j)': 1,
          Type: ['Bug'],
          Début: day(2),
          Jalon: day(2),
        },
        { Ticket: 'Tests de charge', Étape: 'Backlog', 'Estimation (j)': 2, Type: ['Technique'] },
        {
          Ticket: 'Page de tarification',
          Étape: 'Livré',
          Responsable: 'Camille',
          'Estimation (j)': 2,
          Type: ['Fonctionnalité'],
          Début: day(-6),
          Jalon: day(-3),
          Validé: true,
        },
      ],
      [
        { name: 'Tableau de bord', type: 'board', by: 'Étape' },
        { name: 'Tous les tickets', type: 'table' },
        { name: 'Jalons', type: 'calendar', by: 'Jalon' },
        { name: 'Planning', type: 'timeline', by: 'Début', end: 'Jalon', group: 'Étape' },
      ],
    ),
  }),
};

const planningTemplate: Template = {
  id: 'planning',
  name: 'Planning de projet',
  description:
    'Diagramme de Gantt façon Microsoft Project : phases, tâches, durées, avancement et jalons.',
  category: 'travail',
  icon: '📅',
  kind: 'database',
  features: ['Chronologie', 'Avancement', 'Jalons'],
  build: () => ({
    kind: 'database',
    title: 'Planning du lancement',
    icon: '📅',
    content: database(
      [
        { name: 'Tâche', type: 'title' },
        {
          name: 'Phase',
          type: 'select',
          options: ['Cadrage:purple', 'Conception:blue', 'Réalisation:orange', 'Lancement:green'],
        },
        { name: 'Début', type: 'date' },
        { name: 'Fin', type: 'date' },
        { name: 'Avancement', type: 'number', numberFormat: 'percent' },
        { name: 'Responsable', type: 'text' },
        { name: 'Statut', type: 'select', options: STATUS },
      ],
      [
        {
          Tâche: 'Ateliers de besoins',
          Phase: 'Cadrage',
          Début: day(-14),
          Fin: day(-10),
          Avancement: 1,
          Responsable: 'Camille',
          Statut: 'Terminé',
        },
        {
          Tâche: 'Note de cadrage validée',
          Phase: 'Cadrage',
          Début: day(-8),
          Avancement: 1,
          Statut: 'Terminé',
        },
        {
          Tâche: 'Maquettes',
          Phase: 'Conception',
          Début: day(-7),
          Fin: day(-1),
          Avancement: 1,
          Responsable: 'Inès',
          Statut: 'Terminé',
        },
        {
          Tâche: 'Architecture technique',
          Phase: 'Conception',
          Début: day(-4),
          Fin: day(2),
          Avancement: 0.7,
          Responsable: 'Lucas',
          Statut: 'En cours',
        },
        {
          Tâche: 'Développement du parcours',
          Phase: 'Réalisation',
          Début: day(1),
          Fin: day(15),
          Avancement: 0.2,
          Responsable: 'Lucas',
          Statut: 'En cours',
        },
        {
          Tâche: 'Contenus et traductions',
          Phase: 'Réalisation',
          Début: day(6),
          Fin: day(13),
          Avancement: 0,
          Responsable: 'Camille',
          Statut: 'À faire',
        },
        {
          Tâche: 'Recette',
          Phase: 'Réalisation',
          Début: day(16),
          Fin: day(21),
          Avancement: 0,
          Responsable: 'Inès',
          Statut: 'À faire',
        },
        {
          Tâche: 'Formation des équipes',
          Phase: 'Lancement',
          Début: day(22),
          Fin: day(23),
          Avancement: 0,
          Statut: 'À faire',
        },
        {
          Tâche: 'Mise en ligne',
          Phase: 'Lancement',
          Début: day(24),
          Avancement: 0,
          Statut: 'À faire',
        },
        { Tâche: 'Bilan', Phase: 'Lancement', Avancement: 0, Statut: 'À faire' },
      ],
      [
        {
          name: 'Planning',
          type: 'timeline',
          by: 'Début',
          end: 'Fin',
          progress: 'Avancement',
          group: 'Phase',
          scale: 'week',
        },
        { name: 'Tableau', type: 'table', sort: ['Début', 'asc'] },
        { name: 'Kanban', type: 'board', by: 'Statut' },
      ],
    ),
  }),
};

const crmTemplate: Template = {
  id: 'crm',
  name: 'Contacts et clients',
  description: 'Mini-CRM : entreprises, coordonnées, statut commercial et valeur estimée.',
  category: 'travail',
  icon: '🤝',
  kind: 'database',
  features: ['Liens e-mail', 'Somme', 'Pipeline'],
  build: () => {
    const content = database(
      [
        { name: 'Nom', type: 'title' },
        { name: 'Entreprise', type: 'text' },
        {
          name: 'Statut',
          type: 'select',
          options: ['Prospect:yellow', 'En discussion:blue', 'Client:green', 'Inactif:gray'],
        },
        { name: 'E-mail', type: 'email' },
        { name: 'Téléphone', type: 'phone' },
        { name: 'Valeur', type: 'number', numberFormat: 'currency' },
        { name: 'Dernier contact', type: 'date' },
      ],
      [
        {
          Nom: 'Claire Martin',
          Entreprise: 'Atelier Lumen',
          Statut: 'Client',
          'E-mail': 'claire@lumen.fr',
          Valeur: 4800,
          'Dernier contact': day(-6),
        },
        {
          Nom: 'Hugo Bernard',
          Entreprise: 'Nordia',
          Statut: 'En discussion',
          'E-mail': 'hugo@nordia.eu',
          Téléphone: '06 12 34 56 78',
          Valeur: 12000,
          'Dernier contact': day(-1),
        },
        {
          Nom: 'Sofia Rossi',
          Entreprise: 'Vela Studio',
          Statut: 'Prospect',
          'E-mail': 'sofia@vela.studio',
          Valeur: 2500,
        },
      ],
      [
        { name: 'Contacts', type: 'table' },
        { name: 'Pipeline', type: 'board', by: 'Statut' },
      ],
    );
    content.views[0].aggregates = { [content.properties[5].id]: 'sum' };
    return { kind: 'database', title: 'Contacts', icon: '🤝', content };
  },
};

const readingTemplate: Template = {
  id: 'lecture',
  name: 'Liste de lecture',
  description: 'Livres à lire, en cours et lus, avec auteur, genre et note.',
  category: 'personnel',
  icon: '📚',
  kind: 'database',
  features: ['Kanban', 'Notes', 'Moyenne'],
  build: () => {
    const content = database(
      [
        { name: 'Titre', type: 'title' },
        { name: 'Auteur', type: 'text' },
        { name: 'Statut', type: 'select', options: ['À lire:gray', 'En cours:blue', 'Lu:green!'] },
        {
          name: 'Genre',
          type: 'multiSelect',
          options: ['Roman:purple', 'Essai:orange', 'SF:blue', 'Policier:red', 'BD:yellow'],
        },
        { name: 'Note /5', type: 'number' },
      ],
      [
        {
          Titre: "L'Étranger",
          Auteur: 'Albert Camus',
          Statut: 'Lu',
          Genre: ['Roman'],
          'Note /5': 5,
        },
        { Titre: 'Dune', Auteur: 'Frank Herbert', Statut: 'En cours', Genre: ['SF'] },
        { Titre: 'Sapiens', Auteur: 'Yuval Noah Harari', Statut: 'À lire', Genre: ['Essai'] },
        {
          Titre: 'Le Chien des Baskerville',
          Auteur: 'Arthur Conan Doyle',
          Statut: 'Lu',
          Genre: ['Policier'],
          'Note /5': 4,
        },
      ],
      [
        { name: 'Étagère', type: 'board', by: 'Statut' },
        { name: 'Tous les livres', type: 'table' },
      ],
    );
    content.views[1].aggregates = { [content.properties[4].id]: 'average' };
    return {
      kind: 'database',
      title: 'Ma bibliothèque',
      icon: '📚',
      cover: { type: 'gradient', value: 'sable' },
      content,
    };
  },
};

const budgetTemplate: Template = {
  id: 'budget',
  name: 'Budget mensuel',
  description: 'Prévu, réel et écart par catégorie, avec totaux calculés et graphique.',
  category: 'personnel',
  icon: '💰',
  kind: 'spreadsheet',
  features: ['Formules', 'Graphique', 'Monétaire'],
  build: () => ({
    kind: 'spreadsheet',
    title: 'Budget mensuel',
    icon: '💰',
    content: sheet(
      [
        ['Catégorie', 'Prévu', 'Réel', 'Écart', '% du réel'],
        ['Logement', 950, 950, '=B2-C2', '=C2/$C$9'],
        ['Courses', 420, 465.3, '=B3-C3', '=C3/$C$9'],
        ['Transports', 120, 96.5, '=B4-C4', '=C4/$C$9'],
        ['Loisirs', 150, 182, '=B5-C5', '=C5/$C$9'],
        ['Santé', 60, 25, '=B6-C6', '=C6/$C$9'],
        ['Épargne', 300, 300, '=B7-C7', '=C7/$C$9'],
        [],
        [
          'Total',
          '=SOMME(B2:B7)',
          '=SOMME(C2:C7)',
          '=B9-C9',
          '=SI(D9>=0; "Dans le budget"; "Dépassement")',
        ],
      ],
      {
        bold: [0, 8],
        formats: { B: 'currency', C: 'currency', D: 'currency', E: 'percent' },
        widths: { 0: 140, 4: 130 },
        charts: [{ type: 'bar', title: 'Prévu et réel par catégorie', range: 'A1:C7' }],
      },
    ),
  }),
};

const invoiceTemplate: Template = {
  id: 'devis',
  name: 'Devis / facture',
  description: 'Lignes, quantités, prix unitaires, TVA et total TTC calculés automatiquement.',
  category: 'travail',
  icon: '🧾',
  kind: 'spreadsheet',
  features: ['Formules', 'TVA', 'Monétaire'],
  build: () => ({
    kind: 'spreadsheet',
    title: 'Devis n° 2026-014',
    icon: '🧾',
    content: sheet(
      [
        ['Désignation', 'Quantité', 'Prix unitaire HT', 'Total HT'],
        ['Atelier de cadrage (jour)', 2, 650, '=B2*C2'],
        ['Maquettes interactives', 1, 1800, '=B3*C3'],
        ['Développement (jour)', 8, 600, '=B4*C4'],
        ['Mise en production', 1, 400, '=B5*C5'],
        [],
        ['', '', 'Total HT', '=SOMME(D2:D5)'],
        ['', '', 'TVA 20 %', '=ARRONDI(D7*20%; 2)'],
        ['', '', 'Total TTC', '=D7+D8'],
      ],
      {
        bold: [0, 8],
        formats: { C: 'currency', D: 'currency' },
        widths: { 0: 220, 2: 140, 3: 120 },
      },
    ),
  }),
};

const habitsTemplate: Template = {
  id: 'habitudes',
  name: "Suivi d'habitudes",
  description: 'Une ligne par habitude, une colonne par jour, taux de réussite calculé.',
  category: 'productivite',
  icon: '🌱',
  kind: 'spreadsheet',
  features: ['Formules', 'Pourcentage', 'Graphique'],
  build: () => ({
    kind: 'spreadsheet',
    title: 'Habitudes de la semaine',
    icon: '🌱',
    content: sheet(
      [
        ['Habitude', 'Réussite', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'],
        ['Méditer 10 min', '=MOYENNE(C2:I2)', 1, 1, 0, 1, 1, 0, 1],
        ['Marcher 8 000 pas', '=MOYENNE(C3:I3)', 1, 0, 1, 1, 0, 1, 1],
        ['Lire 20 pages', '=MOYENNE(C4:I4)', 0, 1, 1, 1, 1, 1, 0],
        ["Pas d'écran après 22 h", '=MOYENNE(C5:I5)', 1, 1, 0, 0, 1, 0, 0],
      ],
      {
        bold: [0],
        formats: { B: 'percent' },
        widths: { 0: 180, 2: 56, 3: 56, 4: 56, 5: 56, 6: 56, 7: 56, 8: 56 },
        charts: [{ type: 'bar', title: 'Taux de réussite', range: 'A1:B5' }],
      },
    ),
  }),
};

const meetingTemplate: Template = {
  id: 'reunion',
  name: 'Compte rendu de réunion',
  description: 'Participants, ordre du jour, décisions et actions avec responsables.',
  category: 'travail',
  icon: '🗓️',
  kind: 'document',
  features: ['Cases à cocher'],
  build: () => ({
    kind: 'document',
    title: `Réunion d'équipe — ${new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}`,
    icon: '🗓️',
    content: doc(
      p(b('Participants : '), 'Camille, Lucas, Inès'),
      p(b('Objectif : '), 'faire le point sur le lancement et répartir les prochaines actions.'),
      h(2, 'Ordre du jour'),
      numbered(
        'Avancement du sprint',
        'Retours des premiers utilisateurs',
        'Planning du lancement',
      ),
      h(2, 'Notes'),
      bullets(
        "Le sprint est à 80 % : il reste l'export PDF et les tests de charge.",
        'Les testeurs apprécient le mode sombre ; la recherche doit être plus visible.',
      ),
      h(2, 'Décisions'),
      quote("Lancement de la bêta publique repoussé d'une semaine pour stabiliser l'export."),
      h(2, 'Actions'),
      todos("Lucas — corriger le plantage de l'export PDF", "Inès — rédiger l'annonce de la bêta", [
        'Camille — partager les maquettes finales',
        true,
      ]),
    ),
  }),
};

const journalTemplate: Template = {
  id: 'journal',
  name: 'Journal quotidien',
  description: 'Gratitude, priorités du jour et bilan du soir.',
  category: 'personnel',
  icon: '📔',
  kind: 'document',
  features: ['Routine'],
  build: () => ({
    kind: 'document',
    title: new Date().toLocaleDateString('fr-FR', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    }),
    cover: { type: 'gradient', value: 'peche' },
    icon: '📔',
    content: doc(
      h(2, '☀️ Ce matin'),
      p(i('Trois choses pour lesquelles je suis reconnaissant·e :')),
      numbered('', '', ''),
      p(i('Les trois priorités du jour :')),
      todos('', '', ''),
      h(2, '🌙 Ce soir'),
      p(i("Ce qui s'est bien passé :")),
      empty(),
      p(i("Ce que j'ai appris :")),
      empty(),
    ),
  }),
};

const weekTemplate: Template = {
  id: 'semaine',
  name: 'Planning de la semaine',
  description: 'Objectifs, rendez-vous et tâches répartis jour par jour.',
  category: 'productivite',
  icon: '📅',
  kind: 'document',
  features: ['Cases à cocher'],
  build: () => ({
    kind: 'document',
    title: 'Ma semaine',
    cover: { type: 'gradient', value: 'lavande' },
    icon: '📅',
    content: doc(
      h(2, '🎯 Objectifs'),
      todos('Terminer la présentation', 'Faire du sport 3 fois', 'Appeler mes parents'),
      ...['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi'].flatMap((d) => [h(3, d), todos('')]),
      h(3, 'Week-end'),
      bullets('Idées de sorties…'),
    ),
  }),
};

const revisionTemplate: Template = {
  id: 'revision',
  name: 'Fiche de révision',
  description: "Définitions, notions clés, formules calculées et questions d'auto-évaluation.",
  category: 'etudes',
  icon: '🎓',
  kind: 'document',
  features: ['Bloc calcul', 'Surlignage'],
  build: () => ({
    kind: 'document',
    title: 'Physique — Énergie cinétique',
    icon: '🎓',
    content: doc(
      h(2, 'Définition'),
      p(
        "L'énergie cinétique est l'énergie que possède un corps du fait de son ",
        mark('mouvement'),
        '.',
      ),
      quote('Ec = ½ × m × v²   (m en kg, v en m/s, Ec en joules)'),
      h(2, 'Application'),
      p('Une voiture de 1 200 kg roule à 90 km/h, soit 25 m/s :'),
      calc('0.5 * 1200 * 25^2'),
      p("À 130 km/h (36,1 m/s), l'énergie est plus que doublée :"),
      calc('ARRONDI(0.5 * 1200 * 36.1^2 / (0.5 * 1200 * 25^2); 2)'),
      h(2, 'Questions'),
      todos(
        'Que devient Ec si la vitesse double ?',
        'Pourquoi la distance de freinage augmente-t-elle si vite ?',
      ),
    ),
  }),
};

const cornellTemplate: Template = {
  id: 'cornell',
  name: 'Notes de cours (Cornell)',
  description: 'Méthode Cornell : mots-clés à gauche, notes à droite, synthèse en bas.',
  category: 'etudes',
  icon: '✍️',
  kind: 'notebook',
  features: ['Méthode Cornell'],
  build: () => ({
    kind: 'notebook',
    title: 'Cours du jour',
    icon: '✍️',
    content: notebook('cornell'),
  }),
};

const musicTemplate: Template = {
  id: 'partition',
  name: 'Partition',
  description: 'Portées vierges pour composer ou recopier une mélodie au stylet.',
  category: 'creatif',
  icon: '🎼',
  kind: 'notebook',
  features: ['Musique'],
  build: () => ({
    kind: 'notebook',
    title: 'Composition',
    icon: '🎼',
    content: notebook('music', 'white'),
  }),
};

const tabTemplate: Template = {
  id: 'tablature',
  name: 'Tablature guitare',
  description: 'Six cordes par portée pour noter riffs et accords.',
  category: 'creatif',
  icon: '🎸',
  kind: 'notebook',
  features: ['Musique'],
  build: () => ({
    kind: 'notebook',
    title: 'Riffs',
    icon: '🎸',
    content: notebook('tablature', 'white'),
  }),
};

const sketchTemplate: Template = {
  id: 'croquis',
  name: 'Carnet de croquis',
  description: 'Papier pointillé discret pour dessiner, schématiser, mettre en page.',
  category: 'creatif',
  icon: '🎨',
  kind: 'notebook',
  features: ['Dessin'],
  build: () => ({ kind: 'notebook', title: 'Croquis', icon: '🎨', content: notebook('dots') }),
};

const storyboardTemplate: Template = {
  id: 'storyboard',
  name: 'Storyboard',
  description: 'Six cases avec légendes pour une vidéo, une BD ou un parcours utilisateur.',
  category: 'creatif',
  icon: '🎬',
  kind: 'notebook',
  features: ['Cases'],
  build: () => ({
    kind: 'notebook',
    title: 'Storyboard',
    icon: '🎬',
    content: notebook('storyboard', 'white'),
  }),
};

const darkBoardTemplate: Template = {
  id: 'ardoise',
  name: 'Tableau noir',
  description: 'Papier ardoise quadrillé pour expliquer, calculer, dessiner à la craie.',
  category: 'etudes',
  icon: '🧮',
  kind: 'notebook',
  features: ['Papier sombre'],
  build: () => ({
    kind: 'notebook',
    title: 'Tableau',
    icon: '🧮',
    content: notebook('grid', 'dark'),
  }),
};

const tripTemplate: Template = {
  id: 'voyage',
  name: 'Préparer un voyage',
  description: 'Un dossier complet : itinéraire en calendrier, valise à cocher et budget.',
  category: 'personnel',
  icon: '✈️',
  kind: 'folder',
  features: ['Dossier', 'Calendrier', 'Budget'],
  build: () => ({
    kind: 'folder',
    title: 'Voyage à Lisbonne',
    cover: { type: 'gradient', value: 'lagon' },
    icon: '✈️',
    children: [
      {
        kind: 'database',
        title: 'Itinéraire',
        icon: '🗺️',
        content: database(
          [
            { name: 'Étape', type: 'title' },
            {
              name: 'Type',
              type: 'select',
              options: [
                'Transport:blue',
                'Hébergement:purple',
                'Visite:green',
                'Restaurant:orange',
              ],
            },
            { name: 'Quand', type: 'date', withTime: true, reminder: '60' },
            { name: 'Réservé', type: 'checkbox' },
            { name: 'Lien', type: 'url' },
          ],
          [
            {
              Étape: 'Vol Paris → Lisbonne',
              Type: 'Transport',
              Quand: day(20, '08:15'),
              Réservé: true,
            },
            {
              Étape: 'Hôtel à Alfama',
              Type: 'Hébergement',
              Quand: day(20, '15:00'),
              Réservé: true,
            },
            { Étape: 'Tour de Belém', Type: 'Visite', Quand: day(21, '10:00') },
            { Étape: 'Dîner au Time Out Market', Type: 'Restaurant', Quand: day(21, '20:00') },
            { Étape: 'Sintra', Type: 'Visite', Quand: day(22, '09:30') },
          ],
          [
            { name: 'Calendrier', type: 'calendar', by: 'Quand' },
            { name: 'Liste', type: 'table', sort: ['Quand', 'asc'] },
          ],
        ),
      },
      {
        kind: 'document',
        title: 'Valise',
        icon: '🧳',
        content: doc(
          h(2, 'Essentiels'),
          todos(
            ["Passeport / carte d'identité", true],
            'Chargeurs',
            'Adaptateur',
            'Trousse de toilette',
          ),
          h(2, 'Vêtements'),
          todos('Chaussures de marche', 'Veste légère', 'Maillot de bain'),
        ),
      },
      {
        kind: 'spreadsheet',
        title: 'Budget du voyage',
        icon: '💶',
        content: sheet(
          [
            ['Poste', 'Montant'],
            ['Vols', 180],
            ['Hôtel (3 nuits)', 360],
            ['Repas', 200],
            ['Visites', 85],
            ['Transports locaux', 40],
            [],
            ['Total', '=SOMME(B2:B6)'],
            ['Par jour', '=B8/3'],
          ],
          {
            bold: [0, 7],
            formats: { B: 'currency' },
            widths: { 0: 160 },
            charts: [{ type: 'pie', title: 'Répartition', range: 'A1:B6' }],
          },
        ),
      },
    ],
  }),
};

export const TEMPLATES: Template[] = [
  tasksTemplate,
  habitsTemplate,
  weekTemplate,
  projectTemplate,
  planningTemplate,
  crmTemplate,
  meetingTemplate,
  invoiceTemplate,
  budgetTemplate,
  readingTemplate,
  journalTemplate,
  tripTemplate,
  revisionTemplate,
  cornellTemplate,
  darkBoardTemplate,
  musicTemplate,
  tabTemplate,
  sketchTemplate,
  storyboardTemplate,
];
