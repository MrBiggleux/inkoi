/**
 * Intelligence artificielle : réglages (`src/features/ai/AiSettings.tsx`), menu IA de la
 * sélection (`AiSelectionMenu`, `AiWritePanel`) et actions prêtes à l'emploi (`src/lib/ai`).
 * Les noms des fournisseurs et des gammes sont dans `settings.ai`.
 */
export const ai = {
  /** Actions IA sur la sélection (`AI_ACTIONS`). */
  actions: {
    improve: "Améliorer l'écriture",
    rephrase: 'Reformuler',
    summarize: 'Résumer',
    continue: 'Continuer',
    translateTo: 'Traduire en…',
    translating: 'Traduction en {language}',
    todo: 'Extraire les tâches',
  },
  /** Tâches extraites ajoutées à une base (#104). */
  tasks: {
    count: {
      one: '{count} tâche trouvée',
      other: '{count} tâches trouvées',
    },
    database: 'Base de destination',
    add: 'Ajouter à la base',
    added: {
      one: '{count} tâche ajoutée à « {title} »',
      other: '{count} tâches ajoutées à « {title} »',
    },
    noDatabase: 'Créez une base de données pour y ajouter ces tâches.',
  },
  /** IA sur toute la page (#104) : traduire, mettre en forme. */
  page: {
    title: 'IA sur la page',
    translate: 'Traduire la page',
    translateMenu: 'Traduire la page…',
    format: 'Mettre en forme',
    language: 'Langue de la traduction',
    go: 'Traduire',
    translating: 'Traduction en {language}',
    formatting: 'Mise en forme',
    progress: 'Morceau {done} sur {total}… La page est en lecture seule.',
    applied: {
      one: 'Terminé : {count} morceau remplacé.',
      other: 'Terminé : {count} morceaux remplacés.',
    },
    nothing: 'Rien n’a été modifié.',
    kept: {
      one: '{count} bloc gardé tel quel (contenu enrichi : couleur, mention, formule…).',
      other: '{count} blocs gardés tels quels (contenu enrichi : couleur, mention, formule…).',
    },
    changed: 'La page a changé pendant la demande : rien n’a été appliqué.',
    undo: 'Annuler',
    keep: 'Garder',
  },
  /** Discussion (#7), panneau Assistant. */
  chat: {
    title: 'Discussion avec l’IA',
    off: 'Choisissez un fournisseur d’IA pour discuter avec elle ; rien n’est envoyé sans votre question.',
    includePage: 'Joindre la page « {title} »',
    noPage: {
      none: 'Aucune page ouverte à joindre',
      kind: 'Seul un document peut être joint',
      locked: 'Journal verrouillé : jamais envoyé',
    },
    new: 'Nouvelle discussion',
    empty: 'Posez une question. Cochez « Joindre la page » pour que l’IA lise la page ouverte.',
    placeholder: 'Votre question (Entrée pour envoyer, Maj+Entrée pour passer à la ligne)',
    send: 'Envoyer',
    insert: 'Insérer dans la page',
    inserted: 'Réponse insérée dans la page.',
    noEditor: 'Ouvrez un document pour y insérer la réponse.',
    copy: 'Copier',
    copied: 'Réponse copiée.',
  },
  /** Actions personnelles (#7) : consignes enregistrées. */
  /** Outils des connecteurs (C4b.1) : discussion et journal des actions. */
  tools: {
    toggle: 'Outils des connecteurs',
    toggleHint:
      "L'assistant peut lire vos données GitHub, Jira… ; chaque écriture vous est demandée avant de partir.",
    unsupported: 'Ce fournisseur ne sait pas utiliser les outils (GitHub Copilot CLI).',
    calls: 'Outils utilisés',
    status: {
      running: 'en cours',
      awaiting: 'attend votre accord',
      done: 'fait',
      refused: 'refusé',
      failed: 'échec',
    },
    confirmTitle: "L'assistant veut agir : {connector} · {action}",
    allow: 'Autoriser',
    refuse: 'Refuser',
    logTitle: 'Journal des actions des outils',
    logHint:
      "Chaque appel d'un outil par l'assistant ou par un bouton : lecture ou écriture, accepté, refusé ou bloqué. Gardé sur cet appareil (200 entrées au plus).",
    emptyLog: "Aucune action pour l'instant.",
    clearLog: 'Effacer le journal',
    clearLogTitle: 'Effacer le journal des actions des outils ?',
    outcome: {
      ok: 'exécutée',
      failed: 'en échec ({code})',
      refused: 'refusée',
      blocked: 'bloquée (sans accord)',
    },
  },
  personal: {
    title: 'Mes actions',
    hint: 'Consignes enregistrées, proposées dans le panneau Assistant et dans le menu IA de la sélection.',
    name: 'Nom',
    namePlaceholder: 'Par exemple : Compte rendu',
    prompt: 'Consigne',
    promptPlaceholder:
      'Par exemple : Transforme ces notes en compte rendu avec décisions et actions.',
    add: 'Ajouter l’action',
    remove: 'Supprimer « {name} »',
    empty: 'Aucune action pour l’instant.',
  },
  /** Commande « / IA » (#21) : écrire à l'endroit du curseur. */
  slash: {
    title: 'Demander à l’IA',
    placeholder: 'Que faut-il écrire ? Par exemple : un plan de réunion de lancement',
    withPage: 'Avec le contenu de la page',
    write: 'Écrire',
    insert: 'Insérer',
    retry: 'Réessayer',
    summarizePage: 'Résumer la page',
    continuePage: 'Poursuivre la page',
    privacy:
      'Seule la consigne part, sauf si vous cochez la case ou choisissez une action sur la page.',
    starters: {
      label: 'Idées de consignes',
      outline: 'Un plan pour ',
      ideas: 'Une liste d’idées pour ',
      table: 'Un tableau qui compare ',
      email: 'Un e-mail pour ',
    },
  },
  menu: {
    trigger: 'IA',
    writing: 'Rédaction',
    stop: 'Arrêter',
    configure: "Configurer l'IA",
    close: 'Fermer',
    interrupted: 'Réponse interrompue',
    replace: 'Remplacer',
    insertAfter: 'Insérer après',
    ignore: 'Ignorer',
  },
  /** « Relire et corriger » (#103) : propositions acceptées une à une. */
  define: {
    menu: 'Définir',
    title: 'Définition de « {term} »',
    loading: 'Recherche de la définition…',
    empty: 'Aucune définition reçue : réessayez ou reformulez la sélection',
    close: 'Fermer la définition',
    synonyms: 'Synonymes',
    replaceBy: 'Remplacer par « {synonym} »',
    register: 'Registre : {register}',
    insertNote: 'Insérer en note',
    copy: 'Copier',
    copied: 'Définition copiée',
    noteAdded: 'Définition ajoutée en note de bas de page',
    moved: 'Le texte a changé depuis la demande : rien n’a été modifié',
    source: 'Réponse de l’IA, à vérifier.',
  },
  review: {
    menu: 'Relire et corriger',
    title: 'Relecture',
    running: 'Relecture… {done}/{total}',
    count: {
      one: '{count} proposition',
      other: '{count} propositions',
    },
    none: 'Aucune correction proposée.',
    delete: '(supprimer)',
    accept: 'Accepter',
    reject: 'Refuser',
    acceptAll: 'Tout accepter',
    rejectAll: 'Tout refuser',
    previous: 'Proposition précédente',
    next: 'Proposition suivante',
  },
  /** « Demander à l'IA » (`AiWritePanel`). */
  write: {
    placeholder: 'Que faire de ce texte ? Par exemple : « plus concis », « en liste à puces »…',
    label: "Demander à l'IA",
    submit: 'Rédiger',
  },
  settings: {
    enable: 'Activer les fonctions d’IA',
    enabledHint:
      'L’IA est active : seul le texte que vous choisissez part vers le fournisseur ci-dessous.',
    disabledHint:
      'Désactivée : rien de l’IA n’est affiché ni envoyé. Allumez-la pour choisir un fournisseur (GitHub Copilot s’il est installé).',
    where: {
      title: 'Où la trouver',
      selection:
        'Sélectionnez du texte : bouton « IA » de la barre flottante (améliorer, résumer, traduire, consigne libre…).',
      block: 'Poignée d’un bloc (⋮⋮) : « IA » sur ce bloc.',
      slash:
        'Commande « / » dans une page : « Demander à l’IA » écrit au curseur (plan, liste, tableau…), résume ou poursuit la page.',
      page: 'Menu ··· de la page : traduire ou mettre en forme toute la page.',
      assistant:
        'Bouton Assistant (étincelles) de la barre de titre : discussion, avec la page ouverte en contexte sur accord.',
    },
    title: 'Intelligence artificielle',
    intro:
      'Désactivée par défaut. Seul le texte que vous choisissez est envoyé, au fournisseur choisi ici, avec votre clé ou votre abonnement ; un modèle local garde tout sur la machine.',
    introApp:
      'Les clés sont rangées dans le trousseau du système, jamais dans vos notes, et ne sont plus affichées une fois enregistrées.',
    introDemo:
      "Version de démonstration : l'IA est simulée, aucune clé n'est enregistrée ni envoyée.",
    provider: 'Fournisseur',
    providerLabel: "Fournisseur d'IA",
    off: 'Désactivée',
    offHint: "Aucune fonction d'IA",
    /** Description de chaque fournisseur dans la liste. */
    hints: {
      anthropic: "Clé d'API Anthropic",
      openai: "Clé d'API OpenAI",
      gemini: "Clé d'API Google AI Studio",
      copilot: 'Par GitHub Copilot CLI, avec votre abonnement',
      local: 'LM Studio, Ollama, Jan… rien ne quitte la machine',
      compatible: 'Mistral, OpenRouter, Azure OpenAI… avec votre clé',
    },
    model: 'Modèle',
    copilot: {
      searching: 'Recherche de GitHub Copilot CLI…',
      foundAs: 'GitHub Copilot CLI {version} trouvée, connectée ({login}).',
      foundConnected: 'GitHub Copilot CLI {version} trouvée, connectée.',
      foundNotConnected:
        'GitHub Copilot CLI {version} trouvée, pas encore connectée à votre compte GitHub.',
      missing: 'GitHub Copilot CLI est introuvable sur cet ordinateur.',
      install: 'Installer GitHub Copilot CLI',
      connect: 'Connecter GitHub Copilot',
      enterCode: 'Saisissez ce code sur GitHub :',
      openGitHub: 'Ouvrir la page de GitHub',
      cancel: 'Annuler',
      requestingCode: 'Demande du code à GitHub Copilot CLI…',
      connected: 'GitHub Copilot est connecté',
      ready: 'GitHub Copilot CLI est prête',
      notFound: 'GitHub Copilot CLI est introuvable',
    },
    server: 'Serveur',
    localServer: 'Serveur local',
    otherAddress: 'Autre adresse',
    otherAddressHint: 'llama.cpp sur un autre port, machine du réseau…',
    endpoint: "Adresse de l'API",
    chooseModel: 'Choisissez un modèle',
    listFirst: 'Listez les modèles du serveur',
    apiKey: "Clé d'API",
    keySaved: 'Clé enregistrée (masquée) : tapez pour la remplacer',
    save: 'Enregistrer',
    delete: 'Supprimer',
    createKey: 'Créer une clé',
    listModels: 'Lister les modèles',
    checkCopilot: 'Vérifier GitHub Copilot CLI',
    checkKey: 'Vérifier la clé',
    checking: 'Vérification…',
    serverModels: {
      one: 'Serveur joignable : {count} modèle',
      other: 'Serveur joignable : {count} modèles',
    },
    serverNoModel: 'Serveur joignable, mais aucun modèle chargé',
    keyAccepted: 'Clé acceptée',
    active: 'Fournisseur actif : {provider}',
  },
  invite: {
    copilot:
      "GitHub Copilot est installé et connecté sur ce poste. L'IA d'Inkoi est désactivée : vous pouvez l'activer avec Copilot dans les réglages.",
    configure: "Configurer l'IA",
  },
  mcpServer: {
    title: "Serveur MCP d'Inkoi",
    enabled: 'Ouvrir mes notes aux assistants externes',
    enabledDesc:
      "Claude Code, GitHub Copilot, VS Code… peuvent chercher dans vos pages, les lire et lister vos tâches, en lecture seule. Le journal verrouillé n'est jamais exposé. Désactivé, le serveur refuse de démarrer.",
    spaces: 'Espaces exposés',
    allSpaces: 'Tous les espaces',
    spaceLabel: 'Exposer l’espace {name}',
    add: 'Ajouter à un assistant',
    copy: 'Copier',
    copied: 'Configuration copiée',
    tools: 'Outils (lecture seule) :',
    demo: 'Dans la démo, la commande est fictive : le serveur ne tourne que dans l’application.',
    targets: {
      claude: {
        name: 'Claude Code',
        desc: 'Commande à lancer une fois dans un terminal : le serveur est alors disponible dans tous vos projets.',
      },
      copilot: {
        name: 'GitHub Copilot CLI',
        desc: 'À placer dans ~/.copilot/mcp-config.json (ou à ajouter avec /mcp add dans Copilot CLI).',
      },
      vscode: {
        name: 'VS Code (Copilot)',
        desc: 'À placer dans le fichier mcp.json de VS Code (commande « MCP: Open User Configuration ») ou dans .vscode/mcp.json.',
      },
      other: {
        name: 'Autres (Claude Desktop, Cursor…)',
        desc: 'Format « mcpServers » commun à la plupart des clients MCP.',
      },
    },
  },
};
