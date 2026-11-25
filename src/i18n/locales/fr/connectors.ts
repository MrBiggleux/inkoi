/**
 * Réglages des connecteurs (`src/features/connectors/`) : liste, permissions, formulaires de
 * site partagés par Jira et Confluence, suivi en arrière-plan et textes communs aux blocs.
 */
export const connectors = {
  intro:
    "Les connecteurs relient Inkoi à d'autres applications. Chacun doit être activé explicitement, après lecture de ses permissions.",
  unavailable: "Les connecteurs sont disponibles dans l'application de bureau et mobile.",
  groups: {
    ready: 'Installés et configurés',
    pending: 'Non installés ou à configurer',
  },
  emptyReady: 'Aucun connecteur prêt : activez-en un ci-dessous.',
  emptyPending: 'Tous les connecteurs sont installés et configurés.',
  needsSetup: 'À configurer',
  enable: 'Activer {name}',
  /** Permissions déclarées par chaque connecteur. */
  permissions: {
    networkAny: 'Accès réseau (URL de votre choix)',
    networkHosts: 'Accès réseau : {hosts}',
    readPages: 'Lecture des pages',
    writePages: 'Modification des pages',
  },
  /** Permission réseau quand les hôtes viennent des réglages de l'utilisateur. */
  network: {
    mcp: 'Accès réseau : uniquement les serveurs MCP HTTP que vous ajoutez ; les serveurs stdio sont des programmes lancés sur cet appareil',
    jira: 'Accès réseau : uniquement vos sites Jira',
    googleCalendar:
      'Accès réseau : uniquement Google (API Google Agenda, connexion, adresses iCal)',
    confluence: 'Accès réseau : uniquement vos sites Confluence',
    github: 'Accès réseau : github.com et son API, ou vos serveurs GitHub Enterprise',
    notion: 'Accès réseau : api.notion.com et les fichiers hébergés par Notion, en lecture seule',
    onenote: 'Accès réseau : connexion Microsoft et Microsoft Graph (OneNote), en lecture seule',
  },
  /** Formulaire et liste des sites Atlassian (Jira, Confluence). */
  site: {
    address: 'Adresse du site',
    hosting: 'Hébergement',
    cloudHint: 'Site en …atlassian.net',
    selfHosted: 'Auto-hébergé',
    cloud: 'Cloud',
    public: 'public',
    connection: 'Connexion',
    email: 'Adresse e-mail Atlassian',
    username: 'Identifiant',
    personalToken: "Jeton d'accès personnel",
    apiToken: "Jeton d'API",
    password: 'Mot de passe',
    tokenSaved: 'Enregistré — laisser vide pour le garder',
    createApiToken: "Créer un jeton d'API",
    displayName: 'Nom affiché (facultatif)',
    saveAndTest: 'Enregistrer et tester',
    checking: 'Vérification…',
    test: 'Tester',
    testing: 'Test en cours…',
    edit: 'Modifier',
    remove: 'Retirer',
    removeTitle: 'Retirer le site {name} ?',
    auth: {
      basicCloud: "E-mail + jeton d'API",
      public: 'Site public',
      bearer: 'Jeton personnel',
      basicServer: 'Identifiant + mot de passe',
      basicServerHint: 'Si les jetons sont désactivés',
    },
  },
  /** Suivi en arrière-plan (Jira, Confluence, Google Agenda). */
  watch: {
    frequency: 'Fréquence',
    everyMinutes: { one: 'Chaque minute', other: 'Toutes les {count} minutes' },
    everyHour: 'Toutes les heures',
    lastCheck: 'Dernière vérification {when}',
    notChecked: 'Pas encore vérifié.',
    checkNow: 'Vérifier maintenant',
  },
  save: 'Enregistrer',
  saving: 'Enregistrement…',
  cancel: 'Annuler',
  add: 'Ajouter',
  settings: 'Réglages',
  untitled: 'Sans titre',
  /** Préfixe d'une erreur quand la dernière version reste affichée. */
  updateFailed: 'Mise à jour impossible : ',
  refreshList: 'Rafraîchir la liste',
  listOptions: 'Options de la liste',
  deleteBlock: 'Supprimer le bloc',
  /** Accès quand le connecteur n'est pas prêt (Jira, Confluence). */
  unavailableReadonly:
    'Dernière version enregistrée : {product} se met à jour dans l’application de bureau et mobile.',
  enableToShow: 'Activez le connecteur {product} pour afficher {what}.',
  addSiteToShow: 'Ajoutez votre site {product} (Cloud ou auto-hébergé) pour afficher {what}.',
  /** Client MCP (C4b.2) : `McpSettings`. */
  mcp: {
    intro:
      "Branchez des serveurs MCP (Model Context Protocol) : leurs outils sont proposés à l'Assistant quand « Outils des connecteurs » est coché, et chaque appel attend votre accord. Un serveur stdio est un programme lancé sur cet appareil : n'ajoutez que ceux en qui vous avez confiance.",
    empty: 'Aucun serveur pour le moment.',
    add: 'Ajouter un serveur',
    addTitle: 'Ajouter un serveur MCP',
    editTitle: 'Modifier le serveur MCP',
    name: 'Nom',
    namePlaceholder: 'Mon serveur',
    transport: 'Type',
    stdio: 'Programme local (stdio)',
    http: 'Serveur distant (HTTP)',
    command: 'Commande',
    args: 'Arguments (un par ligne)',
    env: "Variables d'environnement",
    envHint: 'Leurs valeurs sont rangées dans le trousseau du système, jamais réaffichées.',
    envName: 'Nom de la variable',
    envValue: 'Valeur',
    addEnv: 'Ajouter une variable',
    removeEnv: 'Retirer la variable {name}',
    url: 'Adresse',
    token: 'Jeton (envoyé en Authorization: Bearer)',
    tokenOptional: 'Facultatif',
    secretSaved: 'Enregistré (laisser vide pour le garder)',
    confirmHint:
      "Chaque appel d'un outil de ce serveur par l'Assistant vous sera demandé et noté dans le journal des actions.",
    save: 'Enregistrer',
    enabled: 'Serveur {name} activé',
    test: 'Tester',
    testing: 'Connexion…',
    toolsFound: { one: '{count} outil', other: '{count} outils' },
    edit: 'Modifier',
    remove: 'Retirer',
    removeTitle: 'Retirer le serveur {name} ?',
    removeMessage: "Ses secrets sont effacés du trousseau ; l'Assistant ne verra plus ses outils.",
  },
};
