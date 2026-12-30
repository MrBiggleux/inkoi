/**
 * Fenêtre des réglages (sections), sections « Général » et « Données ». La section
 * « Apparence » (éditeur de thème) a sa propre zone : `appearance`.
 */
export const settings = {
  title: 'Réglages',
  sectionsLabel: 'Sections des réglages',
  sections: {
    general: 'Général',
    shortcuts: 'Raccourcis clavier',
    appearance: 'Apparence',
    ai: 'Intelligence artificielle',
    connectors: 'Connecteurs',
    imports: 'Imports',
    sync: 'Synchronisation',
    data: 'Données',
  },
  general: {
    language: 'Langue',
    languageHint:
      "Langue de l'interface, des dates et des nombres. Au premier lancement, celle du système.",
    help: 'Aide',
    helpHint: 'Guide de chaque fonction, raccourcis et notes de version.',
    openHelp: "Ouvrir l'aide",
    openReleases: 'Notes de version',
    whatsNew: 'Afficher les nouveautés après une mise à jour',
    whatsNewHint:
      'Les notes de la nouvelle version s’ouvrent une fois, au premier démarrage qui suit.',
    developer: 'Développeur',
    inkLatency: 'Mesurer la latence du trait',
    inkLatencyHint:
      'Affiche, au-dessus d’un carnet ou sur un tableau blanc, le délai entre le pointeur et l’écran (cible : moins de 16 ms).',
    /** Arrière-plan (#98) : rappels fenêtre fermée. */
    background: 'Arrière-plan',
    quickNoteShortcut: 'Raccourci global de la note rapide',
    quickNoteShortcutHint:
      '{shortcut} ouvre une note rapide depuis n’importe quelle application, même Inkoi caché. Désactivé par défaut.',
    tray: 'Garder Inkoi dans la zone de notification',
    trayHint:
      'Fermer la fenêtre la cache : les rappels continuent de sonner. L’icône rouvre Inkoi ; son menu le quitte.',
    autostart: 'Lancer Inkoi à l’ouverture de session',
    autostartHint:
      'Inkoi démarre sans fenêtre, dans la zone de notification, pour les rappels du jour.',
    backgroundDemo: 'Disponible dans l’application de bureau.',
  },
  /** Orthographe (#103). */
  commands: {
    title: 'Blocs de commande',
    enabled: 'Autoriser les blocs de commande',
    enabledHint:
      'Désactivé par défaut, sur cet appareil seulement. Une commande ne s’exécute jamais d’elle-même : seulement quand vous appuyez sur son bouton « Exécuter », après confirmation la première fois.',
    shell: 'Shell',
    shellAuto: 'Automatique (votre shell sous Linux et macOS, PowerShell sous Windows)',
    approved: {
      one: '{count} commande confirmée',
      other: '{count} commandes confirmées',
    },
    approvedHint: 'Commandes pour lesquelles vous avez coché « Ne plus demander ».',
    forget: 'Tout redemander',
  },
  spell: {
    title: 'Orthographe',
    enabled: 'Souligner les fautes d’orthographe',
    enabledHint:
      'Vérifiée sur l’appareil (dictionnaires Hunspell), sans IA ni envoi. Clic droit, touche Menu ou F7 sur un mot souligné : suggestions.',
    languages: 'Langues vérifiées',
    languagesHint:
      'Par défaut : la langue de l’interface, plus l’anglais. Une langue au moins reste cochée.',
    words: 'Dictionnaire personnel',
    wordsEmpty: 'Les mots ajoutés depuis le menu d’un mot souligné apparaîtront ici.',
    removeWord: 'Retirer « {word} »',
  },
  ai: {
    /** Fournisseurs sans nom de marque (les autres gardent celui du catalogue de `@bestiaire/ai`). */
    providers: {
      local: 'Modèle local',
      compatible: 'Compatible OpenAI',
    },
    /** Gammes des modèles du catalogue. */
    tiers: {
      fast: 'Rapide et économique',
      balanced: 'Équilibré',
      capable: 'Le plus capable',
    },
  },
  connectors: {
    localNetwork: 'Serveur du réseau local',
    localNetworkHint:
      'Par sécurité, Inkoi ne joint que l’internet public. Activez cette option pour un Data Center installé dans votre entreprise (adresse privée, VPN), ou pour un site Cloud joint à travers un proxy d’entreprise comme Zscaler, qui fait passer l’adresse par le réseau local.',
    localNetworkSuggested: 'Cette adresse semble locale : l’option est sans doute nécessaire.',
  },
  /** Section « Données » : export et import de l'archive, import Notion, ancienne version web. */
  imports: {
    title: 'Imports',
    hint: 'Faites entrer vos notes dans Inkoi, depuis une autre application ou depuis des fichiers. Tout se passe sur cet appareil.',
    appsTitle: 'Depuis une application',
    filesTitle: 'Depuis des fichiers',
    howTo: 'Comment exporter ?',
    notionHint: 'Pages, sous-pages et bases de données d’un export « Markdown & CSV ».',
    craftHint:
      'Un espace entier : par l’API Craft Connect, qui garde les sous-pages. Un export Markdown ou TextBundle les recopie en texte dans la page parente.',
    reimportUpdate: 'Mettre à jour les pages déjà importées',
    reimportUpdateHint:
      'Une page que vous n’avez pas modifiée dans Inkoi prend sa version de Craft. Sa place, ses étiquettes, son apparence et les liens vers elle restent ; sa version d’avant est gardée dans l’historique.',
    reimportReplace: 'Remplacer aussi les pages modifiées dans Inkoi',
    reimportReplaceHint:
      'Sans cela, elles sont gardées et nommées dans le rapport. Remplacées, leur version actuelle reste dans l’historique des versions.',
    obsidianHint:
      'Un coffre entier : dossiers, notes, liens [[…]] entre les notes, images et pièces jointes.',
    obsidianHowTo:
      'Choisissez le dossier de votre coffre (celui qui contient le dossier caché .obsidian), ou un ZIP de ce dossier. Les liens [[Note]], [[Note|texte]] et ![[image.png]] deviennent des liens de page et des images ; l’en-tête YAML des notes est retiré ; les réglages d’Obsidian et sa corbeille sont ignorés. Un lien vers une note absente garde son texte.',
    obsidianFolder: 'Choisir le dossier du coffre',
    obsidianZip: 'Choisir un ZIP du coffre',
    obsidianFolderTitle: 'Importé d’Obsidian — {date}',
    obsidianReport: 'Import depuis Obsidian',
    evernoteHint:
      'Vos carnets exportés en .enex : notes, cases à cocher, images, pièces jointes, étiquettes et dates.',
    evernoteHowTo:
      'Dans Evernote, faites un clic droit sur un carnet › Exporter le carnet…, format ENEX. Choisissez ici un ou plusieurs fichiers .enex : chaque carnet devient un dossier. Le texte chiffré par Evernote reste chiffré (un 🔒 le signale).',
    evernoteImport: 'Choisir des fichiers .enex',
    evernoteFolderTitle: 'Importé d’Evernote — {date}',
    evernoteReport: 'Import depuis Evernote',
    keepHint:
      'Vos notes et listes à cocher, avec images, notes vocales, liens, libellés et épingles.',
    keepHowTo:
      'Sur takeout.google.com, ne gardez que « Keep » et lancez l’export. Choisissez ici le ZIP reçu, ou son dossier décompressé. Les notes archivées vont dans un sous-dossier, celles de la corbeille ne sont pas importées.',
    keepZip: 'Choisir le ZIP de Takeout',
    keepFolder: 'Choisir le dossier décompressé',
    keepFolderTitle: 'Importé de Google Keep — {date}',
    keepArchive: 'Archives Keep',
    keepReport: 'Import depuis Google Keep',
    docsHint:
      'Vos documents Google Docs (ou Word) en .docx : titres, listes, tableaux, images, liens et notes de bas de page.',
    docsHowTo:
      'Dans Google Docs : Fichier › Télécharger › Microsoft Word (.docx). Pour tout Drive : takeout.google.com, en ne gardant que « Drive » ; choisissez alors le ZIP reçu, ses dossiers sont gardés. Chaque fichier devient un document (pour un livre, utilisez plutôt l’import d’un manuscrit Word).',
    docsImport: 'Choisir des .docx ou un ZIP',
    docsFolderTitle: 'Importé de Google Docs — {date}',
    docsReport: 'Import depuis Google Docs',
    appleNotesHint:
      'Apple Notes n’exporte qu’en PDF : chaque note devient un carnet, ses pages prêtes à annoter.',
    appleNotesHowTo:
      'Dans Notes (Mac, iPhone ou iPad) : ouvrez la note, puis Fichier › Exporter au format PDF (ou Partager › Imprimer › Enregistrer en PDF). Choisissez ici un ou plusieurs PDF. Pour garder le texte modifiable, copiez la note et collez-la dans un document Inkoi.',
    goodnotesHint:
      'Vos cahiers Goodnotes en PDF : un carnet par cahier, chaque page en fond, à annoter au stylet.',
    goodnotesHowTo:
      'Dans Goodnotes : ouvrez le cahier, puis Partager › Exporter › PDF (avec les annotations). Choisissez ici un ou plusieurs PDF. Les pages arrivent en fond de page : on écrit par-dessus, l’original reste intact.',
    pdfImport: 'Choisir des PDF',
    pdfFolderTitle: 'PDF importés — {date}',
    pdfReport: 'Import de PDF',
    onenoteHint:
      'Vos carnets OneNote, section par section, avec l’encre : depuis le connecteur Microsoft (compte requis).',
    craftApi: 'Par l’API Craft Connect',
    onenoteOpen: 'Ouvrir le connecteur OneNote',
    xlsxTitle: 'Excel, LibreOffice, Numbers',
    xlsxHint:
      'Des classeurs .xlsx : un tableur par fichier, avec ses feuilles, formules, formats, couleurs et règles de mise en forme conditionnelle.',
    xlsxFiles: 'Choisir des classeurs',
    xlsxFolderTitle: 'Classeurs importés — {date}',
    xlsxReport: 'Import de classeurs',
    markdownTitle: 'Markdown et texte',
    markdownHint:
      'Des fichiers .md ou .txt, un ZIP ou tout un dossier : un document par fichier, les dossiers gardés.',
    markdownFiles: 'Choisir des fichiers',
    markdownFolderPick: 'Choisir un dossier',
    markdownFolderTitle: 'Importé de fichiers — {date}',
    markdownReport: 'Import de fichiers',
    rule: 'Rien n’est écrasé : chaque import arrive dans un dossier daté de l’espace affiché, et un second import des mêmes notes ne crée pas de doublon. Ce qui ne se convertit pas tel quel est listé dans le rapport.',
  },
  data: {
    lighten: {
      title: 'Alléger les pages',
      hint: 'Les images encore enregistrées dans le contenu des pages deviennent des pièces jointes : les pages s’ouvrent, s’enregistrent et se synchronisent plus vite. Une version de chaque page est gardée avant, et les entrées du journal ne sont pas touchées. La base ne maigrit pas pour autant : la version d’avant garde les images dans son contenu. Une fois cette version retirée, « Compacter la base » rend la place au disque.',
      run: 'Alléger les pages',
      stop: 'Interrompre',
      searching: 'Recherche des pages à alléger…',
      progress: 'Page {done} sur {total} : {title}',
      nothing: 'Aucune page à alléger.',
      pages: { one: '{count} page allégée', other: '{count} pages allégées' },
      images: {
        one: '{count} image sortie du contenu',
        other: '{count} images sorties du contenu',
      },
      summary: '{pages}, {images} : {before} → {after}.',
      interrupted: {
        one: 'Interrompu : il reste {count} page à alléger. Relancer l’action reprend là où elle s’est arrêtée.',
        other:
          'Interrompu : il reste {count} pages à alléger. Relancer l’action reprend là où elle s’est arrêtée.',
      },
      kept: {
        one: '{count} image illisible est restée dans sa page :',
        other: '{count} images illisibles sont restées dans leur page :',
      },
      metadataKept: {
        one: '{count} image garde ses métadonnées, qu’Inkoi ne sait pas retirer sans risque :',
        other:
          '{count} images gardent leurs métadonnées, qu’Inkoi ne sait pas retirer sans risque :',
      },
      readOnly: {
        one: '{count} page attend une version plus récente d’Inkoi ou la fin d’une synchronisation : elle est restée telle quelle.',
        other:
          '{count} pages attendent une version plus récente d’Inkoi ou la fin d’une synchronisation : elles sont restées telles quelles.',
      },
      failed: {
        one: '{count} page n’a pas pu être allégée et reste comme elle était :',
        other: '{count} pages n’ont pas pu être allégées et restent comme elles étaient :',
      },
      busy: {
        one: '{count} page a été modifiée pendant sa conversion et garde une partie de ses images. Relancez l’action :',
        other:
          '{count} pages ont été modifiées pendant leur conversion et gardent une partie de leurs images. Relancez l’action :',
      },
      room: {
        title: 'La place manque pour les versions',
        message:
          'Les versions gardées avant l’allègement pèseront jusqu’à {needed}, et il reste {left} dans la place maximale des versions. Les plus anciennes de ces versions seront retirées à mesure, pour faire de la place aux suivantes ; celles qui ne tiennent pas ne seront pas gardées. Les versions des autres pages ne sont pas touchées.',
        confirm: 'Alléger quand même',
      },
      evicted: {
        one: '{count} version d’avant a dû partir : la place maximale des versions est atteinte.',
        other:
          '{count} versions d’avant ont dû partir : la place maximale des versions est atteinte.',
      },
      item: '{title} : {name}',
      unnamedImage: 'image sans description',
    },
    storage: {
      title: 'Place sur le disque',
      hint: 'Une page supprimée ou allégée, une version retirée laissent de la place libre dans la base : elle la réutilise, sans la rendre au disque. Le compactage la rend, sans rien changer à vos pages.',
      database: 'Base de données',
      versions: 'dont versions des pages',
      attachments: 'Pièces jointes',
      files: { one: '{size}, {count} fichier', other: '{size}, {count} fichiers' },
      /**
       * Relecture de la PR 517 : rattrapage d'un index dérivé en échec à l'ouverture (`pending_catch_ups`
       * du cœur), refait au lancement suivant.
       */
      pendingIndexes:
        'À refaire au prochain lancement : {names}. Inkoi s’ouvre quand même ; ce qui en dépend peut manquer d’ici là.',
      indexes: {
        rowLinks: 'liens vers les lignes',
        rowLinksRepair: 'réparation des liens vers les lignes',
        tasks: 'tâches',
        rowTasks: 'tâches des fiches',
        search: 'recherche',
        rowTitles: 'titres des lignes proposés par « [[ »',
        boardLinks: 'rétroliens des tableaux blancs',
      },
      run: 'Compacter la base',
      running:
        'Compactage en cours : vos pages restent lisibles, les enregistrements attendent la fin.',
      lightening: 'Le compactage attend la fin de l’allègement des pages.',
      done: 'Base compactée : {before} → {after}.',
      already: 'La base était déjà compacte : {size}.',
      unreadable: 'Tailles indisponibles : {message}',
      pending:
        'Base compactée, mais l’ancien fichier n’est pas encore rendu au disque (une lecture en cours le retient, ou le système l’a refusé pour l’instant) : relancez le compactage dans un instant.',
      unchecked:
        'Son contrôle n’a pas pu se faire ({reason}) : rien n’a été relevé, et le prochain compactage contrôlera la base d’abord.',
      openData: 'Ouvrir Données',
      diskSpace:
        'Il faut {needed} de libre sur le disque pour compacter la base, et il en reste {available}. Rien n’a été modifié.',
    },
    attachments: {
      title: 'Pièces jointes',
      hint: 'Les images, fichiers, vidéos et sons de vos pages, avec ce qui cite chacun : pages, lignes, versions, corbeille. Toute la base est lue à l’ouverture de la vue, jamais avant.',
      open: 'Voir les pièces jointes',
      loading: 'Lecture de la base…',
      failed: 'Lecture impossible : {message}',
      retry: 'Réessayer',
      search: 'Chercher une pièce jointe',
      sort: 'Trier par',
      sorts: {
        date: 'Date',
        name: 'Nom',
        size: 'Poids',
        type: 'Type',
        citations: 'Citations',
      },
      filter: 'Pièces jointes à afficher',
      filters: {
        all: 'Toutes · {count}',
        orphan: 'Orphelines · {count}',
        recent: 'Récentes · {count}',
        kept: 'Gardées · {count}',
        unknown: 'Inconnues · {count}',
        aside: 'Mises de côté · {count}',
        decor: 'Décors · {count}',
      },
      summary: {
        one: '{count} pièce jointe, {size}',
        other: '{count} pièces jointes, {size}',
      },
      list: 'Pièces jointes',
      empty: 'Aucune pièce jointe.',
      noMatch: 'Aucune pièce jointe ne correspond.',
      cited: { one: '{count} citation', other: '{count} citations' },
      kept: 'Gardée',
      recent: 'Récente',
      unknown: 'Inconnue',
      orphan: 'Orpheline',
      locked: {
        one: 'Le journal est verrouillé : {count} élément scellé n’a pas été lu. Ce que rien d’autre ne cite est dit inconnu, sans nom ni aperçu.',
        other:
          'Le journal est verrouillé : {count} éléments scellés n’ont pas été lus. Ce que rien d’autre ne cite est dit inconnu, sans nom ni aperçu.',
      },
      kinds: {
        image: 'Image',
        pdf: 'PDF',
        video: 'Vidéo',
        audio: 'Son',
        file: 'Fichier',
      },
      back: 'Toutes les pièces jointes',
      size: 'Poids',
      date: 'Date',
      type: 'Type',
      id: 'Identifiant',
      citedBy: 'Citée par',
      keptBy: 'Gardée par',
      noneCited:
        'Le fichier a plus de {days} jours, et rien d’enregistré ne le cite aujourd’hui : ni une page, ni une ligne, ni une version, ni la corbeille. Depuis quand, le calcul ne le sait pas ; une modification en cours, l’historique d’annulation et le presse-papiers ne sont pas lus.',
      recentCited:
        'Rien d’enregistré ne la cite encore, mais elle a moins de {days} jours : ce qui la cite n’est peut-être pas encore enregistré (modification en cours, annulation, presse-papiers). Elle n’est dite orpheline qu’après ce délai.',
      unknownCited:
        'Rien de ce qui a pu être lu ne la cite : peut-être une entrée du journal verrouillé, ou une source abîmée.',
      keptOnly:
        'Aucune page ni aucune ligne ne la cite, seulement une version, la corbeille, un contenu mis de côté ou l’état d’un document sans page (pas encore arrivée, ou supprimée) : elle n’est pas orpheline.',
      unreadable: {
        one: '{count} source abîmée n’a pas pu être lue : ce que rien d’autre ne cite est dit inconnu.',
        other:
          '{count} sources abîmées n’ont pas pu être lues : ce que rien d’autre ne cite est dit inconnu.',
      },
      unreadableSource: '{place} « {title} »',
      foreign: {
        one: '{count} fichier du dossier n’est pas une pièce jointe : il n’est pas listé.',
        other:
          '{count} fichiers du dossier ne sont pas des pièces jointes : ils ne sont pas listés.',
      },
      draft: 'Brouillon de la note rapide',
      places: {
        page: 'Page',
        row: 'Ligne de « {base} »',
        settings: 'Réglages',
        space: 'Espace',
        version: 'Version',
        trash: 'Corbeille',
        quarantine: 'Contenu mis de côté',
        detached: 'État d’un document sans page',
        draft: 'Note rapide',
      },
      decorLibrary: 'Bibliothèque des décors',
      decorLibraryUnread: 'Bibliothèque des décors du coffre, pas encore lue',
      setting: 'Un réglage de l’application',
      untitled: 'Sans titre',
      journal: 'Entrée du journal',
      openPage: 'Ouvrir',
      aside: 'Mise de côté',
      select: 'Choisir « {name} »',
      selectAll: 'Toutes les orphelines',
      selection: {
        one: '{count} choisie sur {total}, {size}',
        other: '{count} choisies sur {total}, {size}',
      },
      setAside: 'Mettre de côté',
      asideTitle: {
        one: 'Mettre de côté {count} pièce jointe ?',
        other: 'Mettre de côté {count} pièces jointes ?',
      },
      asideConfirm: {
        one: 'Elle reste lisible pendant {days} jours. Le {date}, si rien ne la cite d’ici là, elle est retirée pour de bon de cet appareil et du coffre de synchronisation : {size} rendus. Les autres appareils la mettront de côté à leur tour, sauf là où une page la cite. Vous pouvez la remettre jusque-là.',
        other:
          'Elles restent lisibles pendant {days} jours. Le {date}, celles que rien ne cite d’ici là sont retirées pour de bon de cet appareil et du coffre de synchronisation : {size} rendus. Les autres appareils les mettront de côté à leur tour, sauf là où une page les cite. Vous pouvez les remettre jusque-là.',
      },
      asideDone: {
        one: '{count} pièce jointe mise de côté : {size} rendus le {date}.',
        other: '{count} pièces jointes mises de côté : {size} rendus le {date}.',
      },
      asideRefused: {
        one: '{count} n’est plus orpheline : elle reste.',
        other: '{count} ne sont plus orphelines : elles restent.',
      },
      asideFailed: 'Mise de côté impossible : {message}',
      removal: 'Retrait',
      removalOn: 'retrait le {date}',
      asideNote:
        'Mise de côté le {at}. Elle sera retirée pour de bon le {date} si rien ne la cite d’ici là ; elle reste lisible jusque-là.',
      asideReceived:
        'Mise de côté le {at}, après un retrait fait sur un autre appareil de la synchronisation. Elle sera retirée pour de bon le {date} si rien ne la cite ici d’ici là. « Remettre » la garde sur cet appareil seulement.',
      asideCitedAgain: 'Mise de côté, mais de nouveau citée : elle restera.',
      asideKeptAgain:
        'Mise de côté, mais gardée depuis par une version, la corbeille ou l’état d’un document sans page : elle restera.',
      asideUnknown:
        'Mise de côté le {at}. Une source n’a pas pu être lue (journal verrouillé ou source abîmée) : elle attend que tout se relise, et ne sera retirée, à partir du {date}, que si rien ne la cite.',
      asideRecent:
        'Mise de côté le {at}, mais son fichier a moins de {days} jours (un import l’a peut-être repris) : elle attend ce délai, et ne sera retirée, à partir du {date}, que si rien ne la cite.',
      restore: 'Remettre',
      restored: 'Pièce jointe remise : elle ne sera pas retirée.',
      restoreFailed: 'Impossible de la remettre : {message}',
    },
    versions: {
      title: 'Historique des versions',
      hint: 'Inkoi garde l’état d’avant de vos pages : à la première modification d’une séance, puis au plus une fois toutes les 10 minutes, et avant les opérations risquées (IA, import, synchronisation qui retire beaucoup). Les versions anciennes s’éclaircissent : toutes sur 24 heures, une par heure sur 7 jours, une par jour sur 30 jours, puis une par semaine. Les versions nommées restent.',
      horizon: 'Garder les versions automatiques',
      oneYear: '1 an',
      months: { one: '{count} mois', other: '{count} mois' },
      forever: 'Toujours',
      budget: 'Place maximale',
      usage: {
        one: '{size} sur {budget}, {count} version',
        other: '{size} sur {budget}, {count} versions',
      },
      reached:
        'La place maximale a été atteinte le {date} : des versions ont été retirées, celles d’avant un allègement des pages d’abord, puis les versions automatiques les plus anciennes.',
    },
    importsMoved:
      'Les imports depuis Notion, Craft, Obsidian, OneNote, Word, Markdown et les notes vocales sont réunis dans',
    title: 'Toutes mes données',
    hint: "Une archive ZIP lisible sans Inkoi : toutes vos pages, vos réglages et vos pièces jointes. Les clés et les jetons, rangés dans le trousseau du système, n'en font jamais partie.",
    demoNote: 'En démonstration, elle contient les pages simulées.',
    export: 'Exporter toutes mes données',
    exporting: 'Export en cours…',
    import: 'Importer une archive',
    importing: 'Import en cours…',
    importHint:
      "L'import n'écrase rien : les pages arrivent dans un dossier « Données importées », une page déjà présente est gardée telle quelle, et vos réglages actuels restent en place. L'IA reste désactivée tant que vous ne l'avez pas choisie ici.",
    exported: 'Archive enregistrée : {pages}, {attachments}',
    imported: { one: '{count} page importée', other: '{count} pages importées' },
    alreadyThere: { one: '{count} déjà présente', other: '{count} déjà présentes' },
    nothingToImport: 'Rien à importer : toutes ces pages sont déjà là',
    whiteboardsAwaiting: {
      one: '{count} tableau blanc est arrivé sans ses états de synchronisation : il reste en lecture seule',
      other:
        '{count} tableaux blancs sont arrivés sans leurs états de synchronisation : ils restent en lecture seule',
    },
    pagesRealigned: {
      one: "{count} page a repris le contenu gardé sur cet appareil ; celui de l'archive, différent, est dans ses versions",
      other:
        "{count} pages ont repris le contenu gardé sur cet appareil ; celui de l'archive, différent, est dans leurs versions",
    },
    whiteboardsRealigned: {
      one: "{count} tableau blanc a repris le contenu gardé sur cet appareil ; celui de l'archive, différent, est dans ses versions",
      other:
        "{count} tableaux blancs ont repris le contenu gardé sur cet appareil ; celui de l'archive, différent, est dans leurs versions",
    },
    statesRejected: {
      one: '{count} état de synchronisation illisible a été laissé de côté',
      other: '{count} états de synchronisation illisibles ont été laissés de côté',
    },
    notionTitle: 'Importer depuis Notion',
    notionHint:
      "Dans Notion, ouvrez le menu ⋯ d'une page ou de l'espace, choisissez « Exporter », format « Markdown & CSV » avec les sous-pages, puis choisissez ici le ZIP téléchargé (un gros export découpé en plusieurs parties est accepté tel quel). Aucun compte ni réseau : tout se passe sur cet appareil.",
    notionImport: 'Importer un export Notion',
    notionRule:
      "Même règle : rien n'est écrasé, les pages arrivent dans un dossier « Importé de Notion » et un second import ne crée pas de doublon. Ce qui ne se convertit pas tel quel est gardé en texte et listé dans le rapport.",
    craftTitle: 'Importer depuis Craft',
    craftHint:
      "Dans l'application Craft, exportez tout un espace (vue « Organize » ou « All Documents », menu ⋯ en haut à droite › Export), un dossier (menu ⋯ du dossier › Exporter, sur Mac) ou un document (Partager › Exporter), au format Markdown ou TextBundle, puis choisissez ici le ZIP, le fichier .textpack ou le .md. Aucun compte ni réseau : tout se passe sur cet appareil.",
    craftImport: 'Importer un export Craft',
    craftRule:
      "Même règle : rien n'est écrasé, les pages arrivent dans un dossier « Importé de Craft » et un second import ne crée pas de doublon. Les dossiers et les sous-pages gardent leur place, le surlignage (`==…==`, `::…::`), les encadrés, les blocs dépliants, les grandes images et les vidéos YouTube sont repris ; un lien vers un document resté hors de l'export garde son texte et figure au rapport.",
    craftFolder: 'Importé de Craft — {date}',
    craftReport: 'Import depuis Craft',
    legacyTitle: "Données de l'ancienne version web",
    legacyHint:
      "Ce navigateur garde des pages de la version web d’Inkoi, qui n'est plus maintenue. Récupérez-les dans une archive, puis importez-la dans l'application de bureau. Rien n'est effacé du navigateur.",
    legacyRecover: 'Récupérer dans une archive',
    legacyRecovering: 'Récupération…',
    legacySaved: 'Archive de la version web enregistrée : {pages}',
  },
  /** Rapport d'un import Notion. */
  notionReport: {
    title: 'Import depuis Notion',
    openPages: 'Ouvrir les pages importées',
    pagesCreated: { one: '{count} page créée', other: '{count} pages créées' },
    databases: { one: '{count} base ({rows})', other: '{count} bases ({rows})' },
    rows: { one: '{count} ligne', other: '{count} lignes' },
    skipped: { one: '{count} page déjà importée', other: '{count} pages déjà importées' },
    updated: { one: '{count} page mise à jour', other: '{count} pages mises à jour' },
    kept: {
      one: '{count} page gardée (modifiée dans Inkoi)',
      other: '{count} pages gardées (modifiées dans Inkoi)',
    },
    unchanged: { one: '{count} page inchangée', other: '{count} pages inchangées' },
    upToDate: 'Tout est déjà à jour : rien n’a été réécrit.',
    versionsKept:
      'La version d’avant de chaque page mise à jour est dans son historique (menu de la page › Historique des versions).',
    keptTitle: 'Gardé tel quel',
    keptHint:
      'Rien n’a été supprimé ni écrasé : ces pages et ces fichiers sont restés comme ils étaient.',
    alreadyThereUpdate:
      'Ces pages sont déjà là : elles n’ont pas été remplacées. Pour les mettre à jour, relancez l’import avec « Mettre à jour les pages déjà importées ».',
    nothing: 'Rien à importer.',
    alreadyThere:
      "Ces pages sont déjà là : elles n'ont pas été remplacées. Supprimez-les d'abord pour les importer à nouveau.",
    allConverted: 'Tout a été converti.',
    toCheck: 'À vérifier',
    toCheckHint:
      "Ces éléments n'ont pas pu être convertis tels quels. Leur contenu est gardé dans la page, en texte ou en pièce jointe.",
    more: { one: '… et {count} autre remarque.', other: '… et {count} autres remarques.' },
  },
};
