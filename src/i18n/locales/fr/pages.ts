/** Types de page : nom et description (menu « Nouveau », en-tête, palette de commandes). */
export const pages = {
  /** Titre d'une page dupliquée. */
  copyOf: '{title} (copie)',
  kinds: {
    document: { label: 'Document', description: 'Texte, titres, listes, tâches, calculs' },
    notebook: { label: 'Carnet manuscrit', description: 'Écriture au stylet sur papier au choix' },
    database: { label: 'Base de données', description: 'Tableau, kanban, calendrier, rappels' },
    spreadsheet: { label: 'Tableur', description: 'Cellules, formules et graphiques' },
    folder: { label: 'Dossier', description: 'Regrouper des pages' },
    diagram: { label: 'Diagramme', description: 'Organigrammes, flux, formes et connecteurs' },
    portfolio: { label: 'Portfolio', description: 'Images, vidéos, liens et fichiers rassemblés' },
    book: { label: 'Livre', description: 'Un livre : couverture, chapitres, index, mis en page' },
  },
  /** Type écrit par une version plus récente d'Inkoi (#94). */
  /** Page Livre (L1.2, ADR 0016). */
  book: {
    noAuthor: 'Auteur à préciser',
    words: { one: '{n} mot', other: '{n} mots' },
    outline: 'Plan du livre',
    empty: 'Ce livre n’a pas encore de partie : ajoutez-y des pages.',
    roles: {
      cover: 'Couverture',
      titlePage: 'Page de titre',
      dedication: 'Dédicace',
      introduction: 'Introduction',
      toc: 'Table des matières',
      part: 'Partie',
      chapter: 'Chapitre',
      appendix: 'Annexe',
      index: 'Index',
      acknowledgements: 'Remerciements',
      backCover: 'Quatrième de couverture',
    },
  },
  unknownKind: { label: 'Type inconnu', description: 'Créée par une version plus récente d’Inkoi' },
  readOnly: {
    title: 'Page d’une version plus récente d’Inkoi',
    body: 'Cette page ({kind}) a été créée par une version plus récente d’Inkoi. Elle est gardée telle quelle et se synchronise normalement : vous pouvez la renommer, la déplacer ou la mettre à la corbeille, mais son contenu ne s’ouvre qu’après une mise à jour.',
    update: 'Rechercher une mise à jour',
    duplicate: 'Cette page ne peut pas être dupliquée par cette version d’Inkoi',
  },
};
