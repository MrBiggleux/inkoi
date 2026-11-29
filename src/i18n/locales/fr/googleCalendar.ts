/**
 * Connecteur Google Agenda : réglages (`GoogleCalendarSettings`), guide de l'identifiant client,
 * adresses iCal, synchronisation, et libellés des évènements (`src/features/googleCalendar/`).
 */
export const googleCalendar = {
  /** Guide pas à pas : chaque étape est découpée autour de ses liens. */
  guide: {
    summary: 'Créer votre identifiant client Google (une fois, environ 5 minutes)',
    intro:
      'Inkoi ne passe par aucun serveur : il se connecte à Google avec un identifiant qui vous appartient, créé dans votre propre projet Google Cloud (gratuit).',
    projectLink: 'Créez un projet',
    projectAfter: ' dans la console Google Cloud (nom libre, par exemple « Inkoi »).',
    apiBefore: 'Dans ce projet, ',
    apiLink: "activez l'API Google Calendar",
    apiAfter: '.',
    consentLink: "Configurez l'écran de consentement",
    consentMiddle:
      " : type d'utilisateurs « Externe », votre adresse comme adresse d'assistance. Puis, dans ",
    audienceLink: 'Audience',
    audienceAfter:
      ', ajoutez parmi les utilisateurs test l’adresse de chaque compte Google à connecter.',
    clientLink: 'Créez un client OAuth',
    clientMiddle: ' de type ',
    clientType: 'Application de bureau',
    clientAfter: '.',
    copy: "Copiez l'identifiant client et le code secret du client ci-dessous.",
    testing:
      "Tant que l'application reste « En test », seuls les comptes ajoutés aux utilisateurs test peuvent se connecter, et Google demande de se reconnecter tous les 7 jours. Pour l'éviter, publiez-la (Audience → « Publier l'application ») : Google affichera alors « Application non validée » à la connexion ; c'est votre propre projet, vous pouvez continuer (« Paramètres avancés »). Seule la lecture des agendas est demandée.",
  },
  account: {
    title: 'Comptes Google',
    connected: '{account} est connecté à Google Agenda',
    disconnectTitle: 'Déconnecter {account} ?',
    disconnectMessage:
      'L’accès de ce compte est révoqué chez Google, et les évènements de ses agendas gardés pour la lecture hors ligne sont effacés. Les autres comptes et les adresses iCal restent.',
    disconnect: 'Déconnecter',
    disconnectLabel: 'Déconnecter {account}',
    disconnectMessageNoToken:
      'Ce compte est oublié, et les évènements de ses agendas gardés pour la lecture hors ligne sont effacés. Les autres comptes et les adresses iCal restent.',
    notRevoked:
      'Compte oublié, mais Google n’a pas pu être joint : retirez l’accès dans votre compte Google (Sécurité → Applications tierces).',
    notRevokedNoToken:
      'Compte oublié, mais son jeton n’a pas pu être lu dans le trousseau : l’accès n’a pas été révoqué. S’il existe encore, retirez-le dans votre compte Google (Sécurité → Applications tierces).',
    connectedAccount: 'Compte connecté',
    readOnly: 'Lecture seule des agendas · jeton gardé dans le trousseau du système',
    reconnectTag: 'À reconnecter',
    reconnectHint:
      'Accès retiré ou expiré chez Google. Ses agendas cochés sont gardés ; les autres comptes continuent.',
    unreadableHint:
      'Jeton illisible dans le trousseau du système. Relancez Inkoi une fois le trousseau accessible, ou reconnectez ce compte. Ses agendas cochés sont gardés.',
    reconnect: 'Reconnecter',
    reconnectLabel: 'Reconnecter {account}',
    reconnectNotice:
      'Google Agenda : {account} est à reconnecter (Réglages → Connecteurs). Les autres comptes continuent.',
    calendars: 'Agendas de {account}',
    reload: 'Relire la liste des agendas',
    reloadLabel: 'Relire la liste des agendas de {account}',
    primary: 'principal',
    alsoIn: 'aussi dans {account}',
    add: 'Ajouter un compte',
    testUsersBefore:
      'Accès refusé par Google ? Si votre projet est « En test », ajoutez ce compte dans ',
    testUsersAfter: ' → utilisateurs test.',
    clientId: 'Identifiant client',
    clientSecret: 'Code secret du client',
    secretSaved: 'Enregistré — laisser vide pour le garder',
    secretHint:
      'Rangés dans le trousseau du système, jamais dans un fichier. Google demande le code secret même aux applications de bureau ; la connexion est en plus protégée par PKCE.',
    waiting: 'Terminez la connexion dans votre navigateur…',
    saveClientFirst: 'Enregistrez d’abord l’identifiant client',
    connect: 'Se connecter à Google',
  },
  feeds: {
    title: 'Sans compte : adresse iCal secrète',
    hint: 'Dans Google Agenda : Paramètres → choisissez l’agenda → « Intégrer l’agenda » → « Adresse secrète au format iCal ». Lecture seule ; l’adresse est gardée dans le trousseau, comme un mot de passe.',
    removeTitle: 'Retirer l’agenda {name} ?',
    removeMessage: 'Ses évènements disparaissent du calendrier et des rappels.',
    remove: 'Retirer',
    removeLabel: 'Retirer {name}',
    secretAddress: 'Adresse iCal secrète · calendar.google.com',
    url: 'Adresse secrète au format iCal',
    name: 'Nom affiché',
    namePlaceholder: 'Agenda de la famille',
    add: 'Ajouter une adresse iCal',
  },
  watch: {
    title: 'Synchronisation',
    background: 'Synchroniser en arrière-plan',
    backgroundHint:
      'Une requête par agenda, seulement pour les changements. Suspendu hors ligne et quand la fenêtre est cachée ; les évènements restent lisibles hors ligne.',
    backgroundLabel: 'Synchroniser Google Agenda en arrière-plan',
    frequencyLabel: 'Fréquence de synchronisation',
    reminders: 'Rappels des évènements',
    remindersHint:
      'Les rappels « notification » de chaque évènement (sinon ceux de l’agenda), une seule fois, application ouverte.',
    remindersLabel: 'Rappels des évènements Google Agenda',
    agenda: 'Dans le panneau Tâches et rappels',
    agendaHint: 'Évènements du jour et des 7 prochains jours, à côté des tâches.',
    agendaLabel: 'Évènements Google Agenda dans le panneau Tâches et rappels',
    lastSync: 'Dernière synchronisation {when}',
    notSynced: 'Pas encore synchronisé.',
    syncNow: 'Synchroniser maintenant',
  },
  /** Horaires d'un évènement (calendrier, panneau) et moment d'un rappel (notification). */
  event: {
    until: "Jusqu'au {day}",
    allDay: 'Toute la journée',
    untilTime: "Jusqu'à {time}",
    today: "aujourd'hui",
    now: 'maintenant',
    inMinutes: { one: 'dans {count} minute', other: 'dans {count} minutes' },
    at: 'à {time}',
    dayAt: '{day} à {time}',
  },
  buckets: {
    today: "Aujourd'hui",
    tomorrow: 'Demain',
    week: 'Dans les 7 jours',
  },
};
