/**
 * Synchronisation entre appareils : réglages du coffre (`src/features/sync/SyncSettings.tsx`),
 * indicateur de la barre d'activité, force de la phrase secrète (`src/lib/sync.ts`) et annonces
 * de fin de synchronisation (`src/store/sync.ts`).
 */
export const sync = {
  title: 'Synchronisation',
  demo: 'Démonstration : la synchronisation est simulée, aucun dossier n’est lu ni écrit.',
  secret: {
    show: 'Afficher',
    hide: 'Masquer',
  },
  /** Force de la phrase secrète, de 0 à 4. */
  strength: {
    tooShortMin: 'Trop courte ({min} caractères au moins)',
    tooShort: 'Trop courte',
    fair: 'Moyenne',
    good: 'Bonne',
    veryGood: 'Très bonne',
    excellent: 'Excellente',
  },
  setup: {
    title: 'Synchroniser vos appareils',
    intro:
      "Inkoi dépose vos pages dans un dossier que vous synchronisez déjà. Tout est chiffré sur cet appareil avant d'y être écrit : le service de stockage ne voit que des fichiers illisibles.",
    oneDriveAlt: 'ou Google Drive pour ordinateur',
    nasAlt: 'partage réseau, Synology Drive, Syncthing…',
    folderStep: '1. Coffre et dossier',
    existingVault: 'Coffre trouvé ici : saisissez sa phrase secrète pour le rejoindre',
    newVault: 'Un nouveau coffre sera créé ici',
    noVaultYet: 'Aucun coffre ici pour le moment',
    change: 'Changer',
    folderCreate: 'Par exemple votre dossier OneDrive : un sous-dossier « Inkoi » y sera créé.',
    folderJoin: 'Le même dossier que sur votre autre appareil.',
    chooseFolder: 'Choisir un dossier…',
    passphraseStep: '2. Phrase secrète du coffre',
    joinStep: '2. Rejoindre le coffre',
    passphraseHint:
      'Une phrase de plusieurs mots est à la fois solide et facile à retenir (« grenier citron vélo tempête »).',
    passphraseMin: 'Phrase secrète ({min} caractères au moins)',
    confirmation: 'Confirmation',
    mismatch: 'Les deux saisies diffèrent.',
    warning:
      "Notez-la en lieu sûr. Elle n'est jamais enregistrée dans le dossier : sans elle, personne (ni vous) ne pourra relire le coffre.",
    localPages: 'Pages de cet appareil',
    merge: 'Fusionner',
    mergeHint: "Les pages de cet appareil s'ajoutent à celles du coffre.",
    replace: 'Reprendre le coffre',
    replaceHint:
      'Cet appareil prend les pages et les espaces du coffre ; les siens ne lui sont pas envoyés. Idéal pour partir de la copie d’un autre ordinateur.',
    replaceSafety:
      'Avant de rejoindre, Inkoi enregistre une copie de la base de cet appareil (dossier « backups » des données de l’application). Ses pages vont ensuite à la corbeille, restaurables ; ses espaces cèdent la place à ceux du coffre.',
    emptyVault:
      'Aucun appareil n’a encore publié de page dans ce coffre : vérifiez que la copie du dossier est complète avant de reprendre le coffre.',
    modeLabel: 'Créer ou rejoindre un coffre',
    modeCreate: 'Créer un coffre',
    modeCreateHint: 'Premier appareil : vos pages seront la référence des suivants.',
    modeJoin: 'Rejoindre un coffre',
    modeJoinHint: 'Un autre appareil a déjà créé le coffre : celui-ci s’y relie.',
    notYet:
      'Pas encore de coffre ici. Vérifiez que vous avez choisi le même dossier que sur l’autre appareil, ou attendez que votre outil de synchronisation (QSync, OneDrive…) ait fini de copier le dossier « Inkoi ». Aucun second coffre n’est créé.',
    recheck: 'Vérifier à nouveau',
    preparing: 'Préparation de la clé…',
    create: 'Créer le coffre et synchroniser',
    join: 'Rejoindre et synchroniser',
  },
  /** Copies en conflit laissées dans le coffre par l'outil de synchronisation (#171). */
  foreign: {
    title: {
      one: '{count} fichier étranger au coffre',
      other: '{count} fichiers étrangers au coffre',
    },
    hint: 'Sans doute des copies en conflit créées par votre outil de synchronisation (QSync, OneDrive, Syncthing…). Inkoi les ignore et ne perd rien ; vous pouvez les supprimer. S’il en revient, vérifiez les réglages de l’outil (un seul dossier synchronisé, pas de copie à la main).',
    more: { one: 'et {count} autre', other: 'et {count} autres' },
    recheck: 'Vérifier le dossier',
  },
  passphrase: 'Phrase secrète',
  deviceName: 'Nom de cet appareil',
  deviceNameHint: 'Affiché sur vos autres appareils.',
  remember: 'Mémoriser la clé sur cet appareil',
  rememberHint: 'Dans le trousseau du système : pas de phrase à ressaisir au démarrage.',
  rememberHintShort: 'Dans le trousseau du système.',
  rememberSwitch: 'Mémoriser la clé',
  unlock: {
    hint: 'Saisissez la phrase secrète pour reprendre la synchronisation.',
    action: 'Déverrouiller',
  },
  /** Titre de l'état, en tête du tableau de bord. */
  phase: {
    off: 'Désactivée',
    locked: 'Coffre verrouillé',
    idle: 'À jour',
    syncing: 'Synchronisation…',
    error: 'Synchronisation en échec',
  },
  lastSync: 'Dernière synchronisation {when}',
  firstPending: 'Première synchronisation en attente',
  syncNow: 'Synchroniser',
  /** Compteurs du dernier passage : le nombre est affiché à part, en gras. */
  stats: {
    sent: { one: 'envoyée', other: 'envoyées' },
    received: { one: 'reçue', other: 'reçues' },
    attachments: { one: 'pièce jointe', other: 'pièces jointes' },
    conflicts: { one: 'conflit', other: 'conflits' },
    newer: {
      one: 'élément écrit par une version plus récente d’Inkoi : mettez Inkoi à jour pour le recevoir',
      other:
        'éléments écrits par une version plus récente d’Inkoi : mettez Inkoi à jour pour les recevoir',
    },
    unremoved: {
      one: 'pièce jointe retirée dont la copie du coffre n’a pas pu être effacée : nouvel essai au prochain passage',
      other:
        'pièces jointes retirées dont la copie du coffre n’a pas pu être effacée : nouvel essai au prochain passage',
    },
    unhealed: {
      one: 'document dont le journal de cet appareil n’a pas pu être réparé : nouvel essai au prochain passage',
      other:
        'documents dont le journal de cet appareil n’a pas pu être réparé : nouvel essai au prochain passage',
    },
    /** Fichiers du coffre refusés à la lecture (abîmés, copie en cours), relus au passage suivant. */
    unreadable: {
      one: 'fichier illisible : relu au prochain passage',
      other: 'fichiers illisibles : relus au prochain passage',
    },
    /** Fichiers du coffre que l'outil de synchronisation n'a pas encore téléchargés ici (#659). */
    notDownloaded: {
      one: 'fichier du coffre pas encore sur cet appareil',
      other: 'fichiers du coffre pas encore sur cet appareil',
    },
  },
  /** Fichiers du coffre que l'outil de synchronisation n'a pas téléchargés ici (#659). */
  notDownloaded: {
    title: 'Le coffre n’est pas encore entièrement sur cet appareil',
    hint: 'Votre outil de synchronisation a créé ces fichiers à leur taille sans en télécharger le contenu. Rien n’est perdu : Inkoi les lira dès leur arrivée. Réglez l’outil pour garder le dossier du coffre en entier sur cet appareil (toujours conservé, pas de fichiers « à la demande »).',
  },
  devices: 'Appareils reliés',
  thisDevice: 'cet appareil',
  /** Appareil présent dans le coffre dont la fiche ne se lit pas encore ici (#659). */
  unreadDevice: {
    name: 'Appareil {id}',
    state: 'pas encore lu',
    hint: 'Présent dans le coffre ; sa fiche n’est pas encore lisible sur cet appareil.',
  },
  settings: 'Réglages',
  auto: 'Synchronisation automatique',
  autoHint: 'Au démarrage, chaque minute et peu après vos modifications.',
  vault: 'Coffre',
  encryption:
    'Chiffré de bout en bout : XChaCha20-Poly1305, clé dérivée de votre phrase par Argon2id.',
  /** Le suffixe « (version en conflit) » est écrit par le cœur Rust (`CONFLICT_SUFFIX`). */
  conflictHint:
    "Un document modifié sur deux appareils réunit les deux saisies, bloc par bloc. Les autres pages gardent leur version la plus récente ; l'autre est conservée dans une copie « (version en conflit) ».",
  disconnect: 'Déconnecter cet appareil',
  disconnectConfirm: 'Confirmer la déconnexion',
  disconnectHint:
    'Les pages restent sur cet appareil et dans le dossier ; la clé est retirée du trousseau.',
  /** Section « Coffre » : la situation où sert chaque bouton de `relocate`, et la déconnexion. */
  actions: {
    change: 'Le coffre est déjà ailleurs',
    changeHint: 'Relie cet appareil au dossier où le coffre se trouve maintenant.',
    move: 'Transporter le coffre',
    moveHint: 'Le copie dans un autre dossier, puis y relie cet appareil.',
    copy: 'Garder une copie',
    copyHint: 'Sur une clé USB, un disque… Le dossier de synchronisation ne change pas.',
    leave: 'Rejoindre un autre coffre, ou arrêter',
    leaveHint:
      'Pour en rejoindre un autre, déconnectez d’abord cet appareil, puis choisissez « Rejoindre un coffre ».',
  },
  /** Déplacer ou copier le coffre (M2.5, `RelocateVault.tsx`). */
  relocate: {
    move: 'Déplacer le coffre…',
    copy: 'Copier le coffre…',
    change: 'Changer de dossier…',
    moveTitle: 'Déplacer le coffre',
    copyTitle: 'Copier le coffre',
    changeTitle: 'Changer de dossier',
    moveIntro:
      'Le coffre est copié dans le dossier choisi, la copie est contrôlée, puis cet appareil y est relié : même coffre, même phrase secrète, rien n’est renvoyé. Si le dossier contient déjà ce coffre, il est complété depuis le dossier actuel, puis l’appareil y est relié. L’ancien dossier reste en place.',
    copyIntro:
      'Une copie contrôlée du coffre, sur une clé USB, un disque externe ou un partage réseau. Le dossier de synchronisation ne change pas.',
    copyContains:
      'La copie est chiffrée comme le coffre : elle se relit avec la phrase secrète, sur n’importe quel ordinateur, par « Rejoindre un coffre » puis « Reprendre le coffre ». Elle ne contient ni les réglages propres à cet appareil, ni les versions non nommées des pages : pour une archive complète, utilisez « Exporter toutes mes données » (Réglages › Données).',
    changeIntro:
      'Le coffre a changé de place : choisissez le dossier où il se trouve maintenant. Cet appareil y est relié sous le même nom ; il n’y renvoie que ce que ce dossier n’aurait pas.',
    noFolder: 'Aucun dossier choisi',
    choose: 'Choisir le dossier…',
    chooseAnother: 'Changer',
    state: {
      free: 'Dossier libre : le coffre y sera copié',
      sameVault:
        'Ce dossier contient déjà ce coffre : cet appareil y sera relié, et y renverra ce qui lui manquerait',
      sameVaultComplete:
        'Ce dossier contient déjà ce coffre : il sera complété depuis le dossier actuel, puis cet appareil y sera relié',
      sameVaultCopy:
        'Ce dossier contient déjà une copie de ce coffre : choisissez-en un autre, ou retirez-la d’abord',
      otherVault: 'Ce dossier contient un autre coffre : choisissez-en un autre',
      otherVaultJoin:
        'Ce dossier contient un autre coffre. Pour le rejoindre, déconnectez d’abord cet appareil, puis choisissez « Rejoindre un coffre »',
      occupied: 'Ce dossier contient déjà d’autres fichiers : choisissez un dossier vide',
      current: 'C’est déjà le dossier du coffre',
      notHere:
        'Ce coffre n’est pas dans ce dossier. Pour l’y transporter, utilisez « Déplacer le coffre… » ; si votre outil de synchronisation est en train de l’y copier, attendez qu’il ait fini',
      notYet:
        'Pas de coffre ici pour le moment : vérifiez le dossier, ou attendez que votre outil de synchronisation ait fini de le copier',
    },
    recheck: 'Vérifier à nouveau',
    passphraseHint: 'Le coffre est verrouillé sur cet appareil : saisissez sa phrase secrète.',
    startMove: 'Copier et relier cet appareil',
    startRelink: 'Relier cet appareil',
    startCopy: 'Copier le coffre',
    preparing: 'Préparation…',
    progress: '{done} sur {total} fichiers ({size})',
    progressLabel: 'Avancement de la copie',
    verifying: 'Contrôle de la copie…',
    cancel: 'Annuler',
    cancelling: 'Annulation…',
    doneMove: {
      one: 'Coffre déplacé : {count} fichier copié et contrôlé ({size}). Cet appareil synchronise maintenant dans le nouveau dossier.',
      other:
        'Coffre déplacé : {count} fichiers copiés et contrôlés ({size}). Cet appareil synchronise maintenant dans le nouveau dossier.',
    },
    doneCopy: {
      one: 'Copie contrôlée : {count} fichier ({size}).',
      other: 'Copie contrôlée : {count} fichiers ({size}).',
    },
    doneRelink: 'Cet appareil synchronise maintenant dans ce dossier.',
    carried: {
      one: '{count} fichier que ce dossier n’avait pas, ou avait en plus ancien, y a été ajouté depuis le dossier précédent et contrôlé ({size}).',
      other:
        '{count} fichiers que ce dossier n’avait pas, ou avait en plus ancien, y ont été ajoutés depuis le dossier précédent et contrôlés ({size}).',
    },
    sourceMissing: 'L’ancien dossier n’est plus accessible : rien n’a pu en être repris.',
    unreadable: {
      one: '{count} fichier de l’ancien dossier n’a pas pu être lu : il a été laissé de côté.',
      other:
        '{count} fichiers de l’ancien dossier n’ont pas pu être lus : ils ont été laissés de côté.',
    },
    /** Fichiers que l'outil de synchronisation n'a pas téléchargés ici (#662), d'un dossier ou de l'autre. */
    notDownloaded: {
      one: '{count} fichier du coffre n’est pas encore sur cet appareil : Inkoi ne l’a ni recopié ni remplacé, et le lira dès son arrivée.',
      other:
        '{count} fichiers du coffre ne sont pas encore sur cet appareil : Inkoi ne les a ni recopiés ni remplacés, et les lira dès leur arrivée.',
    },
    /** Pages dont une version, dans le nouveau dossier, n'est pas encore téléchargée (#662). */
    pendingPages: {
      one: '{count} page attend une version que ce dossier n’a pas encore fini de recevoir : elle ne sera renvoyée, s’il le faut, qu’une fois cette version arrivée.',
      other:
        '{count} pages attendent une version que ce dossier n’a pas encore fini de recevoir : elles ne seront renvoyées, s’il le faut, qu’une fois ces versions arrivées.',
    },
    refreshFailed:
      'Des pages modifiées dans l’ancien dossier n’ont pas pu être rechargées à l’écran ({error}) : rouvrez-les pour voir leur dernière version.',
    journalDamaged: {
      one: '{count} fichier du journal du nouveau dossier est abîmé : Inkoi ne le remplace pas. Ce que cet appareil en connaît y sera renvoyé au prochain passage.',
      other:
        '{count} fichiers du journal du nouveau dossier sont abîmés : Inkoi ne les remplace pas. Ce que cet appareil en connaît y sera renvoyé au prochain passage.',
    },
    journalGaps: {
      one: '{count} journal de l’ancien dossier s’arrête devant un fichier manquant : la suite n’a pas pu être lue, et l’ancien dossier ne pourra pas être supprimé tant que ce fichier ne sera pas revenu.',
      other:
        '{count} journaux de l’ancien dossier s’arrêtent devant un fichier manquant : la suite n’a pas pu être lue, et l’ancien dossier ne pourra pas être supprimé tant que ces fichiers ne seront pas revenus.',
    },
    journalNewer: {
      one: '{count} journal de l’ancien dossier contient des modifications d’une version plus récente d’Inkoi : elles n’ont pas pu être lues. Mettez Inkoi à jour.',
      other:
        '{count} journaux de l’ancien dossier contiennent des modifications d’une version plus récente d’Inkoi : elles n’ont pas pu être lues. Mettez Inkoi à jour.',
    },
    republish: {
      one: 'Ce dossier n’a pas tout ce que cet appareil avait publié : {count} page ou document y sera renvoyé au prochain passage.',
      other:
        'Ce dossier n’a pas tout ce que cet appareil avait publié : {count} pages ou documents y seront renvoyés au prochain passage.',
    },
    nothingToSend:
      'Ce dossier a déjà tout ce que cet appareil avait publié : rien n’est à renvoyer.',
    otherDevices:
      'Sur vos autres appareils, ouvrez Réglages › Synchronisation, puis « Changer de dossier… », et choisissez le nouveau dossier : ils s’y relient sous le même nom.',
  },
  /** Le coffre n’est plus dans le dossier de synchronisation (déplacé depuis un autre appareil). */
  moved: {
    title: 'Le coffre n’est plus dans ce dossier',
    hint: 'Si le lecteur est déconnecté, rebranchez-le. Si le coffre a été déplacé depuis un autre appareil, reliez celui-ci au nouveau dossier, sans créer de nouveau coffre.',
  },
  /** Ancien dossier du coffre, resté en place après un déplacement. */
  oldFolder: {
    title: 'L’ancien dossier du coffre est resté en place',
    hint: 'Gardez-le tant que vos autres appareils n’ont pas changé de dossier. Inkoi ne le supprime que s’il ne contient rien de plus que le nouveau.',
    remove: 'Supprimer l’ancien dossier',
    keep: 'Le garder',
    confirmTitle: 'Supprimer l’ancien dossier du coffre ?',
    confirmMessage:
      'Les fichiers du coffre seront supprimés définitivement de « {folder} ». Le coffre reste intact dans son nouveau dossier.',
    removed: 'Ancien dossier du coffre supprimé.',
    removedRepaired: {
      one: 'Ancien dossier du coffre supprimé. {count} pièce jointe abîmée du nouveau dossier a d’abord été réparée.',
      other:
        'Ancien dossier du coffre supprimé. {count} pièces jointes abîmées du nouveau dossier ont d’abord été réparées.',
    },
  },
  /** Indicateur de la barre d'activité (`SyncIndicator`). */
  indicator: {
    syncing: 'Synchronisation en cours…',
    locked: 'Coffre verrouillé : cliquez pour le déverrouiller',
    error: 'Synchronisation en échec : {error}',
    synced: 'Synchronisé {when}',
    notDownloaded: {
      one: 'Synchronisé {when} ; {count} fichier du coffre n’est pas encore sur cet appareil',
      other: 'Synchronisé {when} ; {count} fichiers du coffre ne sont pas encore sur cet appareil',
    },
  },
  /** Annonces de fin de synchronisation (`src/store/sync.ts`). */
  toast: {
    untitled: 'Sans titre',
    conflictCopy:
      "« {title} » a été modifiée sur deux appareils : la version la plus récente est gardée, l'autre est dans une copie.",
    conflict:
      '« {title} » a été modifiée sur deux appareils : la version la plus récente est gardée.',
    viewCopy: 'Voir la copie',
    sent: { one: '{count} page envoyée', other: '{count} pages envoyées' },
    received: { one: '{count} page reçue', other: '{count} pages reçues' },
    deleted: { one: '{count} page supprimée', other: '{count} pages supprimées' },
    done: 'Synchronisé : {parts}.',
    upToDate: 'Déjà à jour.',
    /** Coffre passé au format 2 (#102). */
    migrated:
      'Coffre mis à jour : les documents modifiés sur plusieurs appareils se fusionnent désormais bloc par bloc. Mettez Inkoi à jour sur vos autres appareils pour continuer à les synchroniser.',
    /** Pages touchées par #635, réparées une fois (#638). */
    repaired: {
      one: '{count} page réparée : des modifications que l’éditeur ne montrait plus sont revenues. Une version d’avant la réparation est gardée.',
      other:
        '{count} pages réparées : des modifications que l’éditeur ne montrait plus sont revenues. Une version d’avant chaque réparation est gardée.',
    },
    /** Pages touchées par #635 que la réparation laisse telles quelles (#638). */
    leftAside: {
      one: '{count} page n’a pas pu être réparée sans risque : elle est laissée telle quelle.',
      other:
        '{count} pages n’ont pas pu être réparées sans risque : elles sont laissées telles quelles.',
    },
  },
};
