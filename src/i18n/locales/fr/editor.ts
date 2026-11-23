/**
 * Éditeur de documents (`src/features/editor/`) : menu « / », barre de mise en forme, menus de
 * blocs, encadrés, tableaux, colonnes, médias, liens, mentions, calculs, diagrammes, blocs des
 * connecteurs. Les mots reconnus dans le texte saisi (« demain 9h », « :fusée: ») relèvent du
 * contenu et ne sont pas ici.
 */
export const editor = {
  /** Case à cocher d'une tâche (lecteurs d'écran). */
  taskCheckbox: 'Tâche : {text}',
  taskCheckboxEmpty: 'Tâche vide',
  // Documents en Yjs (#101).
  collab: {
    awaiting:
      "Ce document arrive d'un autre appareil : il sera modifiable dès que ses dernières modifications auront été reçues.",
    invalid:
      "Ce document contient des éléments que cette version d'Inkoi ne sait pas afficher : il reste en lecture seule pour ne rien perdre.",
  },
  /** Actions communes à plusieurs blocs. */
  actions: {
    delete: 'Supprimer',
    open: 'Ouvrir',
    edit: 'Modifier',
    remove: 'Retirer',
    done: 'Terminer',
    copyLink: 'Copier le lien',
    refresh: 'Actualiser',
    insert: 'Insérer',
  },
  pageBreak: 'Saut de page',
  tableGrid: {
    label: 'Taille du tableau',
    size: '{rows} lignes × {cols} colonnes',
  },
  untitled: 'Sans titre',

  /** Menu « / » : groupes, puis titre et indication de chaque commande. */
  slash: {
    empty: 'Aucun bloc',
    groups: {
      basic: 'Blocs de base',
      pages: 'Pages',
      dates: 'Dates et mentions',
      media: 'Médias',
      layout: 'Mise en page',
      advanced: 'Avancé',
      databases: 'Bases de données',
      connectors: 'Connecteurs',
    },
    items: {
      portfolio: { title: 'Portfolio', hint: "Les images, vidéos et liens d'un portfolio" },
      text: { title: 'Texte', hint: 'Paragraphe simple' },
      heading1: { title: 'Titre 1', hint: 'Grand titre de section' },
      heading2: { title: 'Titre 2', hint: 'Titre moyen' },
      heading3: { title: 'Titre 3', hint: 'Petit titre' },
      bulletList: { title: 'Liste à puces', hint: 'Liste simple' },
      orderedList: { title: 'Liste numérotée', hint: 'Liste ordonnée' },
      taskList: { title: 'Tâches', hint: 'Liste de cases à cocher' },
      bulletTask: {
        title: 'Tâche (bullet journal)',
        hint: 'Entrée • à faire, migrer ou planifier',
      },
      bulletEvent: { title: 'Événement (bullet journal)', hint: 'Entrée ○ datée ou à retenir' },
      bulletNote: { title: 'Note (bullet journal)', hint: 'Entrée – : une idée, un fait' },
      toggle: { title: 'Bloc dépliant', hint: 'Contenu masqué sous un titre' },
      toggleHeading1: { title: 'Titre dépliant 1', hint: 'Grand titre qui se replie' },
      toggleHeading2: { title: 'Titre dépliant 2', hint: 'Titre moyen qui se replie' },
      toggleHeading3: { title: 'Titre dépliant 3', hint: 'Petit titre qui se replie' },
      quote: { title: 'Citation', hint: 'Mettre en exergue' },
      callout: { title: 'Encadré', hint: 'Note, conseil, alerte avec icône' },
      divider: { title: 'Séparateur', hint: 'Ligne horizontale' },
      dividerThin: { title: 'Ligne fine', hint: 'Séparateur discret' },
      dividerThick: { title: 'Ligne épaisse', hint: 'Séparateur marqué' },
      dividerDashed: { title: 'Ligne pointillée', hint: 'Séparateur en tirets' },
      dividerDots: { title: 'Points espacés', hint: 'Séparateur décoratif' },
      page: { title: 'Page', hint: 'Nouvelle sous-page, ouverte aussitôt' },
      pageLink: { title: 'Lien vers une page', hint: 'Mentionner une page (ou tapez [[)' },
      date: { title: 'Date', hint: 'Tapez « demain », « lundi 14h », « 25/12 »…' },
      reminder: { title: 'Rappel', hint: 'Notification et panneau Tâches' },
      mention: { title: 'Mentionner', hint: 'Une personne, une page ou une date (@)' },
      emoji: { title: 'Emoji', hint: 'Tapez « : » puis un nom (:fusée:)' },
      image: { title: 'Image', hint: 'Importer, coller ou glisser une image' },
      decoration: { title: 'Décoration', hint: 'Autocollant, washi tape, tampon ou image' },
      file: { title: 'Fichier, PDF, audio ou vidéo', hint: 'Lecteur intégré selon le type' },
      fileBox: { title: 'Fichiers', hint: 'Encart où déposer plusieurs fichiers' },
      linkPreview: { title: 'Aperçu de lien', hint: 'Carte avec titre, image et site' },
      embed: {
        title: 'Intégration',
        hint: 'YouTube, Vimeo, Figma, Google Maps, CodePen, Spotify…',
      },
      drawing: { title: 'Dessin', hint: 'Croquis au stylet ou à la souris' },
      table: { title: 'Tableau', hint: 'Lignes et colonnes, en-tête' },
      columns2: { title: '2 colonnes', hint: 'Côte à côte, redimensionnables' },
      columns3: { title: '3 colonnes', hint: 'Trois blocs côte à côte' },
      columns4: { title: '4 colonnes', hint: 'Quatre blocs côte à côte' },
      toc: { title: 'Table des matières', hint: 'Titres du document, à jour en direct' },
      pageTree: { title: 'Sommaire des pages', hint: 'Sous-pages de cette page, à jour en direct' },
      pageBreak: { title: 'Saut de page', hint: 'Nouvelle page à l’impression et dans le PDF' },
      code: { title: 'Code', hint: 'Coloration syntaxique, 30 langages' },
      voiceNote: { title: 'Note vocale', hint: 'Enregistrer avec le micro, sur l’appareil' },
      command: {
        title: 'Commande',
        hint: 'Une commande à lancer d’un clic (npm run build…), jamais toute seule',
      },
      equation: { title: 'Équation', hint: 'Formule LaTeX centrée (ou $$ puis espace)' },
      footnote: {
        title: 'Note de bas de page',
        hint: 'Numérotée seule, listée en bas du document',
      },
      inlineEquation: { title: 'Équation en ligne', hint: 'Dans le texte (ou $x^2$)' },
      mermaid: { title: 'Diagramme Mermaid', hint: 'Organigramme, séquence, Gantt… en direct' },
      calc: { title: 'Calcul', hint: 'Formule calculée en direct, avec aide' },
      databaseView: { title: 'Vue de base', hint: 'Une base existante, dans ce document' },
      databaseBoard: { title: 'Kanban de base', hint: 'Une base en colonnes, dans ce document' },
      databaseCalendar: {
        title: 'Calendrier de base',
        hint: "Les dates d'une base, dans ce document",
      },
      jiraIssue: { title: 'Ticket Jira', hint: 'Clé, adresse ou recherche dans Jira' },
      jiraList: {
        title: 'Liste Jira',
        hint: "Tickets d'un filtre enregistré ou d'une requête JQL",
      },
      jiraMine: { title: 'Mes tickets Jira', hint: 'Tickets qui me sont assignés, non terminés' },
      jiraBoard: { title: 'Tableau Jira', hint: "Tableau Scrum ou Kanban d'un projet" },
      confluenceFavourites: {
        title: 'Pages Confluence favorites',
        hint: 'Mes pages marquées d’une étoile dans Confluence',
      },
      confluenceWatched: {
        title: 'Pages Confluence suivies',
        hint: 'Pages que je suis (« Watched ») dans Confluence',
      },
    },
  },

  /** Barre de mise en forme (sélection de texte) et zone d'écriture. */
  format: {
    bold: 'Gras',
    italic: 'Italique',
    strike: 'Barré',
    code: 'Code',
    highlight: 'Surligner',
    markdown: 'Interpréter le Markdown (# titres, listes, **gras**…)',
    placeholder: 'Écrivez, ou tapez « / » pour insérer un bloc…',
    addLineAtEnd: 'Ajouter une ligne à la fin',
  },

  /** Couleurs du texte, du surlignage et des fonds de blocs. */
  colors: {
    menu: 'Couleur du texte et surlignage',
    text: 'Couleur du texte',
    highlight: 'Surlignage',
    custom: 'Personnalisé',
    customText: 'Texte…',
    customHighlight: 'Surlignage…',
    default: 'Par défaut',
    none: 'Aucun',
    textNamed: 'Texte {color}',
    highlightNamed: 'Surlignage {color}',
    backgroundNamed: 'Fond {color}',
    toneNamed: 'Couleur {color}',
    names: {
      gray: 'Gris',
      brown: 'Brun',
      orange: 'Orange',
      yellow: 'Jaune',
      green: 'Vert',
      blue: 'Bleu',
      purple: 'Violet',
      pink: 'Rose',
      red: 'Rouge',
    },
  },

  /** Poignée et menu d'un bloc (« + » et « ⋮⋮ »). */
  /** Orthographe (#103) : Hunspell sur l'appareil. */
  spell: {
    noSuggestions: 'Aucune suggestion',
    ignore: 'Ignorer',
    addToDictionary: 'Ajouter au dictionnaire',
  },
  blockMenu: {
    addBelow: 'Ajouter un bloc en dessous',
    addAbove: 'Insérer un bloc au-dessus',
    insertBelow: 'Insérer un bloc en dessous',
    askAi: "Demander à l'IA",
    grip: 'Glisser pour déplacer ({keys} : copier) · clic : actions du bloc',
    actions: 'Actions du bloc',
    transform: 'Transformer en…',
    color: 'Couleur…',
    markdown: 'Interpréter le Markdown',
    duplicate: 'Dupliquer',
    moveUp: 'Monter',
    moveDown: 'Descendre',
    unwrapColumns: 'Retirer les colonnes',
    text: 'Texte',
    background: 'Fond',
  },

  /** Blocs dépliants, encadrés, colonnes et tableaux. */
  blocks: {
    collapse: 'Replier',
    expand: 'Déplier',
    calloutPicker: 'Icône et couleur',
    resizeColumns: 'Glisser pour redimensionner · double-clic : largeurs égales',
    table: {
      rowAbove: 'Ligne au-dessus',
      rowBelow: 'Ligne en dessous',
      columnLeft: 'Colonne à gauche',
      columnRight: 'Colonne à droite',
      headerRow: "Ligne d'en-tête",
      deleteRow: 'Supprimer la ligne',
      deleteColumn: 'Supprimer la colonne',
      deleteTable: 'Supprimer le tableau',
    },
  },

  command: {
    title: 'Titre du bloc de commande',
    titlePlaceholder: 'Titre (facultatif)',
    run: 'Exécuter',
    stop: 'Arrêter',
    cancel: 'Annuler',
    chooseDir: 'Choisir le dossier de travail',
    toCode: 'Bloc de code',
    toCodeHint: 'Revenir à un bloc de code ordinaire, sans bouton',
    fromCode: 'Commande',
    fromCodeHint: 'Faire de ce code un bloc de commande, à lancer d’un clic',
    disabled:
      'Les blocs de commande sont désactivés sur cet appareil. Activez-les dans Réglages › Général.',
    openSettings: 'Ouvrir les réglages',
    running: 'En cours…',
    exited: 'Terminé : code {code}, {seconds} s',
    stopped: 'Arrêté après {seconds} s',
    truncated: '(sortie trop longue : la fin n’est pas affichée)',
    clear: 'Effacer la sortie',
    confirmTitle: 'Exécuter cette commande ?',
    hiddenCharacters: {
      one: 'Attention : {count} caractère invisible ou qui inverse le texte, montré ⟨U+…⟩. La commande peut ne pas être celle qu’elle paraît.',
      other:
        'Attention : {count} caractères invisibles ou qui inversent le texte, montrés ⟨U+…⟩. La commande peut ne pas être celle qu’elle paraît.',
    },
    confirmHint:
      'Vérifiez la commande et son dossier : elle s’exécute avec vos droits sur cet appareil. Une commande venue d’une page importée ou synchronisée peut ne pas être la vôtre.',
    remember: 'Ne plus demander pour cette commande dans ce dossier',
  },
  code: {
    title: 'Titre du bloc de code',
    titlePlaceholder: 'Titre ou nom de fichier',
    caption: 'Légende',
    addCaption: 'Ajouter une légende',
    captionPlaceholder: 'Légende du code',
    language: 'Langage',
    autoDetect: 'Détection automatique',
    copyCode: 'Copier le code',
    copy: 'Copier',
    copied: 'Copié',
  },

  /** Bloc de calcul et son aide. */
  calc: {
    placeholder: 'Calcul, ex. 1250 * 12 % ou SOMME(4; 8; 15)',
    help: 'Aide : opérateurs, fonctions et exemples',
    operators: 'Opérateurs',
    examples: 'Exemples',
    useExample: 'Utiliser cet exemple',
    tipBefore: 'Dans le texte aussi : tapez',
    tipAfter: 'puis une espace pour obtenir le résultat.',
    functions: 'Fonctions',
    searchFunction: 'Rechercher une fonction…',
    noFunction: 'Aucune fonction ne correspond.',
    example: {
      multiply: 'Multiplier',
      decimals: 'Parenthèses, décimales',
      percent: 'Pourcentage',
      sum: 'Somme',
      round: 'Arrondi à 2 décimales',
      condition: 'Condition',
      days: 'Jours avant une date',
    },
  },

  /** Blocs Jira et Confluence. */
  jira: {
    placeholder: 'Clé (PROJ-123), adresse du ticket ou recherche…',
    site: 'Site Jira',
    searching: 'Recherche…',
    enterToShow: 'Entrée pour afficher ce ticket',
    results: 'Résultats',
    recent: 'Consultés récemment',
    noResults: 'Aucun ticket trouvé.',
    thisIssue: 'ce ticket',
    refreshStatus: 'Rafraîchir le statut',
    refreshPage: {
      one: 'Rafraîchir le ticket de la page',
      other: 'Rafraîchir les {count} tickets de la page',
    },
    open: 'Ouvrir dans Jira',
    copyKey: 'Copier la clé',
    change: 'Changer de ticket',
    updateFailed: 'Mise à jour impossible : ',
    referenceFailed: '{reference} : ',
    unknownError: 'erreur inconnue',
    listFallback: 'Liste Jira',
    boardFallback: 'Tableau Jira',
  },
  confluence: {
    listFallback: 'Pages Confluence',
  },

  /** Liens du texte et blocs d'aperçu. */
  links: {
    apply: 'Appliquer',
    previewHint: "Ajoute un bloc d'aperçu sous le paragraphe",
    showPreview: 'Afficher en aperçu',
    editLink: 'Modifier le lien',
    addLink: 'Ajouter un lien',
    removeLink: 'Retirer le lien',
    placeholder: 'Collez ou tapez une adresse, puis Entrée',
    createPreview: "Créer l'aperçu",
    refreshPreview: "Actualiser l'aperçu",
    embedPlayer: 'Intégrer le lecteur {provider}',
    toInline: 'Remplacer par un lien simple',
    unavailable: "Aperçu indisponible : la page n'a pas pu être lue.",
  },

  /** Images et pièces jointes. */
  media: {
    needImageUrl: "Indiquez l'adresse https:// d'une image.",
    dropImage: 'Glissez une image ici, collez-la, ou',
    dropFile: 'Glissez un fichier (PDF, audio, vidéo…) ici, ou',
    import: 'Importer',
    chooseFile: 'Choisir un fichier',
    link: 'Lien',
    notImage: "Ce fichier n'est pas une image.",
    unreadableImage: 'Impossible de lire cette image.',
    preparingImage: "Préparation de l'image…",
    resize: 'Redimensionner · double-clic : pleine largeur',
    widthPercent: '{value} %',
    caption: 'Ajouter une légende…',
    saving: 'Enregistrement du fichier…',
    saveFailed: "Impossible d'enregistrer le fichier : {error}",
    fileMissing: 'Fichier introuvable sur cet appareil.',
    openRiskTitle: 'Ouvrir ce fichier ?',
    openRisk: {
      executable:
        '« {name} » est un programme ou un script ({extension}) : l’ouvrir peut l’exécuter sur votre ordinateur. Ne l’ouvrez que si vous savez d’où il vient.',
      mismatch:
        '« {name} » est en réalité un fichier {extension} : son nom ne correspond pas à son contenu. Ne l’ouvrez que si vous savez d’où il vient.',
    },
    openAnyway: 'Ouvrir quand même',
    insertFailed: "« {name} » n'a pas pu être ajouté : {error}",
    fileBox: {
      label: 'Encart de fichiers',
      titlePlaceholder: 'Titre de l’encart (facultatif)',
      drop: 'Glissez des fichiers ici, ou',
      dropMore: 'Ajoutez d’autres fichiers : glissez-les ici, ou',
      choose: 'Choisir des fichiers',
      saving: 'Enregistrement des fichiers…',
      saveAs: 'Enregistrer sous…',
      moveUp: 'Monter',
      moveDown: 'Descendre',
      remove: 'Retirer de l’encart',
    },
  },

  /** Intégrations (YouTube, Figma…). */
  embed: {
    unrecognized: 'Adresse non reconnue. Services pris en charge : {providers}.',
    placeholder: 'Adresse YouTube, Vimeo, Figma, Google Maps, CodePen, Spotify…',
    embed: 'Intégrer',
    openInBrowser: 'Ouvrir dans le navigateur',
    showAsLink: 'Afficher en aperçu de lien',
    resizeHeight: 'Glisser pour changer la hauteur',
  },

  drawing: {
    pen: 'Stylo',
    highlighter: 'Surligneur',
    eraser: 'Gomme',
    toolbar: 'Outils du dessin',
    paper: 'Papier du dessin',
    surface: 'Zone de dessin',
    selectionKeys:
      'Flèches pour déplacer (Maj : plus loin), Suppr pour effacer, Échap pour désélectionner.',
    recolor: 'Encre de la sélection',
    textColor: 'Couleur du texte',
    colorNamed: 'Couleur {color}',
    thickness: 'Épaisseur {size}',
    undo: 'Annuler',
    clearAll: 'Tout effacer',
    draw: 'Dessiner',
    deleteDrawing: 'Supprimer le dessin',
    drawHere: 'Dessinez ici au stylet, au doigt ou à la souris',
    empty: 'Dessin vide',
  },

  /** Équations KaTeX. */
  math: {
    validateBlock: '{keys} pour valider',
    validateInline: 'Entrée pour valider',
    escToCancel: 'Échap pour annuler',
    ok: 'OK',
    clickToEdit: 'Cliquer pour modifier',
    equation: 'Équation',
  },

  mermaid: {
    diagram: 'Diagramme',
    hint: 'Syntaxe Mermaid : flowchart, sequenceDiagram, gantt, classDiagram, pie… · {keys} pour terminer',
    /** Libellés du diagramme d'exemple (sans crochets, accolades ni barres verticales). */
    sample: {
      idea: 'Idée',
      kept: 'Retenue ?',
      yes: 'Oui',
      no: 'Non',
      project: 'Projet',
      archive: 'Archives',
    },
  },

  // Sommaire des pages (E1.2).
  pageTree: {
    title: 'Sommaire des pages',
    root: 'Pages listées',
    rootSelf: 'Sous-pages de cette page',
    rootAll: 'Tout l’espace',
    ancestors: 'Pages parentes',
    topLevel: 'Premier niveau',
    depthLabel: 'Profondeur',
    depth: { one: '{count} niveau', other: '{count} niveaux' },
    depthAll: 'Tous les niveaux',
    expand: 'Déplier',
    collapse: 'Replier',
    empty: 'Pas encore de sous-page : elles apparaîtront ici.',
    missing: 'La page de ce sommaire n’existe plus : choisissez-en une autre.',
  },
  toc: {
    title: 'Table des matières',
    empty: 'Ajoutez des titres (« / » puis Titre 1, 2 ou 3) : ils apparaîtront ici.',
  },

  /** Vue d'une base de données dans un document. */
  database: {
    pick: {
      any: 'Afficher une base de données',
      table: 'Afficher une base de données en tableau',
      board: 'Afficher une base de données en kanban',
      calendar: 'Afficher une base de données en calendrier',
      timeline: 'Afficher une base de données en chronologie',
      gallery: 'Afficher une base de données en galerie',
      list: 'Afficher une base de données en liste',
      blog: 'Afficher une base de données en blog',
      form: 'Afficher une base de données en formulaire',
    },
    newDatabase: 'Nouvelle base',
    open: 'Ouvrir la base',
    deleted: 'Base supprimée',
    deletedNotice: 'La base affichée ici a été supprimée.',
  },

  /** Dates, rappels et personnes (« @ »). */
  mentions: {
    reminderTitle: 'Rappel : {when}',
    editDate: 'Modifier la date',
    date: 'Date',
    time: 'Heure (facultative)',
    reminder: 'Rappel',
    redo: 'À refaire',
    done: 'Fait',
    datesGroup: 'Dates',
    reminderChoice: 'Rappel {date}',
    reminderHint: 'Notification, et dans Tâches',
    peopleGroup: 'Personnes',
    mentionNew: 'Mentionner « {name} »',
    newPerson: 'Nouvelle personne',
    empty: 'Aucune correspondance',
  },

  /** Liens entre pages, sous-pages et rétroliens. */
  pages: {
    deleted: 'Page supprimée',
    open: 'Ouvrir « {title} »',
    deletedTitle: 'Cette page a été supprimée',
    fallback: 'Page',
    subpageFailed: 'Sous-page impossible à créer : {error}',
    group: 'Pages',
    create: 'Créer « {title} »',
    createHint: 'Nouvelle sous-page de celle-ci',
    newGroup: 'Nouvelle page',
    empty: 'Aucune page',
    backlinks: { one: 'Mentionnée dans {count} page', other: 'Mentionnée dans {count} pages' },
  },

  emoji: {
    empty: 'Aucun emoji',
  },
  /** Entrées du bullet journal (#113), lues par les lecteurs d'écran. */
  // Notes de bas de page (L1.1).
  footnote: {
    label: 'Note {n} : {text}',
    labelEmpty: 'Note {n}',
    title: 'Note {n}',
    edit: 'Texte de la note {n}',
    empty: 'Note vide',
    listTitle: 'Notes',
    back: 'Revenir à l’appel de la note {n}',
    toList: 'Voir dans la liste des notes',
    remove: 'Supprimer la note',
    hint: 'Entrée ou Échap pour valider, Maj+Entrée pour aller à la ligne. Nouvelle note : {keys}',
  },
  bullet: {
    kinds: { task: 'Tâche', event: 'Événement', note: 'Note' },
    states: {
      open: 'ouverte',
      done: 'faite',
      migrated: 'migrée',
      scheduled: 'planifiée',
      cancelled: 'abandonnée',
    },
    marks: { none: '', priority: 'prioritaire', inspiration: 'inspiration' },
  },
  // Termes de l'index du livre (L1.7).
  indexTerm: {
    title: 'Terme de l’index',
    add: 'Index',
    addTitle: 'Ajouter à l’index ({keys})',
    marked: 'Texte marqué : « {text} »',
    entry: 'Entrée',
    entryPlaceholder: 'Vide : « {text} »',
    sub: 'Sous-entrée (facultative)',
    subPlaceholder: 'Par exemple : gardien',
    hint: 'À l’export, la partie « Index » du livre liste ce terme avec ses numéros de page (PDF) ou des liens (EPUB).',
    save: 'Enregistrer',
    remove: 'Retirer de l’index',
    cancel: 'Annuler',
  },
};
