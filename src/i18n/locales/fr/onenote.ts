/** Connecteur OneNote (#299) : connexion Microsoft et import des sections. */
export const onenote = {
  settings: {
    guideRegister:
      'Inscrivez une application dans Microsoft Entra (portail Azure › Inscriptions d’applications › Nouvelle inscription), pour les comptes de tout annuaire et les comptes Microsoft personnels.',
    guideRedirect:
      'Plateforme « Applications mobiles et de bureau », URI de redirection http://localhost (Inkoi répond sur 127.0.0.1, port libre).',
    guidePermissions:
      'Autorisations d’API déléguées de Microsoft Graph : Notes.Read et User.Read, en lecture seule. Aucun secret client n’est nécessaire.',
    guideCopy: 'Copiez son « ID d’application (client) » ci-dessous.',
    openPortal: 'Ouvrir le portail',
    clientId: 'ID d’application (client)',
    save: 'Enregistrer',
    saved: 'Identifiant enregistré.',
    connect: 'Se connecter à Microsoft',
    connecting: 'Connexion en cours dans le navigateur…',
    cancel: 'Annuler',
    connected: 'Compte Microsoft connecté.',
    connectedAs: 'Connecté : {account}',
    connectedAccount: 'compte Microsoft',
    disconnect: 'Se déconnecter',
    disconnectTitle: 'Se déconnecter de OneNote ?',
    disconnectMessage:
      'Inkoi oublie le compte (le jeton quitte le trousseau). Les pages déjà importées restent. Pour retirer aussi l’accès chez Microsoft : compte Microsoft › Confidentialité › Applications et services.',
    choose: 'Choisir les sections à importer',
  },
  import: {
    title: 'Importer de OneNote',
    loading: 'Lecture de vos carnets…',
    chooseHint:
      'Cochez les sections à importer. Un carnet ou un groupe de sections coche toutes ses sections. Une page déjà importée est laissée telle quelle.',
    treeLabel: 'Carnets OneNote',
    empty: 'Aucun carnet trouvé dans ce compte.',
    selected: { one: '{count} section choisie', other: '{count} sections choisies' },
    import: 'Importer',
    cancel: 'Interrompre',
    cancelling: 'Interruption…',
    preparing: 'Préparation…',
    progress: '{done}, {pending} en attente — {title}',
    pagesRead: { one: '{count} page lue', other: '{count} pages lues' },
    rateHint:
      'Microsoft limite le débit : un grand carnet prend quelques minutes. Images et pièces jointes sont téléchargées au fil de la lecture. Rien n’est écrit avant la fin.',
    untitled: 'Sans titre',
    expand: 'Déplier',
    collapse: 'Replier',
    notebook: 'Carnet',
    sectionGroup: 'Groupe de sections',
    section: 'Section',
  },
  folderTitle: 'Importé de OneNote — {date}',
};
