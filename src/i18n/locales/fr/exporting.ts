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
  printFailed: 'Impression impossible : {error}',
  printUnavailable: "Impression impossible : fenêtre d'impression indisponible.",
  /** Attribut `lang` des pages HTML exportées (code BCP 47). */
  htmlLang: 'fr',
  untitled: 'Sans titre',
  // Décorations (#664) : ce qu'une sortie ne reprend pas est dit, avant ou après l'export.
  decorations: {
    /** Avis de la fenêtre d'export d'un document décoré. */
    document: {
      one: 'Cette page porte {count} décoration. Seule la page web (HTML) la reprend : le PDF, Word, Markdown et l’impression ont leur propre mise en page, où elle n’a pas de place exacte.',
      other:
        'Cette page porte {count} décorations. Seule la page web (HTML) les reprend : le PDF, Word, Markdown et l’impression ont leur propre mise en page, où elles n’ont pas de place exacte.',
    },
    /** Avis de la fenêtre d'export d'une base dont les fiches sont décorées. */
    database: {
      one: 'Les fiches de cette base portent {count} décoration, qu’aucun export ni l’impression ne reprend.',
      other:
        'Les fiches de cette base portent {count} décorations, qu’aucun export ni l’impression ne reprend.',
    },
    /** Après une impression lancée hors de la fenêtre d'export. */
    printed: {
      one: 'Imprimé sans la décoration de la page : une feuille imprimée a sa propre mise en page.',
      other:
        'Imprimé sans les {count} décorations de la page : une feuille imprimée a sa propre mise en page.',
    },
    /** Image d'une décoration introuvable (pièce jointe absente). */
    missing: {
      one: '{count} décoration manque : son image est introuvable.',
      other: '{count} décorations manquent : leur image est introuvable.',
    },
  },
  // Fonds PDF d'un carnet (#669) : une page sortie sans le sien est dite, après l'export ou
  // l'impression.
  pdfBackground: {
    missing: {
      one: '{count} page n’a pas son fond PDF : le PDF est introuvable ou la page illisible. Elle reste blanche à sa place.',
      other:
        '{count} pages n’ont pas leur fond PDF : le PDF est introuvable ou ces pages sont illisibles. Elles restent blanches à leur place.',
    },
  },
  // Tableau blanc (ADR 0023, lot W1.5) : ce qui s'exporte, et ce que l'export n'a pas pu reprendre.
  whiteboard: {
    scope: 'Ce qui s’exporte',
    board: 'Tout le tableau',
    selection: {
      one: 'La sélection ({count} élément)',
      other: 'La sélection ({count} éléments)',
    },
    frame: 'Cadre : {title}',
    untitledFrame: 'Cadre sans titre {n}',
    formats: {
      pdf: 'Une page par cadre, à sa taille, en vectoriel',
      pdfOne: 'Une page, à sa taille, en vectoriel',
      svg: 'Image vectorielle, à ouvrir dans un logiciel de dessin',
      png: 'Image en haute définition : le tableau à 200 %',
    },
    reduced: {
      side: 'Le PNG sera réduit au tableau à {percent} au lieu de 200 % ({width} × {height} px) : c’est la plus grande image que cet appareil sait peindre.',
      area: 'Le PNG sera réduit au tableau à {percent} au lieu de 200 % ({width} × {height} px) : c’est la plus grande image que cet appareil sait peindre.',
      budget:
        'Le PNG sera réduit au tableau à {percent} au lieu de 200 % ({width} × {height} px), pour rester sous 64 millions de pixels.',
    },
    /** Après l'export : la taille réelle de l'image réduite. */
    /** Suffixe du nom d'un fichier qui exporte la sélection. */
    selectionFile: 'sélection',
    exportedReduced: 'Exporté : {file}, réduit au tableau à {percent} ({width} × {height} px).',
    awaiting:
      'Ce tableau attend des changements venus d’un autre appareil : l’export montre ce qui est déjà arrivé ici.',
    empty: 'Ce tableau est vide : l’export sera une feuille blanche.',
    missingImages: {
      one: '{count} image manque : sa pièce jointe est introuvable ou illisible. Sa place reste vide.',
      other:
        '{count} images manquent : leurs pièces jointes sont introuvables ou illisibles. Leur place reste vide.',
    },
  },
  /** Impression d'un carnet à fond PDF (#669) : ses pages sont rendues avant la fenêtre d'impression. */
  preparingPrint: 'Préparation de l’impression…',
  preparingPrintProgress: 'Préparation de l’impression… {done}/{total}',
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
  // Bloc « Tableau blanc » d'un document (ADR 0023, lot W1.7) : son aperçu dans le fichier.
  whiteboardView: {
    placeholder: '▭ Tableau blanc',
    caption: 'Tableau blanc « {board} »',
    captionFrame: 'Tableau blanc « {board} », cadre « {frame} »',
    unavailable: '▭ Tableau blanc : {reason}',
    missing: {
      one: '{count} aperçu de tableau blanc n’a pas pu être rendu : une phrase le dit à sa place dans le fichier.',
      other:
        '{count} aperçus de tableau blanc n’ont pas pu être rendus : une phrase le dit à leur place dans le fichier.',
    },
  },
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
