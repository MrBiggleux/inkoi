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
  },
};
