/**
 * Exports (PDF, Word, Markdown, HTML, CSV, SVG) : dialogue, formats et textes écrits dans les
 * fichiers exportés, dans la langue de l'interface au moment de l'export.
 */
export const exporting = {
  title: 'Exporter « {title} »',
  print: 'Imprimer…',
  exported: 'Exporté : {file}',
  failed: 'Export impossible : {error}',
  formats: {
    pdf: { label: 'PDF', description: 'Mise en page A4, prête à partager' },
    docx: { label: 'Word (.docx)', description: 'Modifiable dans Word, LibreOffice, Pages' },
    markdown: { label: 'Markdown', description: 'Texte brut structuré (Obsidian, GitHub…)' },
    html: { label: 'Page web (HTML)', description: 'Page autonome, lisible dans un navigateur' },
    xlsx: {
      label: 'Excel (.xlsx)',
      description: 'Feuilles, formules, formats et couleurs, pour Excel, LibreOffice ou Numbers',
    },
    csv: { label: 'CSV (tableur)', description: 'Ouvrable dans Excel ou LibreOffice Calc' },
    svg: {
      label: 'Image vectorielle (SVG)',
      description: 'Image vectorielle, nette à toutes les tailles',
    },
    png: { label: 'Image (PNG)', description: 'Image à coller partout, en haute définition' },
  },
  pngUnavailable: 'Image indisponible : le rendu en PNG a échoué sur cet appareil.',
  unavailable: 'Export « {format} » indisponible pour ce type de page.',
  notExportable: 'Ce type de page ne peut pas être exporté.',
  noTable: 'Pas de tableau pour une page de type {kind}',
  printUnavailable: "Impression impossible : fenêtre d'impression indisponible.",
  /** Attribut `lang` des pages HTML exportées (code BCP 47). */
  htmlLang: 'fr',
  untitled: 'Sans titre',
  // Notes de bas de page (L1.1).
  footnotes: 'Notes',
  footnoteBack: 'Revenir à l’appel de la note {n}',
  /** Nom de fichier d'une page sans titre : minuscules sans accents, mots reliés par `-`. */
  untitledFile: 'sans-titre',
  emptyTable: 'Tableau vide',
  image: 'Image',
  drawing: 'Dessin',
  diagram: 'Diagramme',
  file: 'Fichier',
  page: 'Page',
  embed: 'Intégration',
  embedLine: '▶ {provider} : ',
  databaseView: "▤ Vue d'une base de données (exportez la base pour son contenu)",
  github: { pull: 'Pull request', title: 'Titre', author: 'Auteur', status: 'État' },
  jira: {
    board: 'Tableau Jira',
    mine: 'Mes tickets Jira',
    filter: 'Filtre Jira',
    query: 'Jira : {jql}',
    columns: {
      column: 'Colonne',
      key: 'Clé',
      summary: 'Résumé',
      status: 'Statut',
      assignee: 'Personne',
      priority: 'Priorité',
      due: 'Échéance',
    },
    assignedTo: 'assigné à {name}',
    unassigned: 'non assigné',
    priority: 'priorité {name}',
  },
  confluence: {
    watched: 'Pages Confluence suivies',
    favorites: 'Pages Confluence favorites',
    columns: {
      title: 'Titre',
      space: 'Espace',
      modifiedBy: 'Modifiée par',
      modifiedOn: 'Modifiée le',
    },
    modifiedBy: 'modifiée par {name}',
    modifiedOn: 'le {date}',
  },
};
