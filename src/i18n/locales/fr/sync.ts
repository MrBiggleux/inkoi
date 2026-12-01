/**
 * Synchronisation entre appareils : réglages du coffre (`src/features/sync/SyncSettings.tsx`),
 * indicateur de la barre d'activité, force de la phrase secrète (`src/lib/sync.ts`) et annonces
 * de fin de synchronisation (`src/store/sync.ts`).
 */
export const sync = {
  title: 'Synchronisation',
  unavailable:
    "La synchronisation entre appareils passe par un dossier de votre ordinateur (OneDrive, Google Drive, NAS…) : elle est disponible dans l'application de bureau.",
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
    folderStep: '1. Dossier',
    existingVault: 'Coffre existant : saisissez sa phrase secrète',
    newVault: 'Un nouveau coffre sera créé ici',
    noVaultYet: 'Aucun coffre ici pour le moment',
    change: 'Changer',
    folderHint:
      'Sur le premier appareil, choisissez par exemple votre dossier OneDrive : un sous-dossier « Inkoi » y sera créé. Sur les suivants, choisissez le même dossier.',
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
    modeLabel: 'Ce dossier',
    modeCreate: 'Créer un coffre',
    modeCreateHint: 'Premier appareil : vos pages seront la référence des suivants.',
    modeJoin: 'Rejoindre un coffre',
    modeJoinHint: 'Un autre appareil a déjà créé le coffre dans ce dossier.',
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
    unavailable: 'Indisponible',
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
  },
  devices: 'Appareils reliés',
  thisDevice: 'cet appareil',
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
  /** Indicateur de la barre d'activité (`SyncIndicator`). */
  indicator: {
    syncing: 'Synchronisation en cours…',
    locked: 'Coffre verrouillé : cliquez pour le déverrouiller',
    error: 'Synchronisation en échec : {error}',
    synced: 'Synchronisé {when}',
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
  },
};
