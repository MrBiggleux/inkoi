/**
 * Connecteur Confluence : réglages des sites (`ConfluenceSettings`), pages suivies, blocs
 * « page Confluence » et « Pages Confluence » (`src/features/confluence/`).
 */
export const confluence = {
  settings: {
    cloudHint: 'Le même jeton que pour Jira Cloud',
    publicHint: 'Lecture des espaces publics seulement',
    bearerHint: 'Recommandé (Confluence 7.9 et suivants)',
    addressPlaceholder: 'https://equipe.atlassian.net ou https://wiki.entreprise.fr',
    cloud: 'Confluence Cloud',
    serverHint: 'Confluence Server ou Data Center de votre entreprise',
    borrowedFrom: 'Repris du site Jira « {name} »',
    borrow: 'Reprendre le jeton du site Jira',
    borrowHint:
      'Reprendre le jeton du site Jira « {name} » : même adresse, même compte Atlassian. Il passe d’un trousseau à l’autre sans être affiché.',
    anonymousHint:
      'Lecture anonyme : seuls les espaces publics sont visibles, sans favoris ni pages suivies.',
    cloudTokenHint:
      "Le jeton d'API d'Atlassian sert à la fois pour Jira et Confluence ; il reste dans le trousseau du système.",
    bearerTokenHint: "Dans Confluence : avatar → Paramètres → Jetons d'accès personnels.",
    passwordHint: "Préférez un jeton d'accès personnel si votre version de Confluence le permet.",
    namePlaceholder: "Wiki de l'équipe",
    connectedAs: 'Connecté en tant que {user}',
    anonymous: 'Lecture anonyme',
    removeMessage: 'Les pages déjà insérées restent affichées.',
    addSite: 'Ajouter un site Confluence',
    fromJiraTitle: 'Même adresse que le site Jira : {url}',
    fromJira: 'Reprendre « {name} » de Jira',
  },
  watch: {
    title: 'Pages suivies',
    listLabel: 'Pages Confluence suivies',
    version: ' · version {version}',
    remote: 'suivie aussi dans Confluence',
    openPage: 'Ouvrir {title} dans Confluence',
    unfollow: 'Ne plus suivre',
    empty:
      'Aucune page suivie : choisissez « Suivre cette page » dans le menu d’une carte ou d’une liste Confluence (clic droit ou touche Menu).',
    poll: 'Vérifier les pages suivies en arrière-plan',
    pollHint:
      'Une seule requête pour toutes les pages suivies d’un site. Suspendu hors ligne et quand la fenêtre est cachée.',
    frequencyLabel: 'Fréquence de vérification des pages suivies',
    notify: 'Notifier les modifications',
    notifyHint:
      'Notification du système quand quelqu’un d’autre modifie une page suivie ; vos propres modifications sont ignorées.',
  },
  follow: {
    follow: 'Suivre cette page',
    followed: 'Vous suivez « {title} »',
    followRemote: 'Suivre aussi dans Confluence…',
    followedRemote: 'Vous suivez « {title} » dans Notylus et Confluence',
  },
  /** Accès indisponible : « pour afficher {what} ». */
  unavailable: {
    desktopOnly: "Les pages Confluence s'affichent dans l'application de bureau et mobile.",
    page: 'cette page',
    list: 'cette liste',
  },
  page: {
    fallbackTitle: 'Page Confluence',
    openInConfluence: 'Ouvrir dans Confluence',
    copyAddress: "Copier l'adresse",
    openLabel: '{title} — ouvrir dans Confluence',
    blogpost: 'Billet',
    page: 'Page',
    modifiedBy: ' modifiée par {author}',
    version: ' · version {version}',
    followed: 'Suivie',
    refresh: 'Rafraîchir',
    reload: 'Actualiser',
    delete: 'Supprimer',
    unknownError: 'erreur inconnue',
  },
  list: {
    favourites: 'Pages Confluence favorites',
    watched: 'Pages Confluence suivies',
    pages: { one: '{count} page', other: '{count} pages' },
    pagesTruncated: { one: '{count}+ page', other: '{count}+ pages' },
    favouritesTab: 'Favorites',
    watchedTab: 'Suivies',
    site: 'Site Confluence',
    noFavourites: 'Aucune page favorite : ajoutez-en avec l’étoile de Confluence.',
    noWatched: 'Aucune page suivie.',
    truncated: {
      one: 'Liste limitée à la première page.',
      other: 'Liste limitée aux {count} premières pages.',
    },
  },
};
