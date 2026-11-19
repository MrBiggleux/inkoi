/** Panneaux de la coque (#82). */
export const panels = {
  pages: { title: 'Pages' },
  tasks: { title: 'Tâches' },
  outline: {
    title: 'Sommaire',
    empty: 'Aucun titre dans ce document. Ajoutez-en avec « # » en début de ligne.',
    noDocument: 'Le sommaire montre les titres d’un document ouvert.',
  },
  backlinks: {
    title: 'Rétroliens',
    empty: 'Aucune page ne cite celle-ci. Mentionnez-la ailleurs avec « [[ ».',
    noPage: 'Ouvrez une page pour voir celles qui la citent.',
    loading: 'Recherche des pages qui citent celle-ci…',
  },
  /** Assistant (#7) : discussion avec l'IA. */
  assistant: { title: 'Assistant' },
  appearance: {
    title: 'Apparence',
    menu: 'Apparence…',
    noPage: 'Ouvrez une page, un carnet ou un dossier pour choisir son apparence.',
    intro:
      'Pour « {title} » seulement. Un réglage laissé sur « Thème » suit le thème de l’application.',
    theme: 'Thème',
    font: 'Police',
    paper: 'Papier',
    papers: { plain: 'Uni', lined: 'Lignes', dotted: 'Points', grid: 'Quadrillage' },
    paperNotebook: 'Les pages d’un carnet gardent leur propre papier (menu Papier du carnet).',
    accent: 'Accent',
    accents: {
      ink: 'Encre',
      terracotta: 'Terre cuite',
      plum: 'Prune',
      teal: 'Sarcelle',
      sage: 'Sauge',
      berry: 'Framboise',
    },
    width: 'Largeur de page',
    background: 'Fond',
    backgrounds: {
      cream: 'Crème',
      sand: 'Sable',
      sage: 'Sauge',
      sky: 'Ciel',
      rose: 'Rose',
      lavender: 'Lavande',
    },
    styles: {
      title: 'Styles enregistrés',
      apply: 'Appliquer le style « {name} »',
      remove: 'Retirer le style « {name} »',
      save: 'Enregistrer ce style',
      namePlaceholder: 'Nom du style',
      empty: 'Enregistrez l’apparence de cette page pour la réutiliser ailleurs.',
    },
    reset: 'Tout rendre au thème',
    contrast: 'Contraste élevé actif : l’accent et le fond suivent le thème.',
  },
};
