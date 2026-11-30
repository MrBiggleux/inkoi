/**
 * Connecteur Notion : réglages (`NotionSettings`), fenêtre d'import (`NotionImportDialog`),
 * remarques du rapport et dossier des pages importées (`src/lib/notionImport.ts`).
 */
export const notion = {
  settings: {
    connected: 'Connecté à Notion',
    workspace: ' : {workspace}',
    user: ' ({name})',
    testOk: 'Connexion réussie',
    forgetTitle: 'Oublier le jeton Notion ?',
    forgetMessage: 'Il est retiré du trousseau du système. Les pages déjà importées restent.',
    forget: 'Oublier',
    guideCreateBefore: 'Créez une intégration ',
    guideCreateInternal: 'interne',
    guideCreateAfter:
      ' sur la page des intégrations de Notion, avec la seule capacité « Lire le contenu ».',
    openIntegrations: 'Ouvrir la page des intégrations',
    guideCopy: "Copiez son « secret d'intégration interne » et collez-le ci-dessous.",
    guideShare:
      "Dans Notion, sur chaque page ou base à importer : menu ⋯ › Connexions › ajoutez l'intégration. Ses sous-pages suivent.",
    replaceToken: 'Remplacer le jeton',
    secret: "Secret d'intégration",
    tokenSaved: 'Jeton enregistré au trousseau',
    save: 'Enregistrer',
    savedHint:
      "Jeton rangé dans le trousseau du système ; il n'est jamais réaffiché. Lecture seule : rien n'est envoyé vers Notion.",
    choose: 'Choisir les pages à importer…',
    test: 'Tester la connexion',
    forgetToken: 'Oublier le jeton',
  },
  import: {
    title: 'Importer depuis Notion',
    updateTitle: {
      one: 'Mettre à jour {count} page déjà importée ?',
      other: 'Mettre à jour {count} pages déjà importées ?',
    },
    quoted: '« {title} »',
    updateMessage: {
      one: '{titles} : son titre et son contenu seront remplacés par la version actuelle de Notion. Sinon, elle reste telle quelle.',
      other:
        '{titles} : leur titre et leur contenu seront remplacés par la version actuelle de Notion. Sinon, elles restent telles quelles.',
    },
    update: 'Mettre à jour',
    keep: { one: 'La garder telle quelle', other: 'Les garder telles quelles' },
    cancelling: 'Annulation…',
    cancel: 'Annuler l’import',
    selected: { one: '{count} élément choisi', other: '{count} éléments choisis' },
    import: 'Importer',
    loading: 'Lecture des pages partagées…',
    progress: '{done}, {pending} en attente — {title}',
    pagesRead: { one: '{count} page lue', other: '{count} pages lues' },
    preparing: 'Préparation…',
    rateHint:
      "Notion limite le débit à 3 requêtes par seconde : un grand espace prend quelques minutes. Les fichiers sont téléchargés au fil de la lecture. Rien n'est écrit avant la fin, et l'annulation n'en laisse aucune trace.",
    chooseHint:
      "Cochez des pages ou des bases : leurs sous-pages et leurs bases suivent. Seules les pages partagées avec l'intégration apparaissent ici.",
    filter: 'Filtrer par titre',
    empty:
      "Aucune page partagée : dans Notion, ajoutez l'intégration aux pages voulues (⋯ › Connexions).",
    treeLabel: 'Pages Notion partagées',
    truncated: 'Plus de {count} éléments : filtrez pour trouver les autres.',
    collapse: 'Replier',
    expand: 'Déplier',
    untitled: 'Sans titre',
    alreadyImported: 'Déjà importée',
  },
  /** Dossier qui reçoit les pages importées. */
  folderTitle: 'Importé de Notion — {date}',
  /** Remarques du rapport d'import, par code. */
  issues: {
    htmlKept: 'HTML gardé en texte brut',
    unresolvedLink: 'Lien vers une page ou un fichier absent de l’export (texte gardé)',
    missingFile: 'Image ou fichier introuvable dans l’export',
    imageAsAttachment: 'Image gardée en fichier joint, sans bloc image',
    remoteImage:
      'Image distante non enregistrée : le bloc garde son adresse, qui peut ne plus répondre (lien temporaire, accès réservé)',
    metadataKept:
      "Image gardée avec ses métadonnées (position, appareil, auteur) : elles n'ont pas pu être retirées sans risque",
    metaNotApplied:
      'Étiquettes ou épingle non reprises pour cette page : la page, elle, est importée',
    unreadableText: 'Texte mal encodé : caractères illisibles remplacés',
    invalidCsv: 'Base illisible, gardée telle quelle dans un document',
    orphanFile: 'Fichier cité par aucune page, ajouté en pièce jointe',
    tooLarge: 'Fichier texte trop gros, gardé en pièce jointe',
    unsupportedBlock: 'Bloc Notion sans équivalent : texte gardé',
    viewPartial: 'Vue de base reprise en partie (filtre « ou », date relative) ou sans équivalent',
    keptModified: 'Page modifiée dans Inkoi : gardée telle quelle',
    missingInSource: 'Sous-page absente de la source : gardée dans Inkoi',
    attachmentDropped:
      'Pièce jointe que la page ne cite plus : le fichier reste, avec la version d’avant',
    rowAsPage:
      'Ligne d’une base déjà importée, ajoutée ou remplie depuis : son contenu est gardé dans une page sous la base',
    rowAmbiguous:
      'Lignes de même titre que rien ne départage : leurs contenus ont été attribués dans l’ordre des fichiers',
  },
};
