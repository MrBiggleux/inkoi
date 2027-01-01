/** Import d'une sauvegarde Goodnotes (#559) : Réglages › Imports, fenêtre d'import et bilan. */
export const goodnotes = {
  hint: 'Votre sauvegarde Goodnotes entière : dossiers, carnets et pages avec leur fond, à annoter au stylet. Les tracés, textes et images viendront dans une prochaine version.',
  howTo:
    'Dans Goodnotes : Réglages › Sauvegarde, puis exportez une sauvegarde (un fichier ZIP). Choisissez-la ici. Tout arrive dans un dossier daté, rien n’est remplacé ; un second import ne crée pas de doublon. Pour un cahier seul, exporté en PDF (Partager › Exporter › PDF), choisissez plutôt des PDF : chaque page arrive en fond, annotations comprises, aplaties.',
  chooseBackup: 'Choisir une sauvegarde',
  choosePdf: 'Choisir des PDF exportés',
  folderTitle: 'Importé de Goodnotes — {date}',
  untitled: 'Sans titre',
  reimport: {
    update: 'Mettre à jour les carnets déjà importés',
    updateHint:
      'Les pages ajoutées dans Goodnotes arrivent à leur place ; une page que vous n’avez pas touchée dans Inkoi prend son nouveau fond. Une page annotée, ou supprimée, dans Inkoi est laissée telle quelle ; la version d’avant du carnet est gardée dans l’historique.',
    replace: 'Remplacer aussi les pages modifiées dans Inkoi',
    replaceHint:
      'Leur fond et leur taille reprennent ceux de Goodnotes, vos tracés restent ; les pages supprimées dans Inkoi reviennent, et un carnet supprimé est recréé.',
  },
  dialog: {
    title: 'Importer une sauvegarde Goodnotes',
    reading: 'Lecture de la sauvegarde…',
    notebooks: { one: '{count} carnet', other: '{count} carnets' },
    folders: { one: '{count} dossier', other: '{count} dossiers' },
    taken:
      'Repris : les dossiers et leur icône, les carnets, leurs pages dans l’ordre, à la taille de leur fond PDF.',
    notYet:
      'Pas encore repris : tracés, zones de texte et images. Le bilan les compte ; une prochaine version les ajoutera aux carnets déjà importés, sans les recréer.',
    import: 'Importer',
    cancel: 'Interrompre',
    cancelling: 'Interruption…',
    preparing: 'Ouverture de la sauvegarde…',
    progress: 'Carnet {notebook} sur {notebooks} : {title}',
    pages: 'Page {done} sur {total}',
    runningHint:
      'Vous pouvez continuer à travailler pendant l’import. Interrompu, il garde les carnets déjà arrivés, complets, et liste les autres.',
  },
  report: {
    title: 'Import depuis Goodnotes',
    notebooks: { one: '{count} carnet créé', other: '{count} carnets créés' },
    pages: { one: '{count} page', other: '{count} pages' },
    folders: { one: '{count} dossier', other: '{count} dossiers' },
    attachments: { one: '{count} fond PDF', other: '{count} fonds PDF' },
    reused: { one: '{count} fond déjà présent', other: '{count} fonds déjà présents' },
    skipped: { one: '{count} carnet déjà là', other: '{count} carnets déjà là' },
    updated: { one: '{count} carnet mis à jour', other: '{count} carnets mis à jour' },
    kept: { one: '{count} carnet gardé tel quel', other: '{count} carnets gardés tels quels' },
    unchanged: { one: '{count} carnet déjà à jour', other: '{count} carnets déjà à jour' },
    nothing: 'Aucun carnet n’a été créé.',
    versionsKept: 'Chaque carnet mis à jour garde sa version d’avant (Versions de la page).',
    cancelled: {
      one: 'Import interrompu : {count} carnet n’a pas été traité. Relancez l’import pour le reprendre : les carnets déjà arrivés ne sont pas recréés.',
      other:
        'Import interrompu : {count} carnets n’ont pas été traités. Relancez l’import pour les reprendre : les carnets déjà arrivés ne sont pas recréés.',
    },
    diskFull:
      'Import arrêté : le disque est plein. Les carnets arrivés sont complets ; libérez de la place et relancez l’import pour les autres.',
    linesTitle: 'Carnets',
    status: {
      created: 'créé',
      alreadyThere: 'déjà importé, laissé tel quel',
      inTrash: 'à la corbeille, laissé là',
      deletedInInkoi: 'supprimé dans Inkoi, pas recréé',
      updated: 'mis à jour',
      unchanged: 'déjà à jour',
      kept: 'gardé tel quel',
      failed: 'pas importé',
    },
    failedBecause: 'pas importé : {reason}',
    pagesAdded: { one: '{count} page ajoutée', other: '{count} pages ajoutées' },
    pagesUpdated: { one: '{count} page mise à jour', other: '{count} pages mises à jour' },
    pagesKept: {
      one: '{count} page modifiée dans Inkoi, gardée',
      other: '{count} pages modifiées dans Inkoi, gardées',
    },
    pagesDeleted: {
      one: '{count} page supprimée dans Inkoi, pas remise',
      other: '{count} pages supprimées dans Inkoi, pas remises',
    },
    pagesMissing: {
      one: '{count} page absente de la sauvegarde, gardée',
      other: '{count} pages absentes de la sauvegarde, gardées',
    },
    pagesUnknown: {
      one: '{count} page de Goodnotes pas ajoutée (carnet importé sur un autre appareil : « Remplacer aussi les pages modifiées dans Inkoi » l’ajoute)',
      other:
        '{count} pages de Goodnotes pas ajoutées (carnet importé sur un autre appareil : « Remplacer aussi les pages modifiées dans Inkoi » les ajoute)',
    },
    backgroundsMissing: {
      one: '{count} page sans son fond',
      other: '{count} pages sans leur fond',
    },
    notTakenTitle: 'Pas encore repris',
    notTakenHint:
      'Ces éléments restent dans Goodnotes et dans votre sauvegarde. Une prochaine version les ajoutera aux carnets déjà importés, sans les recréer.',
    strokes: { one: '{count} tracé', other: '{count} tracés' },
    texts: { one: '{count} zone de texte', other: '{count} zones de texte' },
    images: { one: '{count} image', other: '{count} images' },
    unknown: { one: '{count} élément inconnu', other: '{count} éléments inconnus' },
    unreadablePages: {
      one: '{count} page aux éléments illisibles',
      other: '{count} pages aux éléments illisibles',
    },
    issuesTitle: 'À vérifier',
    remainingTitle: 'Pas traités',
    openPages: 'Ouvrir les carnets importés',
    errors: {
      zip: 'fichier abîmé ou qui n’est pas un carnet',
      missingEntry: 'carnet incomplet',
      unsupportedVersion:
        'carnet d’une version de Goodnotes que cette version d’Inkoi ne sait pas lire',
      truncated: 'carnet tronqué',
      malformed: 'carnet illisible',
      tooLarge: 'carnet trop volumineux',
      unsupported: 'format de carnet pas encore pris en charge',
      io: 'erreur de lecture ou d’écriture',
      diskFull: 'disque plein',
      database: 'écriture refusée par la base',
    },
    issues: {
      suspiciousPath: 'Chemins ramenés à un chemin simple',
      emptyFolder: 'Dossiers vides, pas créés',
      metaUnreadable: 'Icônes des dossiers illisibles : icône par défaut',
      duplicateNotebook: 'Carnets en double dans Goodnotes, importés tous les deux',
      folderIconUnknown: 'Icônes de dossier inconnues : icône par défaut',
      backgroundMissing: 'Pages sans fond (PDF absent ou illisible)',
    },
  },
};
