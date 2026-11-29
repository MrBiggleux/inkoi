/** Connecteur Craft (#326) : réglages (`CraftSettings`) et fenêtre d'import (`CraftImportDialog`). */
export const craft = {
  settings: {
    guideCreate:
      'Dans Craft, ouvrez « Connexions » dans la barre latérale, cliquez sur « Ajoutez votre première connexion API » et choisissez l’espace, ou les documents, à importer.',
    guideCopy: 'Copiez l’adresse de l’API Craft Connect que Craft affiche et collez-la ci-dessous.',
    guideToken:
      'Si la connexion est protégée par un jeton, collez-le aussi. Adresse et jeton restent dans le trousseau du système.',
    link: 'Adresse de l’API Craft Connect',
    replaceLink: 'Remplacer l’adresse de l’API Craft Connect',
    linkSaved: 'Adresse enregistrée (masquée)',
    token: 'Jeton (facultatif)',
    replaceToken: 'Remplacer le jeton',
    tokenSaved: 'Jeton enregistré (masqué)',
    optional: 'Seulement si la connexion en demande un',
    save: 'Enregistrer et tester',
    savedHint:
      'Connexion enregistrée dans le trousseau du système. Inkoi ne fait que lire : rien n’est modifié dans Craft.',
    choose: 'Choisir les documents à importer',
    test: 'Tester la connexion',
    testOk: {
      one: 'Connexion à Craft réussie : {count} document',
      other: 'Connexion à Craft réussie : {count} documents',
    },
    removeToken: 'Retirer le jeton',
    forgetConnection: 'Oublier la connexion',
    forgetTitle: 'Oublier la connexion Craft ?',
    forgetMessage:
      'L’adresse de l’API Craft Connect et le jeton sont retirés du trousseau. Les pages déjà importées restent dans Inkoi.',
    forget: 'Oublier',
  },
  import: {
    title: 'Importer depuis Craft',
    reportTitle: 'Import depuis Craft',
    loading: 'Lecture des documents de l’espace…',
    chooseHint:
      'Cochez les documents à importer : leurs sous-pages suivent. Un document déjà importé n’est réécrit que si vous demandez sa mise à jour.',
    filter: 'Filtrer les documents',
    listLabel: 'Documents de l’espace Craft',
    empty: 'Aucun document dans cette connexion.',
    untitled: 'Sans titre',
    alreadyImported: 'Déjà importé',
    selected: { one: '{count} document choisi', other: '{count} documents choisis' },
    import: 'Importer',
    cancel: 'Interrompre',
    cancelling: 'Interruption…',
    preparing: 'Conversion et écriture des pages…',
    progress: 'Document {done} sur {total} : {title}',
    rateHint:
      'Craft limite le nombre de requêtes : un document toutes les 0,65 seconde environ. Interrompu, l’import n’écrit rien.',
  },
};
