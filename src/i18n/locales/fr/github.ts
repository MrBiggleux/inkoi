/** Connecteur GitHub (C3.1) : réglages des comptes (`GitHubSettings`), connexion par code. */
export const github = {
  settings: {
    server: 'Serveur',
    serverHint: 'github.com, ou l’adresse de votre GitHub Enterprise Server',
    auth: {
      pat: 'Jeton d’accès personnel',
      oauth: 'Connexion GitHub',
      none: 'Dépôts publics seulement',
    },
    authHint: {
      pat: 'Classique (ghp_…) ou à granularité fine (github_pat_…)',
      oauth: 'Jeton obtenu par la connexion par code',
      none: 'Lecture anonyme, sans jeton',
    },
    tokenHint:
      'Le jeton est rangé dans le trousseau du système, jamais dans la base ni dans un fichier.',
    oauthHint: 'Le jeton de la connexion GitHub reste dans le trousseau du système.',
    anonymousHint:
      'Dépôts publics en lecture seule, limités à 60 requêtes par heure ; ni projets ni écriture.',
    createToken: 'Créer un jeton (portées pré-remplies)',
    namePlaceholder: 'Perso, Travail…',
    addAccount: 'Ajouter un compte',
    removeTitle: 'Retirer le compte {name} ?',
    removeMessage:
      'Son jeton est effacé du trousseau du système. Vous pourrez le reconnecter plus tard.',
    connectedAs: 'Connecté en tant que @{login}',
    anonymous: 'Lecture anonyme',
    rateLimit: '{remaining} requêtes restantes sur {limit}',
    kinds: {
      classic: 'jeton classique',
      fineGrained: 'jeton à granularité fine',
      oauth: 'connexion GitHub',
      app: 'jeton d’application',
      unknown: 'jeton',
    },
    missingScopes:
      'Portées manquantes : {scopes}. Les fonctions qui en ont besoin seront refusées par GitHub.',
    unknownScopes:
      'Jeton à granularité fine : GitHub ne dit pas ses droits. Accordez Contents et Metadata en lecture, Issues et Pull requests en écriture, et Projects pour les tableaux.',
    newToken: 'Créer un jeton complet',
    orToken: 'ou avec un jeton d’accès personnel :',
    device: {
      start: 'Se connecter avec GitHub',
      reconnect: 'Reconnecter',
      hint: 'Sans copier de jeton : un code à entrer sur la page de GitHub.',
      code: 'Code à entrer sur GitHub',
      copyAndOpen: 'Copier le code et ouvrir GitHub',
      waiting: 'En attente de votre autorisation…',
      expires: 'Le code est valable {minutes} min.',
      done: 'Compte GitHub connecté : @{login}',
    },
  },

  /** Modifications faites hors ligne (C3.2) : `GitHubOutbox`. */
  outbox: {
    title: 'Modifications hors ligne',
    hint: 'Faites sans réseau, elles partent d’elles-mêmes à son retour. Si quelqu’un a changé les mêmes champs sur GitHub entre-temps, GitHub garde sa version et la vôtre vous est proposée de nouveau.',
    send: 'Envoyer maintenant',
    sending: 'Envoi…',
    needsReview: {
      one: 'Une modification GitHub faite hors ligne attend votre choix (Réglages › Connecteurs › GitHub).',
      other:
        '{count} modifications GitHub faites hors ligne attendent votre choix (Réglages › Connecteurs › GitHub).',
    },
    stillOffline: 'Toujours pas de réseau : les modifications restent en attente.',
    report: 'Envoyées : {sent} · en conflit : {conflicts} · en échec : {failed}',
    status: {
      pending: 'En attente du réseau',
      conflict: 'Changée aussi sur GitHub',
      failed: 'Refusée par GitHub',
    },
    actions: {
      create_issue: 'Nouvelle issue',
      update_issue: 'Modification de',
      comment_issue: 'Commentaire sur',
      move_project_item: 'Déplacement dans le tableau',
      add_to_project: 'Ajout au tableau',
      other: 'Modification',
    },
    fields: {
      title: 'titre',
      body: 'description',
      state: 'état',
      labels: 'étiquettes',
      assignees: 'personnes assignées',
    },
    onGitHub: 'Sur GitHub :',
    yours: 'La vôtre :',
    force: 'Appliquer quand même',
    retry: 'Réessayer',
    comment: 'Publier en commentaire',
    discard: 'Abandonner',
    discardTitle: 'Abandonner cette modification ?',
    discardMessage: 'Elle ne sera pas envoyée à GitHub et ne pourra pas être récupérée.',
    commentIntro:
      'Modification faite hors ligne dans Inkoi, non appliquée (changée entre-temps sur GitHub) :',
    commentField: '**{field}** : {value}',
    commented: 'Votre version est publiée en commentaire.',
  },
};
