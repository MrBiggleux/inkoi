/**
 * Intelligence artificielle : réglages (`src/features/ai/AiSettings.tsx`), menu IA de la
 * sélection (`AiSelectionMenu`, `AiWritePanel`) et actions prêtes à l'emploi (`src/lib/ai`).
 * Les noms des fournisseurs et des gammes sont dans `settings.ai`.
 */
export const ai = {
  /** Actions IA sur la sélection (`AI_ACTIONS`). */
  actions: {
    improve: "Améliorer l'écriture",
    summarize: 'Résumer',
    continue: 'Continuer',
    translateEn: 'Traduire en anglais',
    todo: 'Extraire les tâches',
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
  /** « Demander à l'IA » (`AiWritePanel`). */
  /** « Relire et corriger » (#103) : propositions acceptées une à une. */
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
  write: {
    placeholder: 'Que faire de ce texte ? Par exemple : « plus concis », « en liste à puces »…',
    label: "Demander à l'IA",
    submit: 'Rédiger',
  },
  settings: {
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
};
