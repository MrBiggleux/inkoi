/** Fenêtre des réglages (sections) et section « Général ». */
export const settings = {
  title: 'Réglages',
  sectionsLabel: 'Sections des réglages',
  sections: {
    general: 'Général',
    appearance: 'Apparence',
    ai: 'Intelligence artificielle',
    connectors: 'Connecteurs',
    sync: 'Synchronisation',
    data: 'Données',
  },
  general: {
    language: 'Langue',
    languageHint:
      "Langue de l'interface, des dates et des nombres. Au premier lancement, celle du système.",
    partial: 'La traduction avance écran par écran : certains textes restent en français.',
  },
  connectors: {
    localNetwork: 'Serveur du réseau local',
    localNetworkHint:
      'Par sécurité, Notylus ne joint que l’internet public. Activez cette option pour un Data Center installé dans votre entreprise (adresse privée, VPN).',
    localNetworkSuggested: 'Cette adresse semble locale : l’option est sans doute nécessaire.',
  },
};
